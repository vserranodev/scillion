from __future__ import annotations
import base64
import io
import logging
from dataclasses import dataclass
import numpy as np
import torch
import torch.nn as nn


logger = logging.getLogger(__name__)


class Embedding:
    """
    Static snapshot of a simulation run as a float32 tensor.
    Shape: [T+1, n_vars, n_realizations]
      - T+1            : simulation steps including the initial state at t=0
      - n_vars         : all variables (stocks, flows, parameters)
      - n_realizations : Monte Carlo draws; 1 for scalar simulations
    """

    def __init__(self, tensor: torch.Tensor, variable_names: list[str]):
        self.tensor         = tensor
        self.variable_names = variable_names

    @property
    def steps(self) -> int:
        return self.tensor.shape[0] - 1

    @property
    def n_vars(self) -> int:
        return self.tensor.shape[1]

    @property
    def dimensionality(self) -> int:
        return self.tensor.shape[2]

    @classmethod
    def builder(
        cls,
        history:        dict,
        variable_names: list[str],
        dimensionality: int = 1,
    ) -> Embedding:
        n_realizations = max(1, dimensionality)
        columns = []
        for name in variable_names:
            # Each value in the history list may be a scalar or a list of MC draws.
            # broadcast_to ensures every step has exactly n_realizations values.
            step_values = [
                np.broadcast_to(
                    np.atleast_1d(np.asarray(value, dtype=np.float32)),
                    (n_realizations,),
                )
                for value in history.get(name, [])
            ]
            columns.append(np.stack(step_values))  # [T+1, n_realizations]

        shapes = [col.shape for col in columns]
        if len(set(shapes)) > 1:
            mismatched = {
                name: shape
                for name, shape in zip(variable_names, shapes)
                if shape != shapes[0]
            }
            raise ValueError(
                f"Embedding shape mismatch — n_realizations={n_realizations}, "
                f"expected {shapes[0]}, offenders: {mismatched}"
            )

        matrix = np.stack(columns, axis=1)  # [T+1, n_vars, n_realizations]
        return cls(tensor=torch.from_numpy(matrix), variable_names=variable_names)


# ── Serrana ───────────────────────────────────────────────────────────────────

