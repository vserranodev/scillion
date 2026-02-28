# DotVector

Differentiable programming and system dynamics modeling engine.

## Brief summary

DotVector is a framework that combines **automatic differentiation (autograd)** with **system dynamics** concepts. It allows building computational graphs, computing gradients via backpropagation, and modeling dynamic systems with stocks, flows and auxiliary variables.

### Core components

- **`Element`** — Scalar node in the computational graph with autograd support. thanks to @karpathy.        Supports arithmetic operations (`+`, `-`, `*`, `/`, `**`) and non-linear activation functions (like `tanh`), with automatic gradient computation via backpropagation.
- **`Variable`** — Auxiliary variable in system dynamics. Wraps an operation over operands and updates dynamically.
- **`Dimension`** — Stock in system dynamics. Represents an accumulated quantity that changes through flows.
- **`Flow`** — Flow in system dynamics. Composed of auxiliary variables that interact with each other.
- **`State`** — System state, made up of a set of dimensions.

## Project Structure

```
dotvector/
├── backend/
│   ├── src/
│   │   ├── config.py       # Configuration via Pydantic Settings
│   │   ├── database.py     # Async PostgreSQL connection with SQLAlchemy
│   │   ├── main.py         # FastAPI entry point
│   │   └── state.py        # Autograd engine & system dynamics
│   └── utils/
│       └── utils.py        # Utilities
├── Makefile                # Install, test, format & lint commands
├── requirements.txt        # Project dependencies
└── README.md
```

## Technical Implementation

### 1) One-sentence overview

DotVector simulates a dynamic system (for example, customers and cash over time) and then reports which inputs have the strongest effect on the final outcome.

Example:

- If marketing spend increases, how much does final cash change?
- If churn increases, how much does final cash drop?

You do not calculate derivatives manually. The engine computes sensitivities automatically.

---

### 2) What each class represents

#### `Element` (the mathematical core)

Think of `Element` as a smart value container that stores:

- a numeric value (`value`)
- where that value came from (`operands` and `operation`)
- how much it influences the final target (`gradient`)

Every operation (`+`, `-`, `*`, `/`, `**`...) creates a new `Element` and stores a local backward rule.
This is what enables automatic derivative computation later.

Important implementation details:

- `value` is stored as a NumPy array (`np.asarray`), so it can represent a scalar, vector, or matrix. Initially it was stored as a scalar value, but in order to compute faster vectorized forms, we should add this layer of vectorization.
- `gradient` is initialized with `np.zeros_like(value)`, which creates a scalar, vector or matriz of all zeros. (All zeros of shape like value)
- `backprop()` seeds the output gradient with `np.ones_like(value)` and speeds through the graph in reverse topological order.
- `shape_gradient(...)` fixes gradient shapes after NumPy broadcasting.
- `display_scalar(...)` converts arrays to a printable scalar (single value if scalar, mean if not).

#### `Variable` (auxiliary variable)

`Variable` is a named formula.
It receives operands and an operation (callable), then recomputes its current value through `update()`.

Example:

- `acquisition = marketing_spend * conversion_rate`

It does not accumulate state by itself; it computes the current formula output.

#### `Flow` (rate of change)

`Flow` extends `Variable` and represents a rate that affects a stock (`Dimension`).

Example:

- customer acquisition flow (inflow)
- customer churn flow (outflow)

A flow answers: "how much should this stock change per time step?"

#### `Dimension` (stock / accumulated quantity)

In system dynamics, `Dimension` is a **stock** (accumulated quantity).

Examples:

- `Customers`
- `Cash`

Its `integrate(dt)` method updates the stock using:

- new value = current value + sum(flow * dt)

#### `State` (simulation orchestrator)

`State` groups:

- all `dimensions`
- all active `variables`/`flows`

In each `step(dt)`:

1. update variables and flows
2. integrate dimensions with those updated flows

This is the execution engine for each simulation tick.

---

### 3) End-to-end execution flow

1. Define input parameters (marketing, churn, price, costs).
2. Define stocks (`Dimension`), e.g. `customers`, `cash`.
3. Define flows (`Flow`) with formulas.
4. Attach flows to each stock.
5. Build the `State` object.
6. Run simulation steps: `for t in range(months): state.step()`.
7. Select a final target, e.g. `final_cash`.
8. Run `final_cash.backprop()` to compute sensitivities.
9. Read gradients, e.g. `dCash/dMarketing`, `dCash/dPrice`, `dCash/dChurn`.

---

### 4) What "gradient" means

A gradient is a **local sensitivity, how much is something influenced by something. How an input contributes to an output.**

If `the derivative of the Cash with respect to the Marketing (dCash/dMarketing) = 0.64`, it means:

- around the current operating point, increasing marketing by 1 unit changes final cash by about 0.64 units.

It is not a perfect global forecast.
It is a local "influence score" inside your current model assumptions.

---

### 5) Scalars, arrays, and why `shape_gradient(...)` matters

DotVector supports:

- **scalar mode**: one value per variable
- **segmented mode**: vectors/matrices (for region, cohort, channel, scenario, etc.)

NumPy broadcasting allows operations like:

- `x = [1, 2, 3]`
- `b = 10`
- `y = x + b` -> `[11, 12, 13]`

In forward pass, `b` is expanded automatically.
In backward pass, gradients must return to the original operand shape.

Without `shape_gradient(...)`:

- you may try to add a vector gradient to a scalar gradient
- this causes shape mismatch or incorrect accumulation

With `shape_gradient(...)`:

- broadcasted axes are summed back
- each operand receives gradient with its original shape

Plain interpretation:

- if one scalar participates in 3 broadcasted outputs, its final gradient is the sum of those 3 contributions.

---

### 6) Practical business example

Suppose:

- marketing increases acquisition
- churn decreases customers
- customers and price drive revenue
- cash is affected by revenue and costs over multiple months

After simulation, `backprop()` on final cash gives:

- final KPI value
- contribution sensitivities from each controllable input

This supports decisions like:

- "Is increasing marketing worth it?"
- "Which hurts more right now: higher churn or lower price?"
