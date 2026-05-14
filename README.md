# Scillion

System dynamics modeling platform. Build causal models, run simulations, optimize parameters, and explore your system with a conversational AI agent — all from a web interface.

## Brief summary

Scillion combines **automatic differentiation (autograd)** with **system dynamics** concepts. It lets you build computational graphs, compute gradients via backpropagation, and model dynamic systems with stocks, flows and auxiliary variables — exposed through a full-stack web application with an AI chat agent, interactive simulation tools, and a neural-network playground.

### Core modeling concepts

- **`Element`** — Computational-graph node with autograd support (scalar/vector/matrix values via NumPy). Thanks @karpathy for the inspiration. Supports arithmetic operations (`+`, `-`, `*`, `/`, `**`) with automatic gradient computation via backpropagation.
  `Element` is the pure mathematical layer; you generally don't interact with it directly. The intended API is the higher-level business classes — `AuxiliaryVariable`, `Stock`, `Flow`, and `State` — which keep the model declaration readable from a domain perspective.
- **`AuxiliaryVariable`** — Auxiliary variable in system dynamics. Wraps an operation over operands and updates dynamically.
- **`Stock`** — Stock in system dynamics. Represents an accumulated quantity that changes through flows.
- **`Flow`** — Flow in system dynamics. Represents a rate of change with a formula using entity names (e.g., `population * birth_rate`). Operands are automatically resolved from formula names.
- **`State`** — System state, made up of a set of stocks.

## Platform overview

| Layer | Technology |
|---|---|
| Frontend | Next.js 16, React 19, Tailwind CSS 4, Plotly.js, D3 |
| Backend | FastAPI, SQLAlchemy (async), PostgreSQL, Alembic |
| AI agent | LangChain / LangGraph, Anthropic Claude (claude-sonnet-4-6) |
| ML / Playground | PyTorch (ScillionNet, Serrana, EDMD) |
| Auth | FastAPI Users, JWT |
| Type gen | @hey-api/openapi-ts (SDK generated from OpenAPI spec) |

### Key product features

- **Simulate** — run the model forward in time and visualize trajectories for every variable, including multi-dimensional/scenario runs.
- **Operations** — cross-model command centre for scheduling, monitoring, and comparing simulation runs across all models. Runs are queued and executed asynchronously by a background worker; the canvas updates live as each run progresses. Built-in compare view overlays up to 5 model trajectories on a shared chart with colour-coded stat cards, automatically finding variables common to all selected models and handling partial data gracefully while some runs are still pending.
- **Optimize** — gradient-descent over model parameters to maximize or minimize any target stock.
- **Sensitivity analysis** — automatic differentiation computes `∂target/∂param` for every input; displayed as a bar chart of highest-leverage levers.
- **Simulation influence graph** — interactive force-directed causal graph coloured by influence direction and weighted by Pearson correlation. Exportable as standalone HTML.
- **Blueprints** — pre-built model templates (finance, operations, growth, …) that can be loaded with one click and simulated immediately; showcased on the public landing page with live results.
- **External data sources** — wire any stock or parameter to an HTTP endpoint; Scillion fetches the latest value before each run and seeds the model automatically. Bearer token and API-key-in-query-param auth supported; secrets are AES-128 encrypted at rest.
- **Playground (ScillionNet)** — train a neural network (Serrana architecture, optional EDMD mode) on simulation data for instant inference and what-if exploration.
- **AI chat agent** — LangGraph-based agent backed by Claude that reads model structure, runs simulations, creates entities, and renders rich visual blocks (charts, metric cards, tables) inline in the conversation. Chat history and blocks are persisted per model.

## Running locally

### Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

# configure environment (DATABASE_URL, ANTHROPIC_API_KEY, SECRET_KEY, ...)
cp .env.example .env

alembic upgrade head
uvicorn api.api:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install

# regenerate API SDK (backend must be running at :8000)
npm run generate