class Serrana(nn.Module):
    """
    VAR(1) fitted in a PCA subspace — handles collinearity and near-constant variables.

    Business simulations contain perfectly collinear variable pairs by conservation law
    (e.g. robot_arrival = -robot_delivery_out).  Fitting VAR(1) directly on all n variables
    creates an ill-conditioned least-squares problem: the minimum-norm solution inflates
    singular values in the collinear directions, the spectral clip then shrinks the entire
    transition matrix, and predictions collapse to zero.

    SVD solves this by finding the effective rank k of the data and fitting the dynamics
    in a well-conditioned k-dimensional subspace.  The resulting transition matrix is then
    back-projected to full variable space.

    Fit pipeline:
      1. RMS-normalise all variables            → scaled space (no centering, preserves zeros)
      2. Detect near-constant variables         → pin them during prediction
      3. SVD of the full data matrix            → keep top-k principal directions
      4. Build (state[t], state[t+1]) pairs     → in k-space, per simulation (no cross-boundary)
      5. Velocity-weighted ridge lstsq          → k×k transition matrix A_k
      6. Spectral norm clip on A_k              → before back-projection
      7. Back-project to full variable space    → rank-k transition matrix A_full
    """

    # ── Nested types ──────────────────────────────────────────────────────────

    @dataclass
    class TrainingResult:
        """All quantities produced during a single fit() call."""
        training_log:             list[dict]    # [{"epoch": 0, "loss": one_step_mse_k_space}]
        rms_scale:                torch.Tensor  # [n_vars]  RMS scale per variable
        dynamics_jacobian_matrix: torch.Tensor  # [n_vars, n_vars]  A_full (rank-k)

    # ── Class constants ───────────────────────────────────────────────────────

    # Fraction of the largest singular value below which a principal component is discarded.
    # Components below this threshold are either collinear combinations or numerical noise.
    SVD_THRESHOLD = 5e-3

    # Maximum spectral norm allowed for the k-space transition matrix before back-projection.
    # High value — only guards against IEEE float overflow, not real dynamics.
    SPECTRAL_NORM_CLIP = 1e6

    # Ridge regularisation strength.  The prior is A_k → I (identity), not A_k → 0,
    # because x[t+1] ≈ x[t] is a far more accurate prior for simulation data than zero.
    RIDGE_LAMBDA = 1.0

    # Safety margin over the max per-step k-space growth ratio seen during training.
    # If inference exceeds this envelope, the quadratic term is ill-conditioned and
    # the rollout falls back to the linear (DMD) update for all remaining steps.
    DMD_FALLBACK_MARGIN = 5.0

    # Variables with standard deviation below this threshold (in RMS-normalised space)
    # are treated as fixed exogenous inputs and pinned during rollout.
    # Near-zero (1e-8) rather than exactly zero to tolerate float noise from the engine,
    # but strict enough that computed parameters with any real dynamics are never pinned.
    # The SVD threshold handles near-constant variables separately — it decides what
    # enters k-space. const_mask only decides what gets frozen during rollout.
    
    CONSTANT_VARIABLE_THRESHOLD = 1e-8

    def __init__(self, n_vars: int) -> None:
        super().__init__()
        self.n_vars = n_vars

        # Transition matrix in full variable space (rank-k after back-projection).
        # Stored as [n_vars, n_vars]; applied as A @ x at each prediction step.
        self.register_buffer("A_flat",     torch.zeros(n_vars, n_vars))

        # Bias vector: mean residual over training data.
        # Captures systematic drift the linear fit cannot represent (e.g. a variable
        # that grows slightly faster than its linear predictors imply).
        self.register_buffer("bias",       torch.zeros(n_vars))

        # RMS scale per variable — normalises inputs and recovers real-world units.
        # Stored as x_std for API compatibility with existing serialised models.
        self.register_buffer("x_std",      torch.ones(n_vars))

        # Boolean mask of near-constant variables (parameters, fixed inputs).
        # These are restored to their initial scaled value after every prediction step.
        self.register_buffer("const_mask", torch.zeros(n_vars, dtype=torch.bool))

    # ── Fit ───────────────────────────────────────────────────────────────────

    def fit(
        self,
        embedding: Embedding | list[Embedding],
    ) -> Serrana.TrainingResult:
        embeddings: list[Embedding] = (
            [embedding] if isinstance(embedding, Embedding) else list(embedding)
        )
        trajectories, rms_scale, pca_basis = self._preprocess(embeddings)
        Z_t, Z_t1                          = self._build_state_pairs(trajectories, rms_scale, pca_basis)
        A_k, bias_k                        = self._regress_dynamics(Z_t, Z_t1)
        return self._finalize(A_k, bias_k, pca_basis, Z_t, Z_t1)

    def _preprocess(
        self,
        embeddings: list[Embedding],
    ) -> tuple[list[torch.Tensor], torch.Tensor, torch.Tensor]:
        """
        Phases 0-3: KDE mode extraction, RMS normalisation, const_mask, SVD.

        Returns:
          trajectories — list of KDE-collapsed, clamped [T+1, n_vars] tensors, one per embedding
          rms_scale    — [n_vars]  RMS scale per variable; stored to self.x_std
          pca_basis    — [n_vars, rank]  top-k right-singular vectors (projection into k-space)
        """
        # Phase 0: KDE mode extraction — collapse R Monte Carlo realizations to most probable value.
        # Inf/NaN can appear from division-by-zero in simulation formulas; clamp rather than propagate.
        trajectories: list[torch.Tensor] = []
        for embedding in embeddings:
            X            = self._kde(embedding.tensor)                             # [T+1, n_vars]
            trajectories.append(torch.nan_to_num(X, nan=0.0, posinf=1e9, neginf=-1e9).clamp(-1e9, 1e9))

        # Phase 1: RMS normalisation — scale each variable to O(1).
        # No mean subtraction: zero stays zero, ratios preserved, the full dynamic range
        # (growth, decay, oscillation) is captured by A and bias without centering.
        X_all     = torch.cat(trajectories, dim=0)                         # [total_T, n_vars]
        rms_scale = X_all.pow(2).mean(dim=0).sqrt().clamp(min=1e-6)        # [n_vars]
        self.x_std.copy_(rms_scale)
        X_scaled  = X_all / rms_scale                                      # [total_T, n_vars]

        # Phase 2: const_mask — flag variables that are exactly constant (fixed user inputs).
        # Threshold 1e-8: only pins variables whose std is numerically zero from the engine.
        # Computed parameters with any real dynamics are intentionally left free to evolve.
        self.const_mask.copy_(X_scaled.std(dim=0) < self.CONSTANT_VARIABLE_THRESHOLD)
        logger.info(f"[SERRANA] {self.const_mask.sum().item()} / {self.n_vars} variables flagged as near-constant")

        # Phase 3: SVD — find the effective rank k of the data.
        # Collinear variable pairs (e.g. arrival = -delivery) appear as near-zero singular values.
        # pca_basis = Vh[:rank].T projects the n_vars-dimensional state into a well-conditioned k-space.
        _, singular_values, Vh = torch.linalg.svd(X_scaled, full_matrices=False)
        rank      = int(max(1, (singular_values > self.SVD_THRESHOLD * singular_values[0]).sum()))
        rank      = min(rank, X_scaled.shape[0] - 2, self.n_vars)
        pca_basis = Vh[:rank].T   # [n_vars, rank]
        logger.info(f"[SERRANA] SVD: σ_max={singular_values[0]:.3f}, threshold={self.SVD_THRESHOLD * singular_values[0]:.4f}, rank k={rank} / {self.n_vars}")

        return trajectories, rms_scale, pca_basis

    def _build_state_pairs(
        self,
        trajectories: list[torch.Tensor],
        rms_scale:    torch.Tensor,
        pca_basis:    torch.Tensor,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        """
        Build consecutive (t, t+1) state pairs projected into PCA subspace (k-space).

        Pairs never cross simulation boundaries — the last state of simulation i
        has no causal relationship to the first state of simulation j.

        Returns:
          Z_t  — [total_T, rank]  states at time t
          Z_t1 — [total_T, rank]  states at time t+1
        """
        Z_t_list:  list[torch.Tensor] = []
        Z_t1_list: list[torch.Tensor] = []
        for trajectory in trajectories:
            if trajectory.size(0) < 2:
                continue
            Z = (trajectory / rms_scale) @ pca_basis                       # [T+1, rank]
            Z_t_list.append(Z[:-1])
            Z_t1_list.append(Z[1:])
        return torch.cat(Z_t_list), torch.cat(Z_t1_list)                   # [total_T, rank] each

    def _regress_dynamics(
        self,
        Z_t:  torch.Tensor,
        Z_t1: torch.Tensor,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        """
        Velocity-weighted ridge least-squares in k-space → (A_k, bias_k).

        Velocity weighting: equilibrium-dominated simulations have many near-zero-velocity
        steps; uniform lstsq → A_k ≈ 0 → flat predictions. Up-weighting high-velocity
        transitions ensures A_k captures causal dynamics.

        Ridge prior A_k → I: x[t+1] ≈ x[t] is far more accurate than x[t+1] ≈ 0
        for simulation data. Standard ridge collapses predictions at equilibrium.

        lstsq solves  Z_t1 ≈ Z_t @ A_k.T  →  A_k = solution.T
        """
        rank      = Z_t.shape[1]
        velocity  = (Z_t1 - Z_t).norm(dim=1).clamp(min=1e-4)
        sqrt_w    = (velocity / velocity.mean()).clamp(max=10.0).sqrt().unsqueeze(1)
        ridge_eye = (self.RIDGE_LAMBDA ** 0.5) * torch.eye(rank, dtype=Z_t.dtype)

        A_k = torch.nan_to_num(
            torch.linalg.lstsq(
                torch.cat([Z_t  * sqrt_w, ridge_eye]),
                torch.cat([Z_t1 * sqrt_w, ridge_eye]),
            ).solution
        ).T
        bias_k = torch.nan_to_num((Z_t1 - Z_t @ A_k.T).mean(dim=0))
        return A_k, bias_k

    def _finalize(
        self,
        A_k:       torch.Tensor,
        bias_k:    torch.Tensor,
        pca_basis: torch.Tensor,
        Z_t:       torch.Tensor,
        Z_t1:      torch.Tensor,
    ) -> Serrana.TrainingResult:
        """
        Spectral clip on A_k, back-project to full variable space, store buffers.

        Spectral clip is applied in k-space where eigenvalues have correct semantics —
        not inflated by the collinear directions removed by SVD.
        A_full = pca_basis @ A_k @ pca_basis.T  is rank-k in full n_vars space.
        """
        spectral_norm = torch.linalg.svdvals(A_k).max().clamp(min=1e-8)
        if spectral_norm > self.SPECTRAL_NORM_CLIP:
            A_k = A_k * (self.SPECTRAL_NORM_CLIP / spectral_norm)
        logger.info(f"[SERRANA] A_k σ_max={spectral_norm:.4f} (clipped to {self.SPECTRAL_NORM_CLIP}), bias_k norm={bias_k.norm():.4f}")

        A_full    = torch.nan_to_num(pca_basis @ A_k @ pca_basis.T)
        bias_full = torch.nan_to_num(pca_basis @ bias_k)
        self.A_flat.copy_(A_full)
        self.bias.copy_(bias_full)

        one_step_mse = float(nn.functional.mse_loss(Z_t @ A_k.T + bias_k, Z_t1))

        return Serrana.TrainingResult(
            training_log             = [{"epoch": 0, "loss": one_step_mse}],
            rms_scale                = self.x_std,
            dynamics_jacobian_matrix = A_full,
        )

    # ── Predict ───────────────────────────────────────────────────────────────

    @staticmethod
    def _parse_bounds(
        variable_bounds: list[list[float | None]] | None,
    ) -> tuple[torch.Tensor | None, torch.Tensor | None]:
        """Convert variable_bounds list to lower/upper tensors, or (None, None) if unset."""
        if not variable_bounds:
            return None, None
        lower = torch.tensor(
            [b[0] if b[0] is not None else float("-inf") for b in variable_bounds],
            dtype=torch.float32,
        )
        upper = torch.tensor(
            [b[1] if b[1] is not None else float("inf") for b in variable_bounds],
            dtype=torch.float32,
        )
        return lower, upper

    def predict_n_steps(
        self,
        input_vector:    torch.Tensor,
        n_steps:         int,
        x_range:         torch.Tensor,
        variable_bounds: list[list[float | None]] | None = None,
    ) -> list[dict]:
        rms_scale = x_range.clamp(min=1e-6)
        lower_bounds, upper_bounds = self._parse_bounds(variable_bounds)

        logger.info(f"[SERRANA predict] A norm={self.A_flat.norm():.4f}, bias norm={self.bias.norm():.4f}")

        # Scale input to RMS-normalised space (no centering — RMS normalisation has no mean).
        current_state_scaled = input_vector / rms_scale

        # Preserve the initial scaled state for near-constant variables (parameters, fixed inputs).
        # These are restored after every step to prevent the dynamics model from drifting them.
        initial_state_scaled = current_state_scaled.clone()

        predictions: list[dict] = []
        with torch.no_grad():
            for step in range(n_steps):
                current_state_scaled = self.A_flat @ current_state_scaled + self.bias  # type: ignore[operator]
                current_state_scaled[self.const_mask] = initial_state_scaled[self.const_mask]

                prediction = current_state_scaled * rms_scale  # recover real-world units

                if step == 0:
                    logger.info(f"[SERRANA predict] step 1 prediction[:3]={prediction[:3].tolist()}")

                if lower_bounds is not None:
                    prediction = torch.maximum(prediction, lower_bounds)
                if upper_bounds is not None:
                    prediction = torch.minimum(prediction, upper_bounds)

                predictions.append({
                    "step":       step + 1,
                    "prediction": prediction.tolist(),
                })

        return predictions

    # ── Serialization ─────────────────────────────────────────────────────────

    def to_base64(self) -> str:
        buffer = io.BytesIO()
        torch.save(self.state_dict(), buffer)
        return base64.b64encode(buffer.getvalue()).decode()

    @classmethod
    def from_base64(cls, b64: str, n_vars: int) -> Serrana:
        loaded_state = torch.load(io.BytesIO(base64.b64decode(b64)), weights_only=True)
        if "B_structural" in loaded_state:
            return SerranaStructural.from_base64(b64, n_vars)
        if "B_k" in loaded_state:
            return SerranaAnalyticEDMD.from_base64(b64, n_vars)
        network = cls(n_vars=n_vars)
        network.load_state_dict(loaded_state, strict=False)
        network.eval()
        return network

    # ── KDE mode extraction ───────────────────────────────────────────────────

    @staticmethod
    def _kde(tensor: torch.Tensor) -> torch.Tensor:
        """
        Collapse the Monte Carlo realization dimension to the most probable value.

        Input:  [T+1, n_vars, n_realizations]
        Output: [T+1, n_vars]

        Uses Gaussian KDE mean shift starting from the MEDIAN.  The median is a more
        robust initialisation than the mean for multimodal distributions.  Bandwidth
        follows Scott's rule: h = n_realizations^(-1/5) · std(x).

        For n_realizations=1 (scalar simulations), returns the single value unchanged.
        """
        n_realizations = tensor.shape[-1]
        if n_realizations == 1:
            return tensor.squeeze(-1)

        median = tensor.median(dim=-1).values                           # [T+1, n_vars]
        bandwidth = tensor.std(dim=-1).clamp(min=1e-6) * (n_realizations ** -0.2)

        for _ in range(10):
            # Gaussian kernel: each realization contributes proportionally to its proximity
            # to the current mode estimate.
            normalised_distance = (tensor - median.unsqueeze(-1)) / bandwidth.unsqueeze(-1)
            kernel_weights      = torch.exp(-0.5 * normalised_distance ** 2)
            kernel_weights      = kernel_weights / kernel_weights.sum(dim=-1, keepdim=True)
            median                = (kernel_weights * tensor).sum(dim=-1)

        return median


# ── SerranaEDMD ───────────────────────────────────────────────────────────────

class SerranaAnalyticEDMD(Serrana):
    """
    EDMD in PCA k-space: Extended DMD with a Koopman lift fitted entirely in the
    low-dimensional PCA subspace discovered during preprocessing.

    Fit:
      1. _preprocess gives PCA basis [n, k] and trajectories in raw space
      2. Project trajectories to k-space: Z = X / rms @ pca_basis  [T, k]
      3. Compute pairwise products in k-space: P_k = products(Z)   [T, k*(k+1)/2]
      4. Joint ridge lstsq on Ψ(z) = [z | P_k]:  Z_t1 ≈ Ψ(Z_t) @ K.T  →  K = [A_k | B_k]
      5. Clip A_k spectral norm; compute bias_k = mean(Z_t1 - Z_t@A_k.T - P_k@B_k.T)
      6. Back-project A_full = pca_basis @ A_k @ pca_basis.T for Serrana-compatible storage

    Predict (every step, no engine calls):
      z[t+1] = A_k @ z[t]  +  B_k @ products(z[t])  +  bias_k    (k-space)
      x[t+1] = pca_basis @ z[t+1]  *  rms_scale                   (full space)

    Serialization: to_base64 saves pca_basis, A_k, B_k, bias_k as part of
    the state_dict.  Serrana.from_base64 dispatches back to this class when it detects
    B_k in the loaded bundle.
    """

    pca_basis:            torch.Tensor
    A_k:                  torch.Tensor
    B_k:                  torch.Tensor
    bias_k:               torch.Tensor
    max_train_step_ratio: torch.Tensor

    def __init__(self, n_vars: int, k: int = 1) -> None:
        super().__init__(n_vars)
        # k-space tensors — re-registered to actual rank after fit().
        # Dummy size k=1 is just a placeholder; from_base64 reconstructs with the real k.
        self.register_buffer("pca_basis",          torch.zeros(n_vars, k))
        self.register_buffer("A_k",               torch.zeros(k, k))
        self.register_buffer("B_k",               torch.zeros(k, k * (k + 1) // 2))
        self.register_buffer("bias_k",            torch.zeros(k))
        self.register_buffer("max_train_step_ratio", torch.tensor(float("inf")))
        self.register_buffer("min_train_step_ratio", torch.tensor(0.0))

    def fit(
        self,
        embedding: Embedding | list[Embedding],
    ) -> Serrana.TrainingResult:
        """
        Joint data-driven fit of A_k and B_k in PCA k-space.

        Both linear and quadratic terms are fitted simultaneously:
            Z_t1 ≈ A_k @ Z_t  +  B_k @ products(Z_t)  +  bias_k

        A_k → I prior (persistence prior); B_k → 0 prior (no quadratic unless supported).
        """
        embeddings: list[Embedding] = (
            [embedding] if isinstance(embedding, Embedding) else list(embedding)
        )
        trajectories, rms_scale, pca_basis = self._preprocess(embeddings)

        # Build trajectory pairs in k-space (no cross-simulation boundaries)
        X_t  = torch.cat([traj[:-1] for traj in trajectories]) / rms_scale   # [T, n]
        X_t1 = torch.cat([traj[1:]  for traj in trajectories]) / rms_scale   # [T, n]
        Z_t  = X_t  @ pca_basis                                               # [T, k]
        Z_t1 = X_t1 @ pca_basis                                               # [T, k]

        k = pca_basis.shape[1]
        p = k * (k + 1) // 2

        # Velocity weighting in k-space
        velocity = (Z_t1 - Z_t).norm(dim=1).clamp(min=1e-4)
        sqrt_w   = (velocity / velocity.mean()).clamp(max=10.0).sqrt().unsqueeze(1)

        # Koopman lift in k-space: Ψ(z) = [z | z⊗z]
        P_k   = self._pairwise_products(Z_t)             # [T, p]
        Psi_k = torch.cat([Z_t, P_k], dim=1)             # [T, k+p]

        # Joint ridge lstsq — A_k → I prior, B_k → 0 prior
        lam      = self.RIDGE_LAMBDA ** 0.5
        ridge_A  = torch.cat([lam * torch.eye(k), torch.zeros(k, p)], dim=1)   # [k, k+p]
        ridge_B  = torch.cat([torch.zeros(p, k),  lam * torch.eye(p)], dim=1)  # [p, k+p]
        Psi_aug  = torch.cat([Psi_k * sqrt_w, ridge_A,            ridge_B          ])
        Z_t1_aug = torch.cat([Z_t1  * sqrt_w, lam * torch.eye(k), torch.zeros(p, k)])

        K      = torch.nan_to_num(torch.linalg.lstsq(Psi_aug, Z_t1_aug).solution).T
        A_k    = K[:, :k]   # [k, k]
        B_k    = K[:, k:]   # [k, p]

        # Spectral norm clip on A_k (must happen before bias computation)
        sn = torch.linalg.svdvals(A_k).max().clamp(min=1e-8)
        if sn > self.SPECTRAL_NORM_CLIP:
            A_k = A_k * (self.SPECTRAL_NORM_CLIP / sn)
        logger.info(f"[SERRANA-EDMD] A_k σ_max={sn:.4f} (clipped to {self.SPECTRAL_NORM_CLIP})")

        bias_k = torch.nan_to_num((Z_t1 - Z_t @ A_k.T - P_k @ B_k.T).mean(dim=0))

        # Per-step norm ratios seen during training: ‖z[t+1]‖ / ‖z[t]‖.
        # max × MARGIN  → explosion guard: if EDMD grows faster than anything in training, latch DMD.
        # min / MARGIN  → collapse guard: if EDMD shrinks faster than anything in training, latch DMD.
        z_norms              = Z_t.norm(dim=1).clamp(min=1e-8)
        step_ratios          = Z_t1.norm(dim=1) / z_norms
        max_train_step_ratio = step_ratios.max() * self.DMD_FALLBACK_MARGIN
        min_train_step_ratio = step_ratios.min() / self.DMD_FALLBACK_MARGIN

        # Store fitted k-space tensors (re-registers with actual shapes, replacing k=1 placeholders)
        self.register_buffer("pca_basis",            pca_basis)
        self.register_buffer("A_k",                  A_k)
        self.register_buffer("B_k",                  B_k)
        self.register_buffer("bias_k",               bias_k)
        self.register_buffer("max_train_step_ratio", max_train_step_ratio)
        self.register_buffer("min_train_step_ratio", min_train_step_ratio)

        # Back-project to full space and store in parent buffers (Serrana-compatible)
        A_full    = torch.nan_to_num(pca_basis @ A_k @ pca_basis.T)
        bias_full = torch.nan_to_num(pca_basis @ bias_k)
        self.A_flat.copy_(A_full)
        self.bias.copy_(bias_full)

        one_step_mse = float(nn.functional.mse_loss(Z_t @ A_k.T + P_k @ B_k.T + bias_k, Z_t1))
        logger.info(
            f"[SERRANA-EDMD] k={k}, k-products={p}, T={Z_t.shape[0]}, "
            f"MSE_k={one_step_mse:.6f}, A_k σ_max={sn:.4f}, B_k norm={B_k.norm():.4f}"
        )

        return Serrana.TrainingResult(
            training_log             = [{"epoch": 0, "loss": one_step_mse}],
            rms_scale                = rms_scale,
            dynamics_jacobian_matrix = A_full,
        )

    @classmethod
    def from_base64(cls, b64: str, n_vars: int) -> SerranaAnalyticEDMD:
        loaded_state = torch.load(io.BytesIO(base64.b64decode(b64)), weights_only=True)
        pca_basis = loaded_state.get("pca_basis")
        k = int(pca_basis.shape[1]) if pca_basis is not None else 1
        network = cls(n_vars=n_vars, k=k)
        network.load_state_dict(loaded_state, strict=False)
        network.eval()
        return network

    @staticmethod
    def _pairwise_products(X: torch.Tensor) -> torch.Tensor:
        """[T, d] → [T, d*(d+1)/2]  upper-triangle pairwise products (includes x_i²)."""
        d     = X.shape[1]
        pairs = [X[:, i] * X[:, j] for i in range(d) for j in range(i, d)]
        return torch.stack(pairs, dim=1)

    def predict_n_steps(
        self,
        input_vector:    torch.Tensor,
        n_steps:         int,
        x_range:         torch.Tensor,
        variable_bounds: list[list[float | None]] | None = None,
    ) -> list[dict]:
        rms_scale                    = x_range.clamp(min=1e-6)
        lower_bounds, upper_bounds   = self._parse_bounds(variable_bounds)
        current_state_scaled         = input_vector / rms_scale          # [n]
        initial_state_scaled         = current_state_scaled.clone()
        current_z                    = self.pca_basis.T @ current_state_scaled  # [k]

        predictions: list[dict] = []
        use_dmd = False  # latches True permanently once quadratic term diverges
        with torch.no_grad():
            for step in range(n_steps):
                p_k    = self._pairwise_products(current_z.unsqueeze(0)).squeeze(0)
                next_z = self.A_k @ current_z + self.bias_k                      # linear baseline
                if not use_dmd:
                    edmd_z    = next_z + self.B_k @ p_k                          # add quadratic
                    z_norm    = current_z.norm().clamp(min=1e-8)
                    edmd_norm = edmd_z.norm()
                    if edmd_norm > self.max_train_step_ratio * z_norm:
                        use_dmd = True
                        logger.info(f"[SERRANA-EDMD] DMD fallback (explosion) at step {step + 1}")
                    elif self.min_train_step_ratio.item() > 0 and edmd_norm < self.min_train_step_ratio * z_norm:  # type: ignore[union-attr]
                        use_dmd = True
                        logger.info(f"[SERRANA-EDMD] DMD fallback (collapse) at step {step + 1}")
                    else:
                        next_z = edmd_z

                current_z = next_z
                current_state_scaled = self.pca_basis @ current_z                # [n]
                current_state_scaled[self.const_mask] = initial_state_scaled[self.const_mask]
                current_z            = self.pca_basis.T @ current_state_scaled   # re-project

                prediction = current_state_scaled * rms_scale
                if lower_bounds is not None:
                    prediction = torch.maximum(prediction, lower_bounds)
                if upper_bounds is not None:
                    prediction = torch.minimum(prediction, upper_bounds)

                predictions.append({"step": step + 1, "prediction": prediction.tolist()})

        return predictions


# ── SerranaStructural ─────────────────────────────────────────────────────────

class SerranaStructural(Serrana):
    """
    Structural Koopman: linear DMD backbone + sparse bilinear residual correction.

    Mathematics
    -----------
    x(t+1) = A_full @ x(t)  +  B_s @ φ(x(t))  +  bias

      A_full  — rank-k back-projected DMD matrix (PCA ridge, identical to Serrana)
      B_s     — [n_vars, P] matrix fitted on the *residuals* of A_full
      φ_p     — x_j * x_k  for each (j, k) in the caller-supplied mult_pairs

    Key properties
    --------------
    * B_s is fitted on residuals only → its magnitude is bounded by the actual
      nonlinear content of the data; it cannot inflate the linear part.
    * P ≪ k*(k+1)/2 for typical business graphs (5–30 pairs vs 300+ for full EDMD)
      → always well-conditioned regardless of training size.
    * mult_pairs = [] → identical to plain Serrana (pure DMD, no overhead).
    * Serialises/deserialises transparently via Serrana.from_base64 dispatch.
    """

    # Inherited from Serrana — re-declared here so Pylance resolves them as Tensor
    A_flat: torch.Tensor
    bias:   torch.Tensor

    B_structural:        torch.Tensor  # [n_vars, P]
    pair_indices:        torch.Tensor  # [P, 2]  long, variable-space indices
    max_train_step_ratio: torch.Tensor  # scalar — explosion guard
    min_train_step_ratio: torch.Tensor  # scalar — collapse guard

    def __init__(self, n_vars: int) -> None:
        super().__init__(n_vars)
        self.register_buffer("B_structural",         torch.zeros(n_vars, 0))
        self.register_buffer("pair_indices",          torch.zeros(0, 2, dtype=torch.long))
        self.register_buffer("max_train_step_ratio", torch.tensor(float("inf")))
        self.register_buffer("min_train_step_ratio", torch.tensor(0.0))

    # ── Fit ───────────────────────────────────────────────────────────────────

    def fit(
        self,
        embedding:  Embedding | list[Embedding],
        mult_pairs: list[tuple[int, int]] | None = None,
    ) -> Serrana.TrainingResult:
        """
        Parameters
        ----------
        mult_pairs : list of (j, k) int pairs, 0-indexed in variable space.
            Each pair means φ = x_j * x_k is a relevant bilinear feature
            (typically derived from multiplication terms in the flow formulas).
            Pass [] or None for pure DMD with no nonlinear correction.
        """
        embeddings: list[Embedding] = (
            [embedding] if isinstance(embedding, Embedding) else list(embedding)
        )

        # ── Phase 1: linear DMD backbone (reuses Serrana pipeline exactly) ───
        trajectories, rms_scale, pca_basis = self._preprocess(embeddings)
        Z_t, Z_t1                          = self._build_state_pairs(trajectories, rms_scale, pca_basis)
        A_k, bias_k                        = self._regress_dynamics(Z_t, Z_t1)
        result                             = self._finalize(A_k, bias_k, pca_basis, Z_t, Z_t1)
        # self.A_flat and self.bias are now set.

        # ── Phase 2: sparse bilinear correction on residuals ──────────────────
        if not mult_pairs:
            self.register_buffer("B_structural", torch.zeros(self.n_vars, 0))
            self.register_buffer("pair_indices",  torch.zeros(0, 2, dtype=torch.long))
            return result

        X_t  = torch.cat([t[:-1] for t in trajectories]) / rms_scale  # [T, n]
        X_t1 = torch.cat([t[1:]  for t in trajectories]) / rms_scale  # [T, n]

        # Residual after linear prediction
        R = X_t1 - (X_t @ self.A_flat.T + self.bias)  # [T, n]

        # Velocity weighting on residuals (same convention as _regress_dynamics)
        vel    = R.norm(dim=1).clamp(min=1e-4)
        sqrt_w = (vel / vel.mean()).clamp(max=10.0).sqrt().unsqueeze(1)  # [T, 1]

        # Selected bilinear features φ_p = x_j * x_k  [T, P]
        pair_idx = torch.tensor(mult_pairs, dtype=torch.long)        # [P, 2]
        Phi      = X_t[:, pair_idx[:, 0]] * X_t[:, pair_idx[:, 1]]  # [T, P]
        P        = Phi.shape[1]

        # Ridge regression: B → 0 prior (no quadratic unless data supports it)
        lam     = self.RIDGE_LAMBDA ** 0.5
        Phi_aug = torch.cat([Phi * sqrt_w, lam * torch.eye(P)])
        R_aug   = torch.cat([R   * sqrt_w, torch.zeros(P, self.n_vars)])

        B = torch.nan_to_num(torch.linalg.lstsq(Phi_aug, R_aug).solution).T  # [n, P]

        logger.info(
            f"[SERRANA-STRUCT] P={P} pairs, T={X_t.shape[0]}, "
            f"B norm={B.norm():.4f}, "
            f"residual_before={R.norm():.4f}, "
            f"residual_after={(R - Phi @ B.T).norm():.4f}"
        )

        # Explosion / collapse guard: track max and min ‖x[t+1]‖/‖x[t]‖ seen in training.
        x_norms              = X_t.norm(dim=1).clamp(min=1e-8)
        step_ratios          = X_t1.norm(dim=1) / x_norms
        max_train_step_ratio = step_ratios.max() * self.DMD_FALLBACK_MARGIN
        min_train_step_ratio = step_ratios.min() / self.DMD_FALLBACK_MARGIN

        self.register_buffer("B_structural",         B)
        self.register_buffer("pair_indices",          pair_idx)
        self.register_buffer("max_train_step_ratio", max_train_step_ratio)
        self.register_buffer("min_train_step_ratio", min_train_step_ratio)
        return result

    # ── Predict ───────────────────────────────────────────────────────────────

    def predict_n_steps(
        self,
        input_vector:    torch.Tensor,
        n_steps:         int,
        x_range:         torch.Tensor,
        variable_bounds: list[list[float | None]] | None = None,
    ) -> list[dict]:
        rms_scale              = x_range.clamp(min=1e-6)
        lower_bounds, upper_bounds = self._parse_bounds(variable_bounds)
        current                = input_vector / rms_scale
        initial                = current.clone()
        P                      = self.pair_indices.shape[0]

        predictions: list[dict] = []
        use_dmd = False  # latches True permanently once structural term diverges
        with torch.no_grad():
            for step in range(n_steps):
                # Linear DMD step (always computed — also the fallback)
                linear_next = self.A_flat @ current + self.bias

                # Structural bilinear correction φ_p = x_j * x_k
                if P > 0 and not use_dmd:
                    phi        = current[self.pair_indices[:, 0]] * current[self.pair_indices[:, 1]]
                    struct_next = linear_next + self.B_structural @ phi

                    # Explosion / collapse guard in variable space
                    x_norm   = current.norm().clamp(min=1e-8)
                    s_norm   = struct_next.norm()
                    if s_norm > self.max_train_step_ratio * x_norm:
                        use_dmd = True
                        logger.info(f"[SERRANA-STRUCT] DMD fallback (explosion) at step {step + 1}")
                        next_state = linear_next
                    elif self.min_train_step_ratio.item() > 0 and s_norm < self.min_train_step_ratio * x_norm:
                        use_dmd = True
                        logger.info(f"[SERRANA-STRUCT] DMD fallback (collapse) at step {step + 1}")
                        next_state = linear_next
                    else:
                        next_state = struct_next
                else:
                    next_state = linear_next

                next_state[self.const_mask] = initial[self.const_mask]
                current    = next_state

                prediction = current * rms_scale
                if lower_bounds is not None:
                    prediction = torch.maximum(prediction, lower_bounds)
                if upper_bounds is not None:
                    prediction = torch.minimum(prediction, upper_bounds)

                predictions.append({"step": step + 1, "prediction": prediction.tolist()})

        return predictions

    # ── Deserialisation ───────────────────────────────────────────────────────

    @classmethod
    def from_base64(cls, b64: str, n_vars: int) -> SerranaStructural:
        loaded_state = torch.load(io.BytesIO(base64.b64decode(b64)), weights_only=True)
        network = cls(n_vars=n_vars)
        network.load_state_dict(loaded_state, strict=False)
        network.eval()
        return network


# ── Structural graph utilities ─────────────────────────────────────────────────

def extract_multiplicative_pairs(
    variable_names: list[str],
    formulas:       list[str],
) -> list[tuple[int, int]]:
    """
    Parse simulation formulas (flow operations, parameter formulas) to find
    all multiplicative variable pairs.

    Scans for `var_a * var_b` tokens in each formula string.  Returns a
    deduplicated, sorted list of (j, k) 0-indexed pairs in canonical order
    (j < k), restricted to variables present in `variable_names`.

    Example
    -------
    variable_names = ["price", "units", "cost", "revenue"]
    formulas       = ["price * units", "units * cost - revenue"]
    → [(0, 1), (1, 2)]   # (price,units) and (units,cost)
    """
    import re
    name_to_idx = {n: i for i, n in enumerate(variable_names)}
    pairs: set[tuple[int, int]] = set()
    pattern = re.compile(r'\b([A-Za-z_]\w*)\s*\*\s*([A-Za-z_]\w*)\b')

    for formula in formulas:
        if not formula:
            continue
        for m in pattern.finditer(formula):
            i = name_to_idx.get(m.group(1))
            j = name_to_idx.get(m.group(2))
            if i is not None and j is not None and i != j:
                pairs.add((min(i, j), max(i, j)))

    return sorted(pairs)


# ── Module alias for backward compatibility ───────────────────────────────────

TrainingResult = Serrana.TrainingResult
