from __future__ import annotations
import base64
import io
import math
from dataclasses import dataclass
import numpy as np
import torch
import torch.nn as nn


@dataclass
class TrainingResult:
    """All quantities produced during training — computed once, used by caller."""
    training_log:              list[dict]
    x_min:                     torch.Tensor   # [n_vars]  value summary min
    x_range:                   torch.Tensor   # [n_vars]  value summary range
    delta_x_min:               torch.Tensor   # [n_vars]  delta summary min
    delta_x_range:             torch.Tensor   # [n_vars]  delta summary range
    dynamics_jacobian_matrix:  torch.Tensor   # [n_vars, n_vars]  Jacobian J
    output_correlation_matrix: torch.Tensor   # [n_vars, n_vars]


class Embedding:
    """
    Static snapshot of a simulation run as a float32 tensor.
    Shape: [T+1, n_vars, D] — steps × variables × realizations.
    D=1 for scalar simulations; D=dimensionality for Monte Carlo.
    """

    def __init__(self, tensor: torch.Tensor, variable_names: list[str]):
        self.tensor = tensor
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
    def builder(cls, history: dict, variable_names: list[str], dimensionality: int = 1) -> "Embedding":
        D = max(1, dimensionality)
        cols = []
        for name in variable_names:
            steps = [
                np.broadcast_to(np.atleast_1d(np.asarray(v, dtype=np.float32)), (D,))
                for v in history.get(name, [])
            ]
            cols.append(np.stack(steps))  # [T+1, D]

        # Diagnostic: surface which variable has a mismatched shape
        shapes = [c.shape for c in cols]
        if len(set(shapes)) > 1:
            detail = {name: shape for name, shape in zip(variable_names, shapes) if shape != shapes[0]}
            raise ValueError(f"Embedding shape mismatch — D={D}, expected {shapes[0]}, offenders: {detail}")

        matrix = np.stack(cols, axis=1)   # [T+1, n_vars, D]
        return cls(tensor=torch.from_numpy(matrix), variable_names=variable_names)

    def to_bytes(self) -> bytes:
        buf = io.BytesIO()
        torch.save({"tensor": self.tensor, "variable_names": self.variable_names}, buf)
        return buf.getvalue()

    @classmethod
    def from_bytes(cls, data: bytes) -> "Embedding":
        payload = torch.load(io.BytesIO(data), weights_only=True)
        return cls(tensor=payload["tensor"], variable_names=payload["variable_names"])


# ── Transformer w/ (two-part: self-attention + multi-head Feed Forward Network) ──────────────

class _Transformer(nn.Module):
    """
    One transformer phase in two parts:

    Part 1 — Causal self-attention
        Each position attends to all previous positions.
        Learns which past dynamics predict the current step.

    Part 2 — Multi-head feedforward (position-wise)
        Applies a non-linear transformation to each position independently.
        Captures interactions that linear attention cannot represent.

    Pre-norm on both parts for training stability on short sequences.
    embed_dim must equal n_vars (no projection — dynamics space is preserved as-is).
    n_heads must divide n_vars exactly.
    """

    def __init__(self, n_vars: int, n_heads: int):
        super().__init__()
        if n_vars % n_heads != 0:
            raise ValueError(
                f"n_vars ({n_vars}) must be divisible by n_heads ({n_heads}). "
                f"Valid n_heads for this model: "
                f"{[h for h in range(1, n_vars + 1) if n_vars % h == 0]}"
            )

        # Part 1 — causal self-attention
        self.pre_attention_norm = nn.LayerNorm(n_vars)
        self.self_attention     = nn.MultiheadAttention(n_vars, n_heads, batch_first=True)

        # Part 2 — multi-head feedforward (4× expansion, GELU)
        self.pre_feedforward_norm = nn.LayerNorm(n_vars)
        self.feedforward = nn.Sequential(
            nn.Linear(n_vars, n_vars * 4),
            nn.GELU(),
            nn.Linear(n_vars * 4, n_vars),
        )

    def forward(
        self,
        sequence: torch.Tensor,     # [1, T, n_vars]
        causal_mask: torch.Tensor,  # [T, T] boolean upper-triangular
    ) -> tuple[torch.Tensor, torch.Tensor]:
        
        normed = self.pre_attention_norm(sequence)
        attended, weights = self.self_attention(normed, normed, normed, attn_mask=causal_mask)
        sequence = sequence + attended

        # Part 2 — feedforward with residual
        sequence = sequence + self.feedforward(self.pre_feedforward_norm(sequence))

        return sequence, weights


