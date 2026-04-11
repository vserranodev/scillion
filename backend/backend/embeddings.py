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
    x_min:                     torch.Tensor   # [n_vars]
    x_range:                   torch.Tensor   # [n_vars]
    dynamics_hessian_matrix:   torch.Tensor   # [n_vars, n_vars]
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
    def builder(cls, history: dict, variable_names: list[str]) -> "Embedding":
        cols = []
        for name in variable_names:
            array = np.asarray(history[name], dtype=np.float32)
            if array.ndim == 1:
                array = array[:, np.newaxis]
            cols.append(array)
        matrix = np.stack(cols, axis=1)        # [T+1, n_vars, D]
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
        self.feedforward          = nn.Sequential(
            nn.Linear(n_vars, n_vars * 4),
            nn.GELU(),
            nn.Linear(n_vars * 4, n_vars),
        )

    def forward(
        self,
        sequence: torch.Tensor,     # [1, T, n_vars]
        causal_mask: torch.Tensor,  # [T, T] boolean upper-triangular
    ) -> tuple[torch.Tensor, torch.Tensor]:
        # Part 1 — self-attention with residual
        normed           = self.pre_attention_norm(sequence)
        attended, weights = self.self_attention(normed, normed, normed, attn_mask=causal_mask)
        sequence         = sequence + attended

        # Part 2 — feedforward with residual
        sequence = sequence + self.feedforward(self.pre_feedforward_norm(sequence))

        return sequence, weights


# ── ScillionNet ────────────────────────────────────────────────────────────────