npm run dev
```

## Project Structure

```text
scillion/
├── backend/
│   ├── api/
│   │   ├── api.py                      # FastAPI app + router registration
│   │   └── routers/
│   │       ├── user.py                 # custom auth endpoints + users routes
│   │       ├── state.py                # model CRUD + external value loading
│   │       ├── stock.py
│   │       ├── auxiliary_variable.py
│   │       ├── flow.py
│   │       ├── simulation.py           # run simulation + optimization
│   │       ├── agent.py                # SSE chat endpoint
│   │       ├── playground.py           # ScillionNet train + infer
│   │       ├── operations.py           # schedule + monitor simulation operations
│   │       ├── blueprints.py / patterns.py / commands.py
│   │       └── testing.py
│   ├── services/
│   │   ├── agent/agent.py              # LangGraph agent graph + all tools
│   │   └── operations/                 # Celery worker + scheduled operation executor
│   ├── backend/
│   │   ├── engine.py                   # autograd + simulation runtime
│   │   ├── embeddings.py               # ScillionNet / Serrana / EDMD
│   │   ├── auth_logic.py               # FastAPI Users config + JWT strategy
│   │   ├── config.py                   # settings/env loading
│   │   ├── database.py                 # SQLAlchemy async session/base
│   │   └── visualizer.py               # simulation influence graph
│   ├── models/
│   │   ├── user.py
│   │   ├── state.py
│   │   ├── stock.py
│   │   ├── auxiliary_variable.py
│   │   ├── flow.py
│   │   ├── simulation.py
│   │   ├── agent.py                    # AgentMemory (chat history + blocks)
│   │   └── crud/                       # async CRUD db layer
│   │       ├── user.py / state.py / stock.py
│   │       ├── auxiliary_variable.py / flow.py / simulation.py
│   │       ├── agent.py
│   │       └── operations_parsing/
│   │           └── operations.py       # safe AST operation parsing/building
│   ├── schemas/
│   │   ├── user.py / state.py / stock.py
│   │   ├── auxiliary_variable.py / flow.py / simulation.py
│   │   └── agent.py                    # ChatMessage + SSE payloads
│   ├── tests/
│   │   └── test.py
│   ├── utils/
│   │   └── utils.py
│   ├── alembic/
│   ├── requirements.txt
│   └── alembic.ini
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   │   ├── page.tsx                # landing / redirect
│   │   │   ├── auth/page.tsx           # single auth screen (login/register toggle)
│   │   │   └── dashboard/
│   │   │       ├── page.tsx            # model list
│   │   │       ├── operations/page.tsx # cross-model operations + compare view
│   │   │       └── [stateId]/
│   │   │           ├── page.tsx        # model detail + AI chat widget
│   │   │           ├── playground/     # ScillionNet UI
│   │   │           ├── stocks/[stockId]/
│   │   │           ├── flows/[flowId]/
│   │   │           └── parameters/[parameterId]/
│   │   └── lib/
│   │       ├── api/                    # hey-api generated SDK and TS types
│   │       ├── components/
│   │       │   ├── ai-chat-widget.tsx  # full chat UI + SSE handling
│   │       │   ├── rich-block-renderer.tsx
│   │       │   ├── simulation-results.tsx
│   │       │   ├── line-chart.tsx / bar-chart.tsx
│   │       │   └── ui.tsx              # shared primitives (InfoButton, etc.)
│   │       └── utils.ts                # token/auth helpers + client runtime config
│   ├── package.json
│   └── openapi-ts.config.ts
├── Makefile
└── README.md
```

## AI Chat Agent

The agent is a LangGraph graph (`backend/backend/agent.py`) backed by Anthropic Claude. It runs over SSE and supports a full tool-calling loop.

### Agent architecture

The graph has two phases:
1. **Fetch phase** (`fetch_context` node) — the agent reads the model state from the database using read-only tools. Controlled by `_FETCH_SYSTEM` prompt rules and `_READ_TOOL_ALLOWED_PARAMS`.
2. **Answer phase** (`answer_from_reads` node) — the agent uses the collected context to answer the user, run simulations, create entities, or render visual blocks.

Routing between phases is handled by `_route_fetch`: if the agent signals `needs_data` but the snapshot is empty, it retries fetch up to 2 times before proceeding.

### Available tools

| Tool | What it does |
|---|---|
| `get_stocks` / `get_auxiliary_variables` / `get_flows` | Read all model entities |
| `get_stock` / `get_auxiliary_variable` / `get_flow` | Read a single entity |
| `create_stock` / `create_auxiliary_variable` / `create_flow` | Create model entities |
| `run_simulation` | Run a simulation and return history + gradients |
| `render` | Emit a rich visual block (`chart`, `metric_cards`, or `table`) inline in the chat |

### Rich blocks

Tool call outputs flow through a `_block_sink` list passed via LangGraph `configurable`. After the agent finishes, `_build_rich_blocks()` assembles typed block payloads from the sink. These are stored in `ChatMessage.blocks` (JSONB) and returned in the SSE `done` event.

Block types:
- `simulation_chart` — line chart of stock trajectories
- `metric_cards` — grid of cards with initial/final values and % change
- `custom_chart` — agent-specified line chart with any series
- `custom_metric_cards` — agent-specified cards with optional delta and unit
- `custom_table` — agent-specified table with headers and rows

### Chat history persistence

Conversation history is stored in `AgentMemory` (one row per model, JSONB). Each message is a `ChatMessage` with `role`, `content`, and optional `blocks`. History is loaded on every request and trimmed to the last N messages to fit the context window.

---

## Playground (ScillionNet)

The playground (`backend/api/routers/playground.py`, `backend/backend/embeddings.py`) trains a neural network on simulation trajectories for a given model.

### Architecture

**Serrana** is the core architecture: a lightweight MLP trained on `(parameters, step) → stock_values` mappings extracted from simulation runs. An optional **EDMD** (Extended Dynamic Mode Decomposition) mode applies a linear dynamical-systems prior before the neural layers, improving sample efficiency on regular dynamics.

### Workflow

1. Run at least one simulation for the model.
2. Open the Playground tab on the model page.
3. Click Train — the backend samples the simulation history, normalizes it, and trains Serrana for N epochs via PyTorch.
4. Once trained, use the inference panel to explore what-if scenarios: adjust parameter values and get instant predictions without re-running the full simulation engine.

---

## Simulation Influence Graph

After every simulation run, Scillion renders a **force-directed causal graph** of the model. The graph is accessible from the *Graph* tab inside the simulation results modal.

### What is shown

Every stock, flow, and computed parameter is a node. An edge A → B means A appears in B's formula — either B is a flow whose equation references A, or B is a derived parameter whose operation includes A. Edges are coloured by measured influence direction (blue = positive, red = negative, grey = neutral) and weighted by Pearson correlation between the two variables' time-series.

The graph covers two categories of causal relationships:
- **Flow-formula edges**: inputs referenced in a flow's equation → stocks that flow affects
- **Derived-parameter edges**: inputs referenced in a computed parameter's formula → that parameter

### Interactive features

| Feature | How |
|---|---|
| Zoom | Ctrl + scroll wheel (centred on cursor), or +/− buttons |
| Pan | Click-drag on background |
| Reset view | ⊙ button |
| Pin label | Click any node; shows name, type, initial/final value, change |
| Drag label | Click-drag label body |
| Resize label | Drag any edge or corner of the label (8 directions) |
| Type filter | Stocks / Flows / Parameters toggle pills |
| Info panel | ℹ button → toggleable legend overlay |
| PDF/PNG export | Camera button in toolbar |
| HTML export | Downloads a standalone interactive HTML file — zoom, pan, node labels, drag/resize, info panel all preserved; Scillion-branded |

### HTML export

The exported HTML is self-contained. It embeds the current SVG (including zoom transform and any open labels), the full node/edge data as JSON, and ~150 lines of vanilla JS that restore all interactivity. No server required — the file works offline. Ctrl+scroll zooms; regular scroll passes through to the browser.

---

## Named Formulas (Entity-Based Operations)

Scillion uses **entity names** in formulas instead of positional placeholders.

**Old format (deprecated)**: `x0 * x1 - x2`
**New format**: `population * birth_rate - deaths`

### Why named formulas?

- **Readable**: Formulas are self-documenting. Anyone can understand `revenue = customers * price` without looking up operand positions.
- **Maintainable**: Renaming entities automatically updates formula meaning.
- **Type-safe**: Formula names must match actual entity names in the model.

### How operands work

When you create a flow or auxiliary variable with a formula like `customers * churn_rate`, the system:

1. **Parses the formula** and extracts entity names: `["customers", "churn_rate"]`
2. **Resolves names to entities**: Looks up the corresponding stock or auxiliary variable IDs in the database
3. **Stores operands** with their positions for efficient evaluation during simulation

Example:
```
Flow: "churn"
Formula: "customers * churn_rate"
Entities: Stock("customers"), AuxiliaryVariable("churn_rate")
→ Creates 2 operands: position 0 → customers ID, position 1 → churn_rate ID
```

During simulation, the engine automatically matches operand names to values and evaluates the formula.

---

## Technical Implementation

### 1) Overview

Scillion simulates a dynamic system (for example, customers and cash over time) and then reports which inputs have the strongest effect on the final outcome.

Example:

- If marketing spend increases, how much does final cash change?
- If churn increases, how much does final cash drop?

You do not calculate derivatives manually. The engine computes sensitivities automatically.

---

### 2) What each class represents

#### `Element` (the mathematical core)

Think of `Element` as a value plus memory of "how this value was produced."
It stores:

- a numeric value (`value`)
- references to parent nodes (`operands`) and the operation name (`operation`)
- a gradient (`gradient`) *(the derivative, the influence of an input to an output)*.

Every operation (`+`, `-`, `*`, `/`, `**`...) creates a new `Element` and stores a local backward rule.
This is what allows gradients *(the derivative, the influence of an input to an output)* to be propagated later with `backprop()`.

Concrete mini-example:

- `price = Element(50)`
- `customers = Element(100)`
- `revenue = customers * price`

Now `revenue` is not only a number. It also keeps the graph links to `customers` and `price`.
After `revenue.backprop()`, both `customers.gradient` and `price.gradient` are available.

Important implementation details:

- `value` is stored as a NumPy array (`np.asarray`), so it can represent a scalar, vector, or matrix. Initially it was stored as a scalar value, but in order to compute faster vectorized forms, we should add this layer of vectorization.
- `gradient` is initialized with `np.zeros_like(value)` (same shape as `value`).
- `backprop()` seeds the output with `np.ones_like(value)` and runs through the graph in reverse order. --> It goes from the output backwards and flows through the inputs.
- `shape_gradient(...)` fixes gradient shape after broadcasting.
- `display_value(...)` is a helper function in `backend/backend/engine.py` (outside the class) for API/serialization-safe output formatting.
- `Element` also supports `abs(x)` via `__abs__` and `x.log()` with a small numerical floor to avoid unstable `log(0)` paths.
- Comparison dunder operators (`>`, `<`, `>=`, `<=`, `==`, `!=`) currently return differentiable-compatible `Element` outputs containing 0/1 values for business-rule gating.

#### `AuxiliaryVariable` (auxiliary variable)

`AuxiliaryVariable` supports two runtime modes in the business model:

- **leaf variable**: fixed value, no operation (`operation=None`)
- **formula variable**: computed from ordered operands + operation

Examples:

- `acquisition = marketing_spend * conversion_rate`
- `gross_margin = price - variable_cost`

It does not accumulate by itself. It evaluates current output as an `Element`,
so its gradient *(the derivative, the influence of an input to an output)* can be traced automatically.

#### `Flow` (rate of change)

`Flow` extends `AuxiliaryVariable` and represents a rate that affects a stock (`Stock`).

Example:

- customer acquisition flow (inflow)
- customer churn flow (outflow)

A flow answers: "how much should this stock change per time step?"

Flow formulas use **entity names** (stocks and auxiliary variables) directly. Operands are automatically resolved from the formula text.

Concrete example:

- `acquisition = +marketing * conversion_rate`
- `churn = -customers * churn_rate`

Both formulas reference actual entity names (`customers`, `conversion_rate`, etc.), and the system automatically wires them as operands. Sign defines whether they add to or subtract from the target stock.

#### `Stock` (stock / accumulated quantity)

In system dynamics, `Stock` is an accumulated quantity that changes through flows.

Examples:

- `Customers`
- `Cash`

Its `integrate(dt)` method updates the stock using:

- new value = current value + sum(flow * dt)

Concrete example:

- If `Customers = 100`, `acquisition = +8`, `churn = -3`, and `dt = 1`
- next `Customers = 100 + (8 - 3) * 1 = 105`

Stocks are where you usually read final KPIs and start backprop through `stock.value.backprop()`.

#### `State` (simulation orchestrator)

`State` groups:

- all stocks
- all active auxiliary variables/flows

In each `step(dt)`:

1. update variables and flows
2. integrate stocks with those updated flows

This is the execution engine for each simulation tick.

How gradients are used in practice:

1. Run simulation for N steps with `state.step()`.
2. Pick a target stock (for example `cash`).
3. Call `cash.value.backprop()`.
4. Read gradients *(the derivative, the influence of an input to an output)* on inputs such as
   `marketing_spend.gradient`, `price.gradient`, `churn_rate.gradient`.

---

### 3) End-to-end execution flow

This is the full runtime lifecycle, from model declaration to final sensitivity outputs.
The goal here is to explain it in plain words first, then connect each step to the exact function that runs in code.

#### Phase A: Model definition

1. Define base inputs as `AuxiliaryVariable` values (for example marketing spend, churn rate, price, fixed costs).

   - This means creating `AuxiliaryVariable(name, operands, operation=None)` for fixed inputs.
   - If `operation=None`, the variable behaves like an input parameter container.

   * *Concept:* AuxiliaryVariables are inputs, like Marketing Spend, Churn Rate, or Price.
   * *In code:* You create them as `AuxiliaryVariable(name, value)`. If they just hold a number, they act as simple inputs that you can manually tweak (or let the engine tweak later).
2. Defining system stocks with `Stock` (for example `customers`, `cash`) and their initial values.

   - In code, `Stock.__init__` stores both `initial_value` and `value`.
   - *Concept:* Stocks are things that accumulate over time. Think of your Bank Account (`Cash`) or your User Base (`Customers`).
   - *In code:* The declaration is made with a starting value (e.g., `Stock("Cash", 20000, flows=[])`)
3. Defining business dynamics as `Flow` objects.

   - A `Flow` is just an `AuxiliaryVariable` with "rate of change" meaning.
   - Each flow has a **formula using entity names** (for example `marketing_spend * conversion_rate`).

   * *Concept:* Flows are the equations that move a stocks value.
   * *In code:* A `Flow` formula uses the actual names of stocks and auxiliary variables. For example, `acquisition = marketing_spend * conversion_rate`. The system automatically resolves these names to entity IDs and creates operands. Positive flows fill the "stock bucket"; negative flows drain it.
4. Attach each flow to the stock it updates.

   - Positive formulas increase the stock.
   - Negative formulas decrease the stock.
5. Build a `State` with:

   - all stocks (`Stocks`)
   - all active update units (`AuxiliaryVariables` and `Flows`)

#### Phase B: One simulation step (`state.step()`)

Every call to `step(dt)` executes two ordered stages:

1. **Update stage**: each variable/flow runs `update()`

   - Function used: `AuxiliaryVariable.update(...)`
   - What it does, step by step:
     1. Reads each operand.
        - If operand is already an `Element`, it uses it directly.
        - If operand is another object with `.value`, it uses that `.value`.
     2. Calls the variable formula (`self.operation(*values)`).
     3. Stores result as an `Element`.
   - Practical meaning:
     * The engine looks at every `AuxiliaryVariable` and `Flow` and calculates their current value based on the latest data.
     * *Example:* It calculates exactly how many users you will acquire *this specific month* based on the current marketing spend.
2. **Integration stage**: each stock runs `integrate(dt)`

   - Function used: `Stock.integrate(dt)`
   - What it does:

     1. Computes net flow: `sum(flow.value * dt for flow in self.flows)`
     2. Updates stock value: `self.value = self.value + net_flow`
   - Practical meaning:

     - the stock accumulates inflows/outflows for this time step.

     * The engine looks at the `Stocks` and applies their corresponding flows.
     * *The math:* **$new\_value = current\_value + \sum(flows \times dt)$**
     * *Example:* The `Cash` stock adds the new Revenue and subtracts the new Cost

Important technical points:

- Because from a granular layer values are `Element` objects, every arithmetic operation records graph dependencies.
- Over multiple steps, this builds a larger computation graph connecting final KPI values to earlier inputs.
- This graph is exactly what later enables gradients *(the derivative, the influence of an input to an output)*.

#### Phase C: Multi-step simulation loop

The state runs:

- `for _ in range(months): state.step()`

After this loop, each stock contains the final simulated state for the configured horizon.

**History tracking**: The simulation records a complete history of all entities (stocks, flows, auxiliary variables) at each timestep, including:
- Stock values over time
- Flow values (rates of change) over time
- Auxiliary variable values over time

This history enables trajectory visualization and analysis of how the system evolved.

#### Phase D: Choosing a target to optimize and running backpropagation to optimize that target

1. Select the output you care about (typically a stock value), for example:
   - `target = cash.value`
2. Run:
   - `target.backprop()`

What backprop does internally:

1. **Graph collection**
   - Function path: `Element.backprop()` -> `computational_graph(...)` (DFS traversal).
   - It builds the dependency map from the chosen target back to all inputs that contributed to that target.
   - Simple graph example:
     - `acquisition = marketing_spend * conversion_rate`
     - `revenue = customers * price`
     - `cash_next = cash_prev + revenue`
     - If target is `cash_next`, the graph includes `cash_next -> revenue -> (customers, price)` and the branch that produced `customers`, including `acquisition -> (marketing_spend, conversion_rate)`.
   - Why this step is needed:
     - Without this graph, the engine would not know which inputs actually influenced the target.
2. **Gradient reset**
   - Every node gradient becomes zero (`np.zeros_like(node.value)`).
   - Why reset is needed:
     - Gradients are accumulated with `+=`.
     - If you do not reset, old values from previous runs leak into the current run and results become incorrect.
     - Reset guarantees each backprop pass starts from a clean state.
3. **Target seed**
   - Target gradient is set to one (`np.ones_like(target.value)`).
   - Common-sense interpretation: "start influence propagation from the output itself".
   - Why seed is needed:
     - Backprop needs an initial "unit signal" at the output to start chain-rule propagation.
     - Setting target gradient to 1 means: "measure how every input changes this exact output."
4. **Reverse execution**
   - The graph is travelled in reverse order, from the outputs back through the inputs (`for node in reversed(graph)`).
   - Each node runs its local `backpropagation` function, which applies the derivative rule for its operation (`+`, `*`, `/`, `**`, etc.).
   - Why reverse order:
     - A node can only send gradient to its parents after it has received gradient from its children.
     - Reverse topological order guarantees the correct dependency order.
5. **Accumulation**
   - Upstream parameters receive gradients *(the derivative, the influence of an input to an output)*.
   - If broadcasting happened in forward pass, `Element.shape_gradient(...)` reshapes and sums correctly.
   - What "accumulation" means:
     - If one input affects the target through multiple paths, all path contributions are added.
     - Example: if `marketing_spend` influences both acquisition and marketing_costs, final `marketing_spend.gradient` is the sum of both effects.

Other interpretation:

- forward pass computes values
- backward pass distributes responsibility for the final result to every input

#### Phase E: Read and interpret derivatives/gradients/influences of each input to the output

After backprop, read gradients on controllable inputs.
These gradients *(the derivative, the influence of an input to an output)* quantify local sensitivity for the chosen target.
Examples:

- `dCash/dMarketing`
- `dCash/dPrice`
- `dCash/dChurn`

How to use them in practice:

- Sign tells direction (positive usually helps target, negative usually harms target).
- Magnitude tells local strength under current model assumptions.
- They are decision-support signals, not absolute truth forecasts.

---

### 4) Vectorization and multi-dimensional simulations

Scillion supports **vectorized simulations**, where a single model runs N parallel dimensions simultaneously. Each dimension evolves independently using the same equations, enabling scenarios like multi-agent modeling, regional variants, or parallel forecasting.

#### How vectorization works

**Dimensionality parameter**: When creating a `State`, specify its `dimensionality` (integer ≥ 1). This parameter controls how many parallel dimensions run in the same simulation.

- `dimensionality = 1`: standard scalar simulation (default)
- `dimensionality = 5`: run 5 parallel dimensions at once

**Value broadcasting**: At initialization, all stocks, auxiliary variables, and parameters are expanded across dimensions:

```python
# Example: Stock with initial_value=100, dimensionality=3
initial = np.ones(3) * 100  # [100, 100, 100]
```

Each dimension evolves independently. If a stock has different flow contributions across dimensions, they diverge naturally.

**Shape representation**:
- Scalar values become 1D arrays: `100` → `[100, 100, 100]`
- All operations (arithmetic, comparisons) are NumPy-vectorized
- History at each timestep records all dimensions: each history value is an array `[dim_0_val, dim_1_val, ..., dim_N_val]`

#### Use cases

1. **Multi-agent modeling**: Run 5 regional offices with identical dynamics in one execution
2. **Scenario analysis**: Run best-case, base-case, worst-case in parallel
3. **Cohort simulations**: Model multiple customer cohorts evolving together
4. **Market variants**: Test the same business model across different market conditions

#### Viewing vectorized results

After a vectorized simulation completes:

1. **Carousel navigation**: The results modal shows a carousel with ← → buttons to navigate through dimensions
2. **Per-dimension view**: Each dimension displays:
   - Full trajectory chart showing all stocks over time
   - Summary stats (initial value, final value, change, % change)
   - Mini trajectory graphs for each variable
3. **Dimension indicator**: Shows current dimension and total (e.g., "Dimension 3 / 5")

All charts and statistics automatically extract data for the selected dimension, making per-dimension analysis straightforward.

#### Implementation details

- **Backend**: `State.__init__` accepts `length` parameter. All stocks/aux vars/flows are vectorized at init time.
- **API**: Simulation results include full history as arrays. The `SimulationResponse` schema supports both scalar and vector values.
- **Frontend**: `toSeries()` function detects vectorized history (array values) and extracts per-component data for carousel display.

---

### 5) What "gradient" means

A gradient is the **derivative, how much is something influenced by something. How an input contributes to an output.**

If `the derivative of the Cash with respect to the Marketing (dCash/dMarketing) = 0.64`, it means:

- around the current operating point, increasing marketing by 1 unit changes final cash by about 0.64 units.

It is not a perfect global forecast.
It is a local "influence score" inside your current model assumptions.

---

### 6) Scalars, arrays, and why `shape_gradient(...)` matters

Scillion supports:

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

### 7) Practical business example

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

---

### 8) Behavior of `State.optimize(...)`

`optimize(...)` is a simple gradient-based loop that updates selected parameters to improve a target stock.

Current signature in `backend/backend/engine.py`:

- `optimize(self, steps, target_stock, parameters, mode, learning_rate=0.01, epochs=20)`

What each argument means:

- `steps`: how many simulation steps are run inside each epoch
- `target_stock`: target stock object used as optimization goal
- `parameters`: list of parameter objects exposing `.value` and `.gradient` (for example auxiliary variables wrapping marketing/price)
- `mode`: optimization direction (`"maximize"` or any other string)
- `learning_rate`: update size
- `epochs`: number of optimization iterations

What happens internally, exactly:

1. It computes `direction`:
   - `+1.0` if `mode == "maximize"`
   - `-1.0` otherwise
2. For each epoch:
   - it resets every stock with `stock.reset()`
   - it runs the simulation horizon with `self.simulate(steps=steps)`
   - it runs `target_stock.value.backprop()`
   - it updates each parameter:
     - `parameter.value += direction * learning_rate * parameter.gradient`
   - it prints the current target value

Important implementation note:

- In `engine.py`, any `mode` different from `"maximize"` behaves as minimize (ternary branch).
- In the API layer, `OptimizationExecutionRequest.mode` is restricted to `"maximize" | "minimize"` by schema validation.
- The current implementation assumes `target_stock` exposes:
  - `name`
  - nested value access compatible with `target_stock.value.value` for reporting.

**FUTURE IMPLEMENTATIONS**:

- Hard comparison gates (`>`, `<`, etc.) are useful for business heuristics, but can create flat-gradient regions.
- If optimization quality around threshold rules becomes a bottleneck, introduce optional smooth gates (for example sigmoid-based approximations) only in those critical equations.

---

# CLEAN ARCHITECTURE PATTERNS, GOOD PRACTICES AND CONVENTIONS

## MODELS, CRUD, SCHEMAS, ROUTERS

This section defines the non-negotiable project conventions.
If everyone follows these rules, the code stays predictable, testable, and safe.

## Models (SQLAlchemy ORM)

The model layer defines database truth and relationships.

### 1.1 Naming and relationship rules

- **Table names**: plural lowercase (`states`, `stocks`, `flows`, `auxiliary_variables`, `simulations`, `optimizations`).
- **Relationship names**: semantic and explicit (`state.stocks`, `stock.flows`, etc.).
- **Use `back_populates`** on both sides. Avoid implicit magic.

### 1.2 Association models vs simple join tables

- Use a simple join table only when the relationship has no own data.
- Use an association model when the relationship has fields (for example `position` in operands).

In Scillion, `FlowOperand` and `AuxiliaryVariableOperand` are association models because order matters.

---

## CRUD (data access only)

CRUD prepares DB changes.
CRUD does **not** finalize transactions.

### 2.1 CRUD write standard

- **Create**:
  1. `db.add(obj)`
  2. `await db.flush()`
  3. `await db.refresh(obj)`
  4. return object
- **Update**:
  1. mutate attached object (`setattr`)
  2. `await db.flush()`
  3. `await db.refresh(obj)`
  4. return object
- **Delete**:
  1. `await db.delete(obj)`
  2. return status/object as needed

### 2.2 Golden rule

- **No `commit()` in CRUD**.
- CRUD only stages SQL changes in the active session.

Why:

- allows multi-step atomic flows (`create optimization` + `create parameters` + `store result`) as one unit,
- avoids partial data if a later step fails.

---

## Schemas (Pydantic contracts)

Schemas are API contracts. They validate input and define output format.

### 3.1 Schema families

- **CRUD schemas**: `Create`, `Read`, `Update` per entity.
- **Execution schemas**: for business commands (simulation/optimization runs), separated from pure CRUD.

### 3.2 Why this split matters

- CRUD schemas map to persistence models.
- Execution schemas map to runtime use-cases and may include non-table fields (for example target IDs, parameter lists).

---

## Routers (HTTP orchestration + commits in the db)

Routers coordinate the full request lifecycle.

### 4.1 Router responsibilities

- receive/validate HTTP payload,
- call one or multiple CRUD functions,
- run business orchestration (for example engine execution),
- call `await db_session.commit()` exactly at the correct final point.

### 4.2 Source of truth for IDs in nested routes

- URL path is authoritative.
- If both path and body can contain an ID, router enforces path ID via `model_copy(update=...)`.

### 4.3 Transaction finalization

- `commit()` is done in routers/services, never in CRUD.
- On exception, session rollback is handled by DB dependency (`get_db`).

---

## Hey API generated frontend functions and types

The frontend must not manually re-declare backend functions.

### 5.1 Single source of truth

- FastAPI OpenAPI schema (`/openapi.json`) is the contract source.
- TypeScript types/client are generated from that schema.

### 5.2 Current toolchain

- Generator: `@hey-api/openapi-ts`
- Config file: `frontend/openapi-ts.config.ts`
- Output path: `frontend/src/lib/api`
- npm script: `generate_hey_api`

### 5.3 Operational flow

1. Start backend and ensure `http://127.0.0.1:8000/openapi.json` is reachable.
2. Run generation script in frontend.
3. Use generated functions/types in UI code.
4. Do not manually duplicate backend DTOs in frontend.
5. If generated names are unclear, normalize `operation_id` parameter in backend routers and regenerate.

