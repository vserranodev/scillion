# ScillionNet — Architecture Reference

ScillionNet is a self-supervised neural network that learns the dynamics of a system dynamics simulation and predicts future states autoregressively. It trains on a single simulation run — no external labels, no ground truth. Its only signal is the structure of the simulation's own trajectory.

---

## What goes in, what comes out

**Input at training time:** an `Embedding` — a float32 tensor of shape `[T+1, n_vars, R]`.
- `T+1` = simulation steps (including initial state)
- `n_vars` = total variables: stocks + flows + parameters
- `R` = Monte Carlo realizations (1 for scalar simulations; N for vectorized)

**Output:** for each variable, a Gaussian mixture distribution over its next value — `n_components` components, each with a weight π, mean μ, and standard deviation σ. The returned prediction is the **mode** of the mixture in real-world units.

**What is stored after training:**
- network weights (base64 state_dict)
- `x_min`, `x_range` — value summary scaling params, `[n_vars]` each
- `delta_x_min`, `delta_x_range` — delta summary scaling params, `[n_vars]` each
- `dynamics_jacobian_matrix` `[n_vars, n_vars]`
- `output_correlation_matrix` `[n_vars, n_vars]`

These six quantities are the only things needed at inference — no simulation engine required.

---

## Big picture

The architecture is organized around one core idea: **inject as much structure analytically as possible, and use learned parameters only for what structure cannot capture.**

Before a single gradient is computed, four things are derived directly from the simulation data: the most probable value at each timestep (KDE mode), the most probable change at each timestep (KDE mode of per-R deltas, independent), the Jacobian of the dynamics (who drives whom), and the Pearson correlation of values (how variables co-position). All four are analytical. The transformer and mixture head — the only learned components — are then asked to model temporal dependencies and output uncertainty on top of that foundation.

---

## Phase 0 — KDE mode extraction

**Input:** `[T+1, n_vars, R]`  
**Output:** `[T+1, n_vars]`

For each `(t, v)` cell, there are R values — one per Monte Carlo realization. Rather than taking their mean, the most probable value is found via **Gaussian KDE mean shift**: a weighted average that converges to the mode of the empirical distribution.

Algorithm:
1. Initialize `x_mode` at the median across R: `[T+1, n_vars]`
2. Compute Scott's bandwidth: `h = R^(-1/5) · std(x, dim=R)`, shape `[T+1, n_vars]`
3. For 10 iterations:
   - `diff = (x - x_mode) / h` → `[T+1, n_vars, R]`
   - `w = exp(-0.5 · diff²)` (Gaussian kernel), normalize across R
   - `x_mode = Σ_r w_r · x_r` (weighted mean → mode)

For R=1, returns the single value unchanged with no computation.

**Why not mean?** For nonlinear dynamics, the mean across realizations can land in a low-probability region if the distribution is bimodal or skewed. The mode is the most defensible single summary of a Monte Carlo ensemble.

---

## Phase 1 — Two independent R-summaries

This phase produces two tensors that enter the transformer as separate streams. They are computed independently and scaled independently.

**Summary 1 — Values** (where is the system?)

```
value_mode = _kde_mode_shift(embedding)          [T+1, n_vars]
values     = (value_mode - x_min) / x_range      [T+1, n_vars]  ∈ [0, 1] per variable
```

Min-max per variable over the time axis. `x_min` and `x_range` are saved for denormalization.

**Summary 2 — Deltas** (how fast is it changing?)

```
delta_per_r = embedding[1:] - embedding[:-1]     [T, n_vars, R]
delta_mode  = _kde_mode_shift(delta_per_r)        [T, n_vars]
deltas      = (delta_mode - dx_min) / dx_range    [T, n_vars]
```

Deltas are computed **per realization first**, then the KDE mode is extracted. This is not the same as `Δ(mode(x))`. For nonlinear systems, `mode(Δx) ≠ Δ(mode(x))` — the change distribution is structurally different from the distribution of changes in the consensus trajectory. `dx_min` and `dx_range` are saved for consistent rescaling at inference.

---

## Phase 2 — Dynamics Jacobian matrix (analytical)

**Input:** `deltas [T, n_vars]`, `values[:-1] [T, n_vars]`  
**Output:** `J [n_vars, n_vars]`