# ── Cross-attention block ──────────────────────────────────────────────────────

class _CrossAttentionBlock(nn.Module):
    """
    One cross-attention step: x attends to context (key/value stream).

    Pre-norm applied independently to both query (x) and context before MHA.
    Causal mask applied — position t only attends to context positions ≤ t,
    preserving temporal consistency across streams.
    Residual applied to the query stream only.
    No FFN — self-attention in _Transformer already covers position-wise nonlinearity.
    """

    def __init__(self, n_vars: int, n_heads: int):
        super().__init__()
        self.query_norm   = nn.LayerNorm(n_vars)
        self.context_norm = nn.LayerNorm(n_vars)
        self.attention    = nn.MultiheadAttention(n_vars, n_heads, batch_first=True)

    def forward(
        self,
        x:           torch.Tensor,   # [1, T, n_vars]  — query stream
        context:     torch.Tensor,   # [1, T, n_vars]  — key/value stream
        causal_mask: torch.Tensor,   # [T, T]  — shared causal mask
    ) -> torch.Tensor:               # [1, T, n_vars]
        q, k = self.query_norm(x), self.context_norm(context)
        attended, _ = self.attention(q, k, k, attn_mask=causal_mask)
        return x + attended          # residual on query stream


# ── ScillionNet ────────────────────────────────────────────────────────────────

