# ScillionNet — Network Architecture

ScillionNet is a custom neural architecture built specifically to learn the dynamics of system dynamics simulations and predict future system states autoregressively. It is not a general-purpose time-series model. Every design decision is grounded in the structure of the problem: variables that co-evolve, Monte Carlo uncertainty across realizations, and the need to produce a probability distribution over next states rather than a single point estimate.

---

## The problem it solves

A system dynamics simulation produces a trajectory: at each time step, every stock, flow, and parameter has a value. If the simulation is vectorized (Monte Carlo), it produces R such trajectories simultaneously — one per realization. ScillionNet takes that simulation data, trains on it, and learns to predict what the system will look like at the next step given its current state. At inference time, you hand it a starting state and it rolls forward autoregressively, with each predicted step feeding into the next.

---

## Input representation

The raw simulation output is a tensor of shape `[T+1, n_vars, R]` where T is the number of simulation steps, n_vars is the total number of variables (stocks + flows + parameters), and R is the number of Monte Carlo realizations (1 for scalar simulations). This is called the Embedding. It is the only training signal — no labels, no external targets. The model trains entirely on the structure of the simulation's own dynamics.

---

## Architecture: 8 phases

### Phase 0 — Min-max scaling
Every variable is scaled independently to [0, 1] using its observed min and max across the simulation run. This is done per-variable, not globally, so a stock worth millions and a rate worth 0.02 are treated on the same footing. The scaling is empirical — it preserves whatever distribution shape the simulation produced, rather than forcing a Gaussian. The min and max values are saved and used at inference to denormalize predictions back to real-world units.

### Phase 1 — Consensus and finite differences
For Monte Carlo runs, the D realizations are averaged into a single consensus trajectory `[T+1, n_vars]`. Then finite differences are computed: `delta[t] = consensus[t+1] - consensus[t]`, producing a `[T, n_vars]` tensor. The network operates entirely in dynamics space — it learns how variables *change*, not what their absolute values are. This is the right inductive bias for system dynamics: the interesting information is in the rate of change and how variables move together.

### Phase 2 — Dynamics Hessian matrix (analytical, no parameters)
A `[n_vars, n_vars]` covariance matrix is computed from the finite differences: `H[i,j] = cov(Δx_i, Δx_j)`. This is pure covariance — no Pearson normalization — so real magnitudes of co-movement are preserved. It captures which variables move together and by how much. The dynamics sequence is then projected through this matrix: `dynamics = delta @ H`, injecting structural knowledge about the system's coupling directly into the sequence before the transformer ever sees it. This is not learned — it is computed analytically from the simulation data on each forward pass.

### Phase 3 — Sinusoidal positional encoding (analytical, no parameters)
Standard sinusoidal positional encoding is added to the dynamics sequence so the transformer knows where each step sits in the temporal order. Without this, the attention mechanism has no sense of early vs late in the simulation. The encoding uses the same sin/cos formulation as the original Transformer paper, adapted to `n_vars` dimensions.

### Phase 4 — Causal transformer (learned)
One or more transformer blocks process the dynamics sequence causally — each position can only attend to previous positions, never future ones. Each block has two parts: causal multi-head self-attention followed by a position-wise feedforward network with 4x expansion and GELU activation, both with pre-norm and residual connections. The embed dimension equals `n_vars` exactly — there is no projection up or down. The dynamics space is preserved as-is. The transformer learns which past dynamics patterns are predictive of the next step, and implicitly learns the stochastic margin introduced by the simulation's Monte Carlo variance.

The last token of the sequence — after all transformer blocks — represents the network's compressed view of the entire dynamics history, encoded as a `[n_vars]` vector.