### 5.4 Why this is mandatory

- avoids backend/frontend drift,
- prevents silent shape mismatches,
- keeps endpoint signatures synchronized automatically.

---

## Authentication and API Strategy

### What was customized

Scillion exposes custom authentication routes:

- `POST /api/v1/auth/login`
- `POST /api/v1/auth/logout`
- `POST /api/v1/auth/register`

These are intentionally explicit and stable for frontend consumption.

### What is still delegated to FastAPI Users

Even with custom routes, we still delegate security internals to `FastAPI Users`:

- credential verification with `user_manager.authenticate(...)`
- user creation with `user_manager.create(...)`
- password hashing and user lifecycle rules
- JWT generation strategy (`get_jwt_strategy()`)
- route protection via `current_active_user`
- user management router under `/api/v1/users/*`

### Why operation IDs matter for the generated frontend functions and types

`@hey-api/openapi-ts` generates function names from OpenAPI `operationId`.
If `operationId` is not normalized, names become hard to use.

We normalize operation IDs in `backend/api/routers/user.py` using `rename_user_routes(...)`.
This is why frontend now gets readable functions like:

- `login`, `logout`, `registerUser`
- `getCurrentUser`, `updateCurrentUser`
- `getUserById`, `updateUserById`, `deleteUserById`