class ScillionNet(nn.Module):
    """

    Architecture — analytically grounded, minimal learned parameters.
    ────────────────────────────────────────────────────────────────

    Phase 0 — KDE mode extraction  [T+1, n_vars, D] → [T+1, n_vars]
        Most probable value via mean shift: finds the mode of D Monte Carlo
        realizations at each (t, v) using Gaussian KDE with Scott's bandwidth.
        For D=1 returns the single value unchanged.

    Phase 1 — Min-max scaling + finite differences  [T+1, n_vars] → [T, n_vars]
        scaled_mode = (mode - min) / (max - min)   per variable, over time axis
        delta       = scaled_mode[1:] - scaled_mode[:-1]
        min and max saved for denormalization of mixture means.

    Phase 2 — Dynamics Jacobian  [n_vars, n_vars]  (analytical, no parameters)
        J[i,j] = ∂(Δxᵢ)/∂xⱼ — change in variable i per unit change in variable j.
        Estimated via least squares: X @ Jᵀ ≈ Δ  →  J = lstsq(X, Δ).solutionᵀ
        Asymmetric: preserves causal direction (who drives whom).

    Phase 3 — Sinusoidal positional encoding  (no parameters)
        Shared PE added to both streams before the transformer.

    Phase 4 — Dual-stream transformer  (LEARNED PARAMETERS)
        Two parallel causal streams, N layers each, communicating via cross-attention.

        Local stream  — delta @ J  [T, n_vars]
            Captures HOW FAST each variable moves and in what causal direction.
            Self-attention: which past dynamics predict current dynamics?

        Global stream — scaled_mode[:-1]  [T, n_vars]
            Captures WHERE the system is in state space.
            Self-attention: which past states predict current state?

        Per layer — applied in order:
            local_seq  = _Transformer(local_seq)              self-attn + FFN
            global_seq = _Transformer(global_seq)             self-attn + FFN
            local_seq  = _CrossAttention(Q=local,  KV=global) local asks: where am I?
            global_seq = _CrossAttention(Q=global, KV=local)  global asks: how fast?

        Merge: last_token = local_seq[T-1] + global_seq[T-1]
        Causal mask applied to both self- and cross-attention.

    Phase 5 — Output correlation matrix  [n_vars, n_vars]  (analytical, Pearson)
        Pearson correlation of scaled_mode across timesteps.
        Applied with a learnable gate:  (GATE IS LEARNED)
            output = σ(gate) · (last_token @ output_correlation_matrix)
                   + (1 - σ(gate)) · last_token

    Phase 6 — Mixture Density head  (LEARNED PARAMETERS)
        LayerNorm → Linear(n_vars → n_vars · n_components · 3)
        π[v,k] = softmax   μ[v,k] = raw   σ[v,k] = exp(raw).clamp(≥ε)

    Phase 7 — Denormalization + mode  → [n_vars]
        Denormalize mixture means/stds to real-world units.
        Mode: dominant component by full mixture density evaluation.

    Learned parameters
    ──────────────────
    - Local/global self-attention Q, K, V, FFN weights  (phase 4)
    - Local→global and global→local cross-attention weights  (phase 4)
    - Output correlation gate — scalar  (phase 5)
    - Mixture density head weights  (phase 6)

    Analytical (no parameters)
    ──────────────────────────
    - KDE mode via mean shift (phase 0)
    - Min-max scaling + finite differences (phases 1)
    - Dynamics Jacobian J (phase 2)
    - Positional encoding (phase 3)
    - Output correlation matrix — Pearson (phase 5)

    Training objective
    ──────────────────
    Target: all D realization values at step T, scaled via mode-derived params [n_vars, D]
    Loss:   Gaussian mixture NLL
            L = -1/D · Σ_d Σ_v log( Σ_k π[v,k] · N(x[v,d] | μ[v,k], σ[v,k]) )
    """

    def __init__(
        self,
        n_vars:       int,
        n_heads:      int = 1,
        n_layers:     int = 1,
        n_components: int = 3,
    ):
        super().__init__()
        self.n_vars       = n_vars
        self.n_components = n_components

        # Phase 4 — dual-stream transformer
        self.local_phases        = nn.ModuleList([_Transformer(n_vars, n_heads)        for _ in range(n_layers)])
        self.global_phases       = nn.ModuleList([_Transformer(n_vars, n_heads)        for _ in range(n_layers)])
        self.local_cross_phases  = nn.ModuleList([_CrossAttentionBlock(n_vars, n_heads) for _ in range(n_layers)])
        self.global_cross_phases = nn.ModuleList([_CrossAttentionBlock(n_vars, n_heads) for _ in range(n_layers)])

        # Phase 5 — learnable gate for output correlation matrix
        # sigmoid(0) = 0.5 — balanced starting point
        self.output_correlation_gate = nn.Parameter(torch.tensor(0.0))

        # Phase 6 — mixture density head
        self.mixture_density_head = nn.Sequential(
            nn.LayerNorm(n_vars),
            nn.Linear(n_vars, n_vars * n_components * 3),
        )

    # ── Analytical structural matrices ────────────────────────────────────────

    @staticmethod
    def compute_dynamics_jacobian_matrix(
        delta_tensor: torch.Tensor,   # [T, n_vars]
        state_tensor: torch.Tensor,   # [T, n_vars] — scaled mode at t = 0..T-1
    ) -> torch.Tensor:
        """
        Jacobian J of the dynamics: Δx ≈ J @ x.

        Estimated via least squares:
            X @ Jᵀ ≈ Δ   (in matrix form, X = state [T, n_vars], Δ = delta [T, n_vars])
            Jᵀ = lstsq(X, Δ).solution   [n_vars, n_vars]
            J  = Jᵀ.T

        J[i,j] = ∂(Δxᵢ)/∂xⱼ — change in variable i per unit change in variable j.
        Asymmetric: preserves causal direction. Applied as delta @ J in the backbone.

        Named dynamics_jacobian_matrix for API compatibility; the matrix computed
        is the Jacobian J (not JᵀJ). Use delta @ J to preserve who-drives-whom.

        Input:  delta_tensor [T, n_vars], state_tensor [T, n_vars]
        Output: [n_vars, n_vars]
        """
        J_T = torch.linalg.lstsq(state_tensor, delta_tensor).solution   # Jᵀ [n_vars, n_vars]
        return torch.nan_to_num(J_T.T)                                   # J = Jᵀ.T

    @staticmethod
    def compute_output_correlation_matrix(
        scaled_mode: torch.Tensor,   # [T+1, n_vars]
    ) -> torch.Tensor:
        """
        Pearson correlation of the scaled mode trajectory across timesteps.
        Used in phase 5 to reintroduce co-position structure.
        Pearson is correct here because we are decoding — we want a symmetric
        matrix in [-1, 1] that maps relative co-position, not raw magnitudes.

        Output: [n_vars, n_vars]
        """
        obs = scaled_mode - scaled_mode.mean(dim=0, keepdim=True)          # [T+1, n_vars]
        cov = (obs.T @ obs) / max(obs.shape[0] - 1, 1)
        std = cov.diagonal().sqrt().clamp(min=1e-6)
        return torch.nan_to_num(cov / (std.unsqueeze(0) * std.unsqueeze(1)))

    @staticmethod
    def compute_positional_encoding(
        sequence_length: int,
        n_vars:          int,
        device:          torch.device,
    ) -> torch.Tensor:
        """Sinusoidal positional encoding. [T, n_vars]."""
        positional_encoding = torch.zeros(sequence_length, n_vars, device=device)
        positions           = torch.arange(sequence_length, device=device).unsqueeze(1).float()
        frequency_divisors  = torch.exp(
            torch.arange(0, n_vars, 2, device=device).float()
            * (-math.log(10000.0) / n_vars)
        )
        positional_encoding[:, 0::2] = torch.sin(positions * frequency_divisors)
        positional_encoding[:, 1::2] = torch.cos(positions * frequency_divisors[:positional_encoding[:, 1::2].shape[1]])
        return positional_encoding

    # ── Core forward backbone ─────────────────────────────────────────────────

    def backbone(
        self,
        values: torch.Tensor,           # [T+1, n_vars]  — value summary: most probable value over R per step
        deltas: torch.Tensor,           # [T,   n_vars]  — delta summary: most probable change over R per step
        dynamics_jacobian_matrix:  torch.Tensor,   # [n_vars, n_vars]  Jacobian J
        output_correlation_matrix: torch.Tensor,   # [n_vars, n_vars]
    ) -> tuple[torch.Tensor, torch.Tensor]:
        """
        Phases 1–5. Returns (decoded_last_token [n_vars], local attention_weights [T, T]).

        Two independent summaries over R enter as separate streams:
            local  — deltas @ J  [T, n_vars]  causal rates of change
            global — values[:-1] [T, n_vars]  absolute state position
        """
        T = deltas.size(0)

        # Local stream: most probable change per step, projected through Jacobian
        local_seq  = deltas @ dynamics_jacobian_matrix        # [T, n_vars]

        # Global stream: most probable value per step (drop last — that's the prediction target)
        global_seq = values[:-1]                              # [T, n_vars]

        # Phase 3 — shared positional encoding
        pe = self.compute_positional_encoding(T, self.n_vars, local_seq.device)
        local_seq  = (local_seq  + pe).unsqueeze(0)                   # [1, T, n_vars]
        global_seq = (global_seq + pe).unsqueeze(0)                   # [1, T, n_vars]

        # Phase 4 — causal mask (shared across both streams and cross-attention)
        causal_mask = torch.triu(
            torch.ones(T, T, device=local_seq.device), diagonal=1
        ).bool()

        last_local_weights = torch.zeros(T, T, device=local_seq.device)

        for local_self, global_self, local_cross, global_cross in zip(
            self.local_phases, self.global_phases,
            self.local_cross_phases, self.global_cross_phases,
        ):
            # Self-attention in each stream independently
            local_seq,  lw = local_self( local_seq,  causal_mask)
            global_seq, _  = global_self(global_seq, causal_mask)
            last_local_weights = lw.squeeze(0)

            # Cross-attention: each stream attends to the other
            local_seq  = local_cross( local_seq,  global_seq, causal_mask)  # local asks: where am I?
            global_seq = global_cross(global_seq, local_seq,  causal_mask)  # global asks: how fast?

        # Merge: sum last tokens from both streams
        last_token = local_seq[0, -1, :] + global_seq[0, -1, :]      # [n_vars]

        # Phase 5 — output correlation matrix with learnable gate
        gate          = self.output_correlation_gate.sigmoid()
        decoded_token = (
            gate * (last_token @ output_correlation_matrix)
            + (1.0 - gate) * last_token
        )                                                              # [n_vars]

        return decoded_token, last_local_weights

    def _mixture_parameters(
        self,
        decoded_token: torch.Tensor,   # [n_vars]
    ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """
        Phase 6. Returns (mixture_weights, mixture_means, mixture_stds)
        all in scaled space, shape [n_vars, n_components].
        """
        raw = self.mixture_density_head(decoded_token)                    # [n_vars * n_components * 3]
        raw = raw.view(self.n_vars, self.n_components, 3)                 # [n_vars, n_components, 3]

        mixture_weights = raw[:, :, 0].softmax(dim=-1)                   # [n_vars, n_components]
        mixture_means   = raw[:, :, 1]                                    # [n_vars, n_components]
        mixture_stds    = raw[:, :, 2].exp().clamp(min=1e-4)              # [n_vars, n_components]

        return mixture_weights, mixture_means, mixture_stds

    # ── Forward pass ──────────────────────────────────────────────────────────

    def forward(
        self,
        embedding_tensor:          torch.Tensor,          # [T+1, n_vars, R]
        dynamics_jacobian_matrix:  torch.Tensor | None = None,
        output_correlation_matrix: torch.Tensor | None = None,
    ) -> tuple[
        torch.Tensor,   # prediction               [n_vars]  real-world units
        torch.Tensor,   # mixture_weights           [n_vars, n_components]
        torch.Tensor,   # mixture_means             [n_vars, n_components]  real units
        torch.Tensor,   # mixture_stds              [n_vars, n_components]  real units
        torch.Tensor,   # dynamics_jacobian_matrix  [n_vars, n_vars]
        torch.Tensor,   # output_correlation_matrix [n_vars, n_vars]
        torch.Tensor,   # attention_weights         [T, T]
    ]:
        # Two independent R-summaries
        # Summary 1 — most probable value at each timestep (KDE mode over R)
        value_mode              = _kde_mode_shift(embedding_tensor)              # [T+1, n_vars]
        values, x_min, x_range  = minmax_scale_1d(value_mode)                   # [T+1, n_vars], [n_vars], [n_vars]

        # Summary 2 — most probable change at each timestep (KDE mode over R of per-R deltas)
        # Independent from summary 1: mode(Δx) ≠ Δ(mode(x)) for nonlinear systems
        delta_per_r               = embedding_tensor[1:] - embedding_tensor[:-1] # [T, n_vars, R]
        delta_mode                = _kde_mode_shift(delta_per_r)                 # [T, n_vars]
        deltas, _, _              = minmax_scale_1d(delta_mode)                 # [T, n_vars]  (delta scaling params not needed in forward)

        if dynamics_jacobian_matrix is None:
            dynamics_jacobian_matrix  = self.compute_dynamics_jacobian_matrix(deltas, values[:-1])

        if output_correlation_matrix is None:
            output_correlation_matrix = self.compute_output_correlation_matrix(values)

        decoded_token, attention_weights = self.backbone(
            values, deltas, dynamics_jacobian_matrix, output_correlation_matrix
        )

        mixture_weights, mixture_means_scaled, mixture_stds_scaled = (
            self._mixture_parameters(decoded_token)
        )

        # Denormalize to real-world units using value summary scaling
        mixture_means_real = mixture_means_scaled * x_range.unsqueeze(1) + x_min.unsqueeze(1)
        mixture_stds_real  = mixture_stds_scaled  * x_range.unsqueeze(1)

        prediction = _mixture_mode(
            mixture_weights, mixture_means_scaled, mixture_stds_scaled, mixture_means_real
        )

        return (
            prediction,
            mixture_weights,
            mixture_means_real,
            mixture_stds_real,
            dynamics_jacobian_matrix,
            output_correlation_matrix,
            attention_weights,
        )

    # ── Autoregressive multi-step prediction ─────────────────────────────────

    def predict_n_steps(
        self,
        input_vector:              torch.Tensor,          # [n_vars] real-world values
        n_steps:                   int,
        x_min:                     torch.Tensor,          # [n_vars] value summary min
        x_range:                   torch.Tensor,          # [n_vars] value summary range
        delta_x_min:               torch.Tensor,          # [n_vars] delta summary min
        delta_x_range:             torch.Tensor,          # [n_vars] delta summary range
        dynamics_jacobian_matrix:  torch.Tensor,          # [n_vars, n_vars]
        output_correlation_matrix: torch.Tensor,          # [n_vars, n_vars]
        variable_bounds:           list[list[float | None]] | None = None,
    ) -> list[dict]:
        """
        Autoregressive n-step prediction from a single input state.

        Each predicted step's mode becomes the input for the next step.
        The sequence grows at each iteration, giving the transformer more
        context and naturally widening the mixture uncertainty over time.

        Returns a list of dicts — one per step — each containing:
            step, prediction, mixture_weights, mixture_means, mixture_stds
        All means/stds are in real-world units.
        """
        # Pre-build bound tensors once (real-world units) if constraints exist
        lower_bounds: torch.Tensor | None = None
        upper_bounds: torch.Tensor | None = None
        if variable_bounds:
            lower_bounds = torch.tensor(
                [b[0] if b[0] is not None else float("-inf") for b in variable_bounds],
                dtype=torch.float32,
            )
            upper_bounds = torch.tensor(
                [b[1] if b[1] is not None else float("inf") for b in variable_bounds],
                dtype=torch.float32,
            )

        # Scale input value into the training value space
        first_value  = (input_vector - x_min) / x_range.clamp(min=1e-6)    # [n_vars]

        # Seed: two identical steps so delta = 0 at the start (no prior change known)
        value_seq = first_value.unsqueeze(0).expand(2, -1).clone()          # [2, n_vars]

        step_predictions: list[dict] = []
        self.eval()
        with torch.no_grad():
            for step in range(n_steps):
                # Compute delta summary from growing value sequence
                # Unscale diffs back to real-world units, then rescale with delta params
                raw_diffs  = (value_seq[1:] - value_seq[:-1]) * x_range     # [T, n_vars] real units
                delta_seq  = (raw_diffs - delta_x_min) / delta_x_range.clamp(min=1e-6)  # [T, n_vars]

                decoded_token, _ = self.backbone(
                    value_seq, delta_seq, dynamics_jacobian_matrix, output_correlation_matrix
                )
                mixture_weights, mixture_means_scaled, mixture_stds_scaled = (
                    self._mixture_parameters(decoded_token)
                )

                mixture_means_real = mixture_means_scaled * x_range.unsqueeze(1) + x_min.unsqueeze(1)
                mixture_stds_real  = mixture_stds_scaled  * x_range.unsqueeze(1)

                prediction_real = _mixture_mode(
                    mixture_weights, mixture_means_scaled, mixture_stds_scaled, mixture_means_real
                )

                if lower_bounds is not None:
                    prediction_real = torch.maximum(prediction_real, lower_bounds)
                if upper_bounds is not None:
                    prediction_real = torch.minimum(prediction_real, upper_bounds)

                step_predictions.append({
                    "step": step + 1,
                    "prediction": prediction_real.tolist(),
                    "mixture_weights": mixture_weights.tolist(),
                    "mixture_means": mixture_means_real.tolist(),
                    "mixture_stds": mixture_stds_real.tolist(),
                })

                # Append next step to value sequence (scaled)
                next_value = (prediction_real - x_min) / x_range.clamp(min=1e-6)
                value_seq  = torch.cat([value_seq, next_value.unsqueeze(0)], dim=0)

        return step_predictions

    # ── Serialization ─────────────────────────────────────────────────────────

    def to_base64(self) -> str:
        buf = io.BytesIO()
        torch.save(self.state_dict(), buf)
        return base64.b64encode(buf.getvalue()).decode("utf-8")

    @classmethod
    def from_base64(cls, b64: str, n_vars: int, **kwargs) -> "ScillionNet":
        network = cls(n_vars=n_vars, **kwargs)
        network.load_state_dict(
            torch.load(io.BytesIO(base64.b64decode(b64)), weights_only=True)
        )
        network.eval()
        return network

    @classmethod
    def from_embedding(cls, embedding: Embedding, **kwargs) -> "ScillionNet":
        return cls(n_vars=embedding.n_vars, **kwargs)

    # ── Self-supervised training ───────────────────────────────────────────────

    def train_on_embedding(
        self,
        embedding:    Embedding,
        epochs:       int   = 200,
        lr:           float = 1e-3,
    ) -> TrainingResult:
        """
        Self-supervised Mixture Density training.

        Target: all D realization values at step T, scaled via mode-derived params [n_vars, D].
        Loss:   Gaussian mixture NLL against every realization.
        The mixture learns whatever shape the Monte Carlo distribution has —
        bimodal, skewed, heavy-tailed.

        Returns TrainingResult with training_log plus all precomputed analytical
        quantities so callers never recompute them.
        """
        # Two independent R-summaries (same logic as forward())
        value_mode                          = _kde_mode_shift(embedding.tensor)
        values, x_min_tensor, x_range_tensor = minmax_scale_1d(value_mode)

        delta_per_r                              = embedding.tensor[1:] - embedding.tensor[:-1]  # [T, n_vars, R]
        delta_mode                               = _kde_mode_shift(delta_per_r)
        deltas, dx_min_tensor, dx_range_tensor   = minmax_scale_1d(delta_mode)

        # Analytical matrices — computed once, fixed across all epochs
        dynamics_jacobian_matrix  = self.compute_dynamics_jacobian_matrix(deltas, values[:-1])
        output_correlation_matrix = self.compute_output_correlation_matrix(values)

        # Target: all R realization values at the final step, scaled via value summary params
        final_realizations  = torch.nan_to_num(embedding.tensor[-1]).clamp(-1e30, 1e30)   # [n_vars, R]
        target_realizations = (
            final_realizations - x_min_tensor.unsqueeze(-1)
        ) / x_range_tensor.clamp(min=1e-6).unsqueeze(-1)                                  # [n_vars, R]

        optimizer    = torch.optim.Adam(self.parameters(), lr=lr)
        training_log: list[dict] = []

        self.train()
        for epoch in range(epochs):
            decoded_token, _ = self.backbone(
                values, deltas, dynamics_jacobian_matrix, output_correlation_matrix
            )
            mixture_weights, mixture_means, mixture_stds = self._mixture_parameters(decoded_token)

            loss = _gaussian_mixture_nll(
                target_realizations, mixture_weights, mixture_means, mixture_stds
            )

            optimizer.zero_grad()
            loss.backward()
            optimizer.step()

            if epoch % max(1, epochs // 20) == 0:
                loss_val = loss.item()
                training_log.append({"epoch": epoch, "loss": round(loss_val, 6) if math.isfinite(loss_val) else 0.0})

        self.eval()
        final_val = loss.item()
        training_log.append({"epoch": epochs, "loss": round(final_val, 6) if math.isfinite(final_val) else 0.0})

        return TrainingResult(
            training_log              = training_log,
            x_min                     = x_min_tensor,
            x_range                   = x_range_tensor,
            delta_x_min               = dx_min_tensor,
            delta_x_range             = dx_range_tensor,
            dynamics_jacobian_matrix  = dynamics_jacobian_matrix,
            output_correlation_matrix = output_correlation_matrix,
        )


# ── Module-level helpers ───────────────────────────────────────────────────────

def _kde_mode_shift(tensor: torch.Tensor) -> torch.Tensor:
    """
    KDE mode via mean shift algorithm.
    Input:  [T+1, n_vars, D] — raw Monte Carlo realizations
    Output: [T+1, n_vars]    — most probable value across D at each (t, v)

    For D=1 returns the single value unchanged.
    Bandwidth uses Scott's rule: h = D^(-1/5) · std(x, dim=D).
    Converges in ~5 iterations; capped at 10.
    """
    D = tensor.shape[-1]
    if D == 1:
        return tensor.squeeze(-1)

    x_mode = tensor.median(dim=-1).values                    # [T+1, n_vars]  start at median
    h      = tensor.std(dim=-1).clamp(min=1e-6) * (D ** -0.2)  # Scott's bandwidth [T+1, n_vars]

    for _ in range(10):
        diff    = (tensor - x_mode.unsqueeze(-1)) / h.unsqueeze(-1)   # [T+1, n_vars, D]
        weights = torch.exp(-0.5 * diff ** 2)                          # Gaussian kernel
        weights = weights / weights.sum(dim=-1, keepdim=True)          # normalize to sum=1
        x_mode  = (weights * tensor).sum(dim=-1)                       # weighted mean → mode

    return x_mode


def minmax_scale_1d(
    tensor: torch.Tensor,   # [T+1, n_vars]
) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    """
    Per-variable min-max scaling of a mode trajectory.
    x̂ = (x - min) / (max - min)
    Returns (scaled [T+1, n_vars], x_min [n_vars], x_range [n_vars]).
    Range is clamped to avoid division by zero for constant variables.
    """
    tensor  = torch.nan_to_num(tensor).clamp(-1e30, 1e30)
    x_min   = tensor.min(dim=0).values    # [n_vars]
    x_max   = tensor.max(dim=0).values    # [n_vars]
    x_range = (x_max - x_min).clamp(min=1e-6)
    return (tensor - x_min) / x_range, x_min, x_range



def _gaussian_mixture_nll(
    target_realizations: torch.Tensor,   # [n_vars, D]
    mixture_weights:     torch.Tensor,   # [n_vars, n_components]
    mixture_means:       torch.Tensor,   # [n_vars, n_components]
    mixture_stds:        torch.Tensor,   # [n_vars, n_components]
) -> torch.Tensor:
    """
    Negative log-likelihood of a Gaussian mixture evaluated at all D realizations.

    L = -1/D · Σ_d Σ_v log( Σ_k π[v,k] · N(x[v,d] | μ[v,k], σ[v,k]) )

    Uses log-sum-exp for numerical stability.
    """
    targets = target_realizations.unsqueeze(-1)   # [n_vars, D, 1]
    means   = mixture_means.unsqueeze(1)           # [n_vars, 1, n_components]
    stds    = mixture_stds.unsqueeze(1)            # [n_vars, 1, n_components]
    weights = mixture_weights.unsqueeze(1)         # [n_vars, 1, n_components]

    log_gaussian = (
        -0.5 * ((targets - means) / stds) ** 2
        - stds.log()
        - 0.5 * math.log(2 * math.pi)
    )                                              # [n_vars, D, n_components]

    log_mixture = torch.logsumexp(
        weights.log() + log_gaussian, dim=-1
    )                                              # [n_vars, D]

    return -log_mixture.mean()


def _mixture_mode(
    mixture_weights:          torch.Tensor,   # [n_vars, n_components]
    mixture_means_scaled:     torch.Tensor,   # [n_vars, n_components]
    mixture_stds:             torch.Tensor,   # [n_vars, n_components]
    mixture_means_real:       torch.Tensor,   # [n_vars, n_components]
) -> torch.Tensor:
    """
    Mode of the mixture per variable: evaluates the full mixture density at
    each component mean and returns the real-world mean of the dominant component.
    [n_vars, n_components] → [n_vars].
    """
    candidate_points = mixture_means_scaled.unsqueeze(-1)   # [n_vars, n_components, 1]
    eval_means       = mixture_means_scaled.unsqueeze(1)    # [n_vars, 1, n_components]
    eval_stds        = mixture_stds.unsqueeze(1)
    eval_weights     = mixture_weights.unsqueeze(1)

    density_at_candidates = (
        eval_weights
        * torch.exp(-0.5 * ((candidate_points - eval_means) / eval_stds) ** 2)
        / (eval_stds * math.sqrt(2 * math.pi))
    ).sum(dim=-1)                                           # [n_vars, n_components]

    dominant_component = density_at_candidates.argmax(dim=-1)              # [n_vars]
    return mixture_means_real[torch.arange(mixture_means_real.size(0)), dominant_component]