### Phase 5 — Output correlation matrix with learnable gate (partially learned)
A Pearson correlation matrix `[n_vars, n_vars]` is computed from the scaled values across all timesteps and realizations. Unlike Phase 2 (which uses covariance for magnitudes), Pearson is used here because the task is decoding: we want a symmetric matrix in `[-1, 1]` that maps relative co-position, not raw magnitudes. The last token is blended between a raw pass-through and the correlation-decoded version using a learned scalar gate: `output = σ(gate) * (token @ C) + (1 - σ(gate)) * token`. The gate initializes to 0.5 and learns how much structural co-position to reintroduce. This gives the network a soft path to ignore the correlation structure entirely if the dynamics already encode it.

### Phase 6 — Mixture Density head (learned)
The decoded token passes through a LayerNorm and a single linear layer that outputs `n_vars × n_components × 3` values. These are reshaped into three tensors per variable: mixture weights (softmax), means, and standard deviations (exp-clamped). The result is a Gaussian mixture model with `n_components` components per variable. This is how the network expresses uncertainty: instead of saying "stock X will be 1,240 at the next step," it says "here is a probability distribution over what stock X could be." With 3 components, it can represent bimodal, skewed, and heavy-tailed distributions — shapes that naturally emerge from Monte Carlo simulations where some realizations diverge.

### Phase 7 — Denormalization and mode selection
The mixture means and standard deviations are converted back to real-world units using the saved min and max from Phase 0. The prediction returned to the user is the mode of the mixture — specifically, the component mean whose location has the highest total mixture density when evaluated as a full Gaussian mixture. This is more robust than the component with the highest weight alone, because it accounts for the full shape of the distribution.

---

## Training objective

The model is trained self-supervised on a single simulation run. The target is the final step's D realization values `[n_vars, R]` in scaled space. The loss is the Gaussian mixture negative log-likelihood across all D realizations and all n_vars variables:

```
L = -1/D · Σ_d Σ_v log( Σ_k π[v,k] · N(x[v,d] | μ[v,k], σ[v,k]) )
```

Log-sum-exp is used for numerical stability. The optimizer is Adam. The model trains for a configurable number of epochs (default 50, max 100) with a learning rate of 1e-3. The analytical matrices (Phase 2, Phase 5) are computed once before training and held fixed — only the transformer weights, gate, and mixture head are updated by gradient descent.

---

## Learned vs analytical

**Learned parameters:**
- Transformer Q, K, V, and feedforward weights (Phase 4)
- Output correlation gate — one scalar (Phase 5)
- Mixture density head — LayerNorm + Linear (Phase 6)

**Analytical (computed from data, no gradient):**
- Min/max scaling statistics (Phase 0)
- Finite differences (Phase 1)
- Dynamics Hessian matrix — covariance of Δ (Phase 2)
- Sinusoidal positional encoding (Phase 3)
- Output correlation matrix — Pearson of values (Phase 5)

The design philosophy is deliberate: inject as much structural knowledge as possible analytically, and reserve the learned parameters for what cannot be derived from the data's statistics alone — the temporal dependencies and the shape of the output distribution.

---

## Autoregressive inference

At inference, the model takes a single starting state `[n_vars]` in real-world units and rolls forward for n steps. Each predicted mode becomes the next step's input. The sequence fed to the transformer grows by one step at each iteration, giving it progressively more context. Uncertainty naturally widens over time because each new step's mixture distribution is conditioned on a predicted input rather than an observed one — compounding errors propagate through the mixture standard deviations.

The inference sequence is seeded with two identical copies of the scaled input so the finite difference at step 0 is zero — meaning "no change has been detected yet." This is the correct prior for a system observed at a single point in time with no prior history.

---

## What the model is and is not

ScillionNet is a probabilistic approximation of one simulation run. It learns the trajectory patterns from that run and generalises to nearby starting points. It is fast — inference is a handful of matrix multiplications and attention over a short sequence — and it captures the distributional structure of Monte Carlo uncertainty through the mixture density output. It is not a physics model, not a causal graph, and not a replacement for the full simulation engine. It is a trained compression of one system's dynamics, useful for rapid what-if exploration from novel starting conditions.