`J[i,j] = ∂(Δxᵢ)/∂xⱼ` — the partial derivative of variable i's change with respect to variable j's current value. Estimated via least squares over the T training steps:

```
X @ Jᵀ ≈ Δ        where X = values[:-1], Δ = deltas, both [T, n_vars]
Jᵀ = lstsq(X, Δ)  →  J = Jᵀ.T
```

J is **asymmetric**. If j drives i but i does not drive j, `J[i,j] ≠ J[j,i]`. This preserves the causal direction of the simulation's equations. The local stream uses `deltas @ J` — projecting each step's changes through the causal coupling map before any attention is applied.

This is not the Hessian (which is `JᵀJ`, symmetric, loses direction). It is not a correlation matrix (normalized, loses magnitude). It is the raw first-order linear approximation of the system's coupling.

---

## Phase 3 — Sinusoidal positional encoding (analytical)

Standard sinusoidal encoding added to both streams before the transformer:

```
PE[t, 2i]   = sin(t / 10000^(2i/n_vars))
PE[t, 2i+1] = cos(t / 10000^(2i/n_vars))
```

Shape `[T, n_vars]`, shared across local and global streams. Without this, attention has no notion of temporal order — step 3 looks identical to step 30.

---

## Phase 4 — Dual-stream causal transformer (learned)

**The only part with real temporal reasoning.** Two parallel causal transformer streams process the local and global summaries, communicating via cross-attention at each layer.

**Local stream:** `deltas @ J`  `[T, n_vars]`  
Represents: how fast is each variable moving, weighted by causal coupling. The Jacobian projection means "what does this rate of change imply about downstream variables."

**Global stream:** `values[:-1]`  `[T, n_vars]`  
Represents: where is the system in state space right now. Absolute positions, not changes.

**Per layer, applied in order:**

```
local_seq  = _Transformer(local_seq,  causal_mask)   # self-attn + FFN
global_seq = _Transformer(global_seq, causal_mask)   # self-attn + FFN
local_seq  = _CrossAttention(Q=local,  KV=global)    # local asks: where am I?
global_seq = _CrossAttention(Q=global, KV=local)     # global asks: how fast?
```

After all layers:

```
last_token = local_seq[0, T-1, :] + global_seq[0, T-1, :]   [n_vars]
```

The last token is the network's compressed summary of the entire trajectory — used in the next two phases.

### _Transformer block

One layer of self-attention + FFN, both with pre-norm and residual:

```
x → LayerNorm → MultiheadAttention(Q=K=V=x, mask=causal) → x + attended
x → LayerNorm → Linear(n_vars → 4·n_vars) → GELU → Linear(4·n_vars → n_vars) → x + ff_out
```

embed_dim = n_vars exactly. No projection up or down — the dynamics space is preserved as-is. `n_heads` must divide `n_vars`.

### _CrossAttentionBlock

Query from one stream, key/value from the other:

```
q = LayerNorm(x)
k = LayerNorm(context)
attended, _ = MultiheadAttention(Q=q, K=k, V=k, mask=causal)
return x + attended   # residual on query stream only
```

No FFN — position-wise nonlinearity lives in the self-attention block. The causal mask is shared: position t can only attend to context positions ≤ t.

### Causal mask

Upper-triangular boolean matrix `[T, T]`, filled True above the diagonal. Passed as `attn_mask` to PyTorch's `MultiheadAttention` — True positions are masked out (set to -inf before softmax). Applied identically to self-attention and cross-attention in both streams.

---

## Phase 5 — Output correlation matrix with learnable gate (partially analytical)

**Analytical:** Pearson correlation of `values` across timesteps:

```
obs = values - mean(values, dim=t)               [T+1, n_vars]
C   = obs.T @ obs / (T)                          [n_vars, n_vars]  covariance
C   = C / (std_i · std_j)                        [n_vars, n_vars]  Pearson, ∈ [-1, 1]
```

**Learned gate** (one scalar parameter, initialized at 0 → sigmoid = 0.5):

```
gate   = sigmoid(output_correlation_gate)        scalar ∈ (0, 1)
output = gate · (last_token @ C) + (1 - gate) · last_token
```