class ScillionNet(nn.Module):
    """

    Architecture — analytically grounded, minimal learned parameters.
    ────────────────────────────────────────────────────────────────

    Phase 0 — Min-max scaling  [T+1, n_vars, D] → [T+1, n_vars, D]
        Per-variable: x̂ = (x - min) / (max - min)
        Preserves the real empirical distribution shape.
        Does NOT force a Gaussian — the distribution that emerges from
        the simulation's behaviour is kept intact.
        min and max saved for denormalization of mixture means.

    Phase 1 — Consensus + finite differences  [T+1, n_vars, D] → [T, n_vars]
        consensus = mean(X̂, dim=D)                [T+1, n_vars]
        delta     = consensus[1:] - consensus[:-1] [T, n_vars]
        Network operates entirely in dynamics space.

    Phase 2 — Dynamics hessian matrix  [n_vars, n_vars]  (analytical, no parameters)
        Pure covariance of the finite differences — no Pearson normalization.
        H[i,j] = cov(Δx_i, Δx_j) = E[Δx_i·Δx_j] - E[Δx_i]·E[Δx_j]
        Preserves real magnitudes of co-movement.
        Applied: dynamics_sequence = delta @ dynamics_hessian_matrix  [T, n_vars]

    Phase 3 — Sinusoidal positional encoding  (no parameters)
        dynamics_sequence += PE(T, n_vars)

    Phase 4 — N × transformer phases  (LEARNED PARAMETERS)
        embed_dim = n_vars — no projection, dynamics space preserved.
        Part 1: causal self-attention (Q,K,V weights) + residual
        Part 2: multi-head feedforward (Linear→GELU→Linear) + residual
        Learns: which past dynamics predict the next step,
                and the stochastic margin the simulation's randomness introduces.

    Phase 5 — Output correlation matrix  [n_vars, n_vars]  (analytical, Pearson here)
        Pearson correlation of the scaled values across all timesteps and realizations.
        Applied with a learnable gate:  (GATE IS LEARNED)
            output = σ(gate) · (last_token @ output_correlation_matrix)
                   + (1 - σ(gate)) · last_token
        Reintroduces co-position structure for decoding back to value space.
        Gate learns how much of the structural decoding to apply.

    Phase 6 — Mixture Density head  (LEARNED PARAMETERS)
        LayerNorm → Linear(n_vars → n_vars · n_components · 3)
        reshape → [n_vars, n_components, 3]
        π[v,k] = softmax(raw[v,:,0])        mixture weights
        μ[v,k] = raw[v,k,1]                 component means (scaled space)
        σ[v,k] = exp(raw[v,k,2]).clamp(≥ε) component stds

    Phase 7 — Denormalization + mode  → [n_vars]
        μ_real[v,k] = μ[v,k] · (max[v] - min[v]) + min[v]
        σ_real[v,k] = σ[v,k] · (max[v] - min[v])
        Mode: evaluate full mixture density at each component mean,
              select the mean with the highest density value.

    Learned parameters
    ──────────────────
    - Transformer Q, K, V, FFN weights (phases 4)
    - Output correlation gate — scalar (phase 5)
    - Mixture density head weights (phase 6)

    Analytical (no parameters)
    ──────────────────────────
    - Min-max scaling (phase 0)
    - Finite differences (phase 1)
    - Dynamics hessian matrix — pure covariance of Δ (phase 2)
    - Positional encoding (phase 3)
    - Output correlation matrix — Pearson of values (phase 5)

    Training objective
    ──────────────────
    Target: all D realization values at step T in scaled space [n_vars, D]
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

        # Phase 4 — transformer phases
        self.transformer_phases = nn.ModuleList([
            _Transformer(n_vars, n_heads) for _ in range(n_layers)
        ])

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
    def compute_dynamics_hessian_matrix(
        delta_tensor: torch.Tensor,   # [T, n_vars]
    ) -> torch.Tensor:
        """
        Pure covariance matrix of the finite differences. No Pearson normalization.
        Preserves real magnitudes of co-movement between variables.

        H[i,j] = cov(Δx_i, Δx_j)

        Input:  [T, n_vars]  — consensus finite differences
        Output: [n_vars, n_vars]
        """
        centered   = delta_tensor - delta_tensor.mean(dim=0, keepdim=True)
        covariance = (centered.T @ centered) / max(delta_tensor.shape[0] - 1, 1)
        return torch.nan_to_num(covariance)

    @staticmethod
    def compute_output_correlation_matrix(
        scaled_tensor: torch.Tensor,   # [T+1, n_vars, D]
    ) -> torch.Tensor:
        """
        Pearson correlation of the scaled values across all timesteps and
        realizations. Used in phase 5 to reintroduce co-position structure.
        Pearson is correct here because we are decoding — we want a symmetric
        matrix in [-1, 1] that maps relative co-position, not raw magnitudes.

        Output: [n_vars, n_vars]
        """
        observations = scaled_tensor.permute(0, 2, 1).reshape(-1, scaled_tensor.shape[1])
        observations = observations - observations.mean(dim=0, keepdim=True)
        covariance   = (observations.T @ observations) / max(observations.shape[0] - 1, 1)
        std_per_var  = covariance.diagonal().sqrt().clamp(min=1e-6)
        return torch.nan_to_num(covariance / (std_per_var.unsqueeze(0) * std_per_var.unsqueeze(1)))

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

    def _forward_backbone(
        self,
        scaled_tensor:            torch.Tensor,   # [T+1, n_vars, D]
        dynamics_hessian_matrix:  torch.Tensor,   # [n_vars, n_vars]
        output_correlation_matrix: torch.Tensor,  # [n_vars, n_vars]
    ) -> tuple[torch.Tensor, torch.Tensor]:
        """
        Phases 1–5. Returns (decoded_last_token [n_vars], attention_weights [T, T]).
        """
        # Phase 1 — consensus across D + finite differences
        consensus         = scaled_tensor.mean(dim=-1)                    # [T+1, n_vars]
        delta_tensor      = consensus[1:] - consensus[:-1]                # [T, n_vars]

        # Phase 2 — apply dynamics hessian matrix
        dynamics_sequence = delta_tensor @ dynamics_hessian_matrix        # [T, n_vars]

        # Phase 3 — positional encoding
        dynamics_sequence = dynamics_sequence + self.compute_positional_encoding(
            dynamics_sequence.size(0), self.n_vars, dynamics_sequence.device
        )

        # Phase 4 — causal transformer phases
        sequence_length = dynamics_sequence.size(0)
        causal_mask     = torch.triu(
            torch.ones(sequence_length, sequence_length, device=dynamics_sequence.device),
            diagonal=1,
        ).bool()

        transformer_input      = dynamics_sequence.unsqueeze(0)           # [1, T, n_vars]
        last_attention_weights = torch.zeros(
            sequence_length, sequence_length, device=dynamics_sequence.device
        )
        for transformer_phase in self.transformer_phases:
            transformer_input, last_attention_weights = transformer_phase(
                transformer_input, causal_mask
            )
            last_attention_weights = last_attention_weights.squeeze(0)

        last_token = transformer_input[0, -1, :]                          # [n_vars]

        # Phase 5 — output correlation matrix with learnable gate
        gate         = self.output_correlation_gate.sigmoid()
        decoded_token = (
            gate * (last_token @ output_correlation_matrix)
            + (1.0 - gate) * last_token
        )                                                                  # [n_vars]

        return decoded_token, last_attention_weights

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
        embedding_tensor:           torch.Tensor,        # [T+1, n_vars, D]
        dynamics_hessian_matrix:    torch.Tensor | None = None,
        output_correlation_matrix:  torch.Tensor | None = None,
    ) -> tuple[
        torch.Tensor,   # prediction               [n_vars]  real-world units
        torch.Tensor,   # mixture_weights           [n_vars, n_components]
        torch.Tensor,   # mixture_means             [n_vars, n_components]  real units
        torch.Tensor,   # mixture_stds              [n_vars, n_components]  real units
        torch.Tensor,   # dynamics_hessian_matrix   [n_vars, n_vars]
        torch.Tensor,   # output_correlation_matrix [n_vars, n_vars]
        torch.Tensor,   # attention_weights         [T, T]
    ]:
        # Phase 0 — min-max scaling
        scaled_tensor, x_min, x_range = minmax_scale(embedding_tensor)

        if dynamics_hessian_matrix is None:
            consensus              = scaled_tensor.mean(dim=-1)
            delta_tensor           = consensus[1:] - consensus[:-1]
            dynamics_hessian_matrix = self.compute_dynamics_hessian_matrix(delta_tensor)

        if output_correlation_matrix is None:
            output_correlation_matrix = self.compute_output_correlation_matrix(scaled_tensor)

        decoded_token, attention_weights = self._forward_backbone(
            scaled_tensor, dynamics_hessian_matrix, output_correlation_matrix
        )

        mixture_weights, mixture_means_scaled, mixture_stds_scaled = (
            self._mixture_parameters(decoded_token)
        )

        # Phase 7 — denormalize to real-world units
        variable_range = x_range.squeeze(0).mean(dim=-1)                  # [n_vars]
        variable_min   = x_min.squeeze(0).mean(dim=-1)                    # [n_vars]

        mixture_means_real = (
            mixture_means_scaled * variable_range.unsqueeze(1) + variable_min.unsqueeze(1)
        )                                                                   # [n_vars, n_components]
        mixture_stds_real = mixture_stds_scaled * variable_range.unsqueeze(1)

        prediction = _mixture_mode(
            mixture_weights, mixture_means_scaled, mixture_stds_scaled, mixture_means_real
        )

        return (
            prediction,
            mixture_weights,
            mixture_means_real,
            mixture_stds_real,
            dynamics_hessian_matrix,
            output_correlation_matrix,
            attention_weights,
        )

    # ── Autoregressive multi-step prediction ─────────────────────────────────

    def predict_n_steps(
        self,
        input_vector:              torch.Tensor,          # [n_vars] real-world values
        n_steps:                   int,
        x_min:                     torch.Tensor,          # [n_vars] from training
        x_range:                   torch.Tensor,          # [n_vars] from training
        dynamics_hessian_matrix:   torch.Tensor,          # [n_vars, n_vars]
        output_correlation_matrix: torch.Tensor,          # [n_vars, n_vars]
        variable_bounds:           list[list[float | None]] | None = None,
        # [[min|None, max|None]] in variable_names order — same constraints used during training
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

        # Scale input to the same space the network was trained in
        scaled_input = (input_vector - x_min) / x_range.clamp(min=1e-6)    # [n_vars]

        # Seed sequence: two identical steps — delta = 0 (no change detected yet)
        current_sequence = scaled_input.unsqueeze(0).unsqueeze(-1).expand(2, -1, 1).clone()

        step_predictions: list[dict] = []
        self.eval()
        with torch.no_grad():
            for step in range(n_steps):
                decoded_token, _ = self._forward_backbone(
                    current_sequence, dynamics_hessian_matrix, output_correlation_matrix
                )
                mixture_weights, mixture_means_scaled, mixture_stds_scaled = (
                    self._mixture_parameters(decoded_token)
                )

                mixture_means_real = (
                    mixture_means_scaled * x_range.unsqueeze(1) + x_min.unsqueeze(1)
                )
                mixture_stds_real = mixture_stds_scaled * x_range.unsqueeze(1)

                prediction_real = _mixture_mode(
                    mixture_weights, mixture_means_scaled, mixture_stds_scaled, mixture_means_real
                )

                # Apply simulation constraints — same hard floors/ceilings used at training time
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

                # Scale back and append as the next input step
                next_scaled      = (prediction_real - x_min) / x_range.clamp(min=1e-6)
                next_step        = next_scaled.unsqueeze(0).unsqueeze(-1)
                current_sequence = torch.cat([current_sequence, next_step], dim=0)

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

        Target: all D realization values at step T in scaled space [n_vars, D].
        Loss:   Gaussian mixture NLL against every realization.
        The mixture learns whatever shape the Monte Carlo distribution has —
        bimodal, skewed, heavy-tailed.

        Returns TrainingResult with training_log plus all precomputed analytical
        quantities so callers never recompute them.
        """
        scaled_tensor, x_min_tensor, x_range_tensor = minmax_scale(embedding.tensor)

        x_min_per_var   = x_min_tensor.squeeze(0).mean(dim=-1)    # [n_vars]
        x_range_per_var = x_range_tensor.squeeze(0).mean(dim=-1)  # [n_vars]

        # Compute analytical matrices once — fixed for all epochs
        consensus                 = scaled_tensor.mean(dim=-1)
        delta_tensor              = consensus[1:] - consensus[:-1]
        dynamics_hessian_matrix   = self.compute_dynamics_hessian_matrix(delta_tensor)
        output_correlation_matrix = self.compute_output_correlation_matrix(scaled_tensor)

        # Target: all D realization values at the final step [n_vars, D]
        target_realizations = scaled_tensor[-1]

        optimizer    = torch.optim.Adam(self.parameters(), lr=lr)
        training_log: list[dict] = []

        self.train()
        for epoch in range(epochs):
            decoded_token, _ = self._forward_backbone(
                scaled_tensor, dynamics_hessian_matrix, output_correlation_matrix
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
            x_min                     = x_min_per_var,
            x_range                   = x_range_per_var,
            dynamics_hessian_matrix   = dynamics_hessian_matrix,
            output_correlation_matrix = output_correlation_matrix,
        )


# ── Module-level helpers ───────────────────────────────────────────────────────

def minmax_scale(
    tensor: torch.Tensor,                          # [T+1, n_vars, D]
) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    """
    Per-variable min-max scaling over the time axis.
    x̂ = (x - min) / (max - min)
    Preserves the real empirical distribution — does not force Gaussian shape.
    Returns (scaled_tensor, x_min [1, n_vars, D], x_range [1, n_vars, D]).
    Range is clamped to avoid division by zero for constant variables.
    """
    tensor  = torch.nan_to_num(tensor).clamp(-1e30, 1e30)  # remove inf/nan, then clamp so x_max - x_min never overflows float32
    x_min   = tensor.min(dim=0, keepdim=True).values
    x_max   = tensor.max(dim=0, keepdim=True).values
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