Instead of generated names tied to raw URL patterns.

### Frontend auth runtime behavior

`frontend/src/lib/utils.ts` is the single frontend auth utility module currently used by pages:

- stores/removes token in `localStorage`
- calls custom auth endpoints
- injects bearer token in generated API client config

This keeps auth behavior centralized and avoids duplicated logic in pages.

Current UI behavior:

- Authentication is unified in **one page**: `/auth`
- That page has a **toggle** for:
  - login mode
  - register mode
- `/login` and `/register` should redirect to `/auth` for compatibility and smooth migration.

Why this is useful:

- avoids duplicated auth forms and duplicated state handling
- keeps UX consistent (same layout, validation flow, and error handling)
- keeps routes aligned around a single auth entrypoint (`/auth`)

## How the requests work

1. Client sends HTTP request.
2. Router validates path/body and prepares command/schema.
3. Router calls CRUD(s) to stage DB changes. The operations are created but not executed. They are executed to the db in the routers (`add/flush/refresh` pattern).
4. Router executes business logic if needed (simulation/optimization).
5. Router commits all the database operations once at the end.
6. Response is serialized using `response_model`.
7. Simulation/optimization outputs can be scalar or vectorized depending on model shape:
   - `float` (scalar)
   - `list[float]` (vector)
   - `list[list[float]]` (matrix)
     This applies to fields such as `target_value`, `final_stocks`, `gradients`, and `optimized_parameters`.