When gate→0: pass-through, ignore correlation. When gate→1: fully re-decode through co-position structure. The gate learns how much structural co-position to reintroduce. If the dynamics already encode it, the gate learns to stay near 0.

Pearson is the right matrix here — not covariance — because the task is decoding position, not magnitude of co-movement (that's what the Jacobian is for).

---

## Phase 6 — Mixture Density head (learned)

```
LayerNorm(n_vars) → Linear(n_vars → n_vars · n_components · 3)
reshape → [n_vars, n_components, 3]

π[v,k] = softmax(raw[:,:,0], dim=-1)    mixture weights,   [n_vars, n_components]
μ[v,k] = raw[:,:,1]                     means, scaled space
σ[v,k] = exp(raw[:,:,2]).clamp(≥1e-4)  stds,  scaled space
```

One Gaussian mixture per variable, `n_components` components (default 3). With 3 components the head can represent bimodal, skewed, and heavy-tailed distributions — shapes that naturally appear in Monte Carlo ensembles where some realizations diverge.

---

## Phase 7 — Denormalization and mode selection

Mixture means and stds are in scaled value space. Convert to real-world units:

```
μ_real[v,k] = μ_scaled[v,k] · x_range[v] + x_min[v]
σ_real[v,k] = σ_scaled[v,k] · x_range[v]
```

The returned prediction is the **mixture mode**: the component mean `μ_real[v, k*]` where k* has the highest total mixture density when evaluated as a full Gaussian mixture. This is more robust than argmax(π) alone — a component with high weight but very wide sigma can be dominated by a sharper component.

---

## Training

Self-supervised. The target is the full distribution of R realization values at the **final step** `T`, scaled into value summary space: `[n_vars, R]`.

Loss — Gaussian mixture negative log-likelihood across all R and all n_vars:

```
L = -1/R · Σ_r Σ_v  log( Σ_k π[v,k] · N(x[v,r] | μ[v,k], σ[v,k]) )
```

Computed with log-sum-exp for numerical stability. Optimizer: Adam. Default: 50 epochs, lr=1e-3.

The analytical matrices (Jacobian, correlation) are computed once before the training loop and held fixed. Only transformer weights, gate, and mixture head are updated by gradient descent.

---

## Autoregressive inference

At inference, there is no simulation — no R realizations, no KDE. Input is a single real-world state vector `[n_vars]`.

**Seeding:** scale input with `x_min`/`x_range`, duplicate into two identical steps so the initial delta is zero — meaning "no prior change known":

```
value_seq = [first_value, first_value]   [2, n_vars]
```

**Each step:**
1. Reconstruct deltas from the value sequence, consistent with training scaling:
   ```
   raw_diffs = (value_seq[1:] - value_seq[:-1]) · x_range    [T, n_vars]  real units
   delta_seq = (raw_diffs - delta_x_min) / delta_x_range      [T, n_vars]
   ```
2. Run `backbone(value_seq, delta_seq, J, C)` → `decoded_token [n_vars]`
3. Run mixture head → π, μ, σ in scaled space
4. Denormalize → real-world units
5. Extract mode → `prediction_real [n_vars]`
6. Optionally clamp to variable bounds
7. Scale prediction back and append to `value_seq`
8. Repeat

The sequence fed to the transformer **grows by one step** at each iteration, giving it progressively more context. Uncertainty widens naturally over time because each predicted step is conditioned on a predicted input, compounding mixture stds across the autoregressive chain.

---

## Learned vs analytical

| Component | Type | Shape |
|---|---|---|
| Local self-attention Q, K, V, FFN | learned | per layer |
| Global self-attention Q, K, V, FFN | learned | per layer |
| Local→global cross-attention | learned | per layer |
| Global→local cross-attention | learned | per layer |
| Output correlation gate | learned | scalar |
| Mixture density head (LayerNorm + Linear) | learned | — |
| KDE mode via mean shift | analytical | — |
| Value min-max scaling | analytical | `[n_vars]` × 2 |
| Delta min-max scaling | analytical | `[n_vars]` × 2 |
| Dynamics Jacobian J | analytical | `[n_vars, n_vars]` |
| Output Pearson correlation C | analytical | `[n_vars, n_vars]` |
| Sinusoidal positional encoding | analytical | — |
