# Scillion — Full System Checkpoint
**Date:** 14 April 2026

---

## 1. ENGINE — `backend/backend/engine.py`

The mathematical core of Scillion. Everything runs through here.

### `Element`
A custom autograd scalar/tensor node. Every value in the system is an `Element`.
- Tracks its own `value` (numpy array), `gradient`, `operands`, and `operation`
- Supports full operator overloading: `+`, `-`, `*`, `/`, `**`, `abs`, `log`, `tanh`, comparisons (`>`, `<`, `==`, etc.)
- Comparisons return `Element` objects with `0.0/1.0` float values (differentiable logic) — NOT Python booleans. `__bool__` raises a `ValueError` by design to prevent silent bugs.
- `backprop()` builds the topological graph, resets all gradients, seeds with `1.0`, and walks the graph in reverse calling each node's `backpropagation` lambda.
- `shape_gradient()` handles broadcasting — collapses extra dims to match operand shapes.

### `AuxiliaryVariable`
Wrapper around an `Element` that represents a **parameter** in system dynamics.
- If no `operation` is given: it's a **leaf** (constant/coefficient), directly holds a value.
- If `operation` is given: it's a **computed variable** — calls `operation(*operand_values)` on `.update()`.
- `attach_graph=True` preserves the full computational graph (used during optimization); `False` detaches (faster, used during simulation).

### `Flow`
Subclass of `AuxiliaryVariable`. Represents a **rate of change** that affects one or more Stocks. No extra logic — just semantics.

### `Stock`
Represents a **state variable** (accumulator).
- Holds `initial_value` and current `value` as `Element`.
- `integrate(dt)`: advances by `Σ(flow.value * dt)`.
- `reset()`: restores to `initial_value` (used between optimization epochs).

### `State`
Container that assembles stocks + aux variables into a runnable simulation.
- Constructor supports `dimensionality > 1` for Monte Carlo: broadcasts all initial values to `[D]` arrays with per-variable Gaussian noise based on `deviations` dict.
- `_topological_order()`: resolves auxiliary variable dependency order via DFS.
- `step(dt)`: one simulation tick — updates aux vars → updates flows → integrates stocks → re-updates flows (post-step refresh).
- **`simulate(steps, dt, attach_graph, constraints, embed)`**:
  - Runs `steps` ticks.
  - Records `history` dict: `{name: [value_at_t0, ..., value_at_tN]}` for all stocks, aux vars (non-internal), flows.
  - Applies optional `constraints` (min/max clipping) to stocks, aux vars, flows each step.
  - If `embed=True`, also builds an `Embedding` object and returns `(history, embedding)`.
- **`optimize(steps, target_stock, parameters, mode, lr, epochs)`**:
  - Uses **Adam** (with bias correction) as optimizer.
  - Each epoch: resets all stocks → runs `simulate(attach_graph=True)` → `target_stock.value.backprop()` → Adam step on each parameter's `gradient`.
  - `direction = 1.0` for maximize, `-1.0` for minimize.
  - Returns `epoch_history`: target stock value + all parameter values per epoch.

### `Patterns`
Wraps a `Model` and exposes **SINDy pattern discovery**.
- `fit_sindy(data, epsilon, feature_library, optimizer, differentiation_method, time_step)`:
  1. Cleans data: drops NaN/Inf, drops constant columns.
  2. **Isolation Forest** outlier removal (if ≥50 rows, 5% contamination).
  3. **Multicollinearity** pruning: drops one of each pair with |r| > 0.98.
  4. **StandardScaler** normalization before fitting (critical for threshold-based STLSQ).
  5. **Differentiation method**: spline (smooth, for dt=1) or trend_filtered (coarse/non-stationary, for dt>1).
  6. **E-SINDy** (Ensemble SINDy): 50-model bootstrap, 80% subset per model, `unbias=True`, then threshold.
  7. Fallback: if ensemble fails, plain `STLSQ + FiniteDifference`.
  8. Extracts equations per column, compiles to lambda functions, adds flows to the Model.
  9. Returns: `{score, coefficients, equations}`.

### `Model`
High-level builder API.
- `stock(name, value)` / `auxiliary_variable(name, op, operands)` / `flow(name, stock, op, operands)` — registers elements.
- `build()` → returns a `State` ready to simulate.
- `patterns(data)` → runs `fit_sindy`.
- `plot(history)` → matplotlib visualization.

### `display_value(value)`
Helper: converts numpy arrays to Python floats or lists; replaces Inf/NaN with 0.0.

---

## 2. PATTERNS — `backend/api/routers/patterns.py`

HTTP endpoint `POST /patterns` that wraps the engine's SINDy discovery and persists results to the DB.

**Flow:**
1. Receives `PatternsRequest` with `data` (list of row dicts), optional `state_id`, `degree`, `threshold`, `r2_pass`, `apply_if_pass`, `roles`, `time_step`, `equations_override`, `with_agent`.
2. Auto-detects and strips time column (by name hints: `time`, `date`, `step`, `t`, etc.). Computes `effective_time_step` from median diff.
3. Normalizes column names (spaces → underscores).
4. Builds an in-memory `EngineModel`, registers one stock per numeric column.
5. Runs `fit_sindy` with request params.
6. If `apply_if_pass=True`:
   - Creates a new State in DB if no `state_id` provided.
   - Separates `roles` into stock columns vs parameter columns.
   - Auto-creates DB stocks for stock-role columns.
   - Auto-creates DB aux vars for parameter-role columns (with computed operation if SINDy found equation, else fixed value).
   - Persists all SINDy-discovered coefficients as leaf aux vars.
   - Validates that all formula tokens reference known stocks/aux vars.
   - Creates fallback aux vars for any unknown tokens.
   - Persists one Flow per stock column equation, with ordered operand links.
7. If `with_agent=True`: calls `analyze_simulation_context()` with latest row values and score.
8. Returns `PatternsResponse`: `{score, equations, coefficients, applied, below_threshold, created_flows, state_id, agent_suggestion}`.

**Key detail:** `equations_override` lets the frontend pass back edited equations, bypassing the SINDy-generated ones.

---

## 3. EMBEDDINGS — `backend/backend/embeddings.py`

The vectorization layer and ScillionNet predictive model.

### `Embedding`
Static snapshot of a simulation run.
- Shape: `[T+1, n_vars, D]` — (steps+1) × variables × Monte Carlo realizations.
- `builder(history, variable_names, dimensionality)`: builds from the `history` dict returned by `simulate()`.
- `to_bytes()` / `from_bytes()`: PyTorch serialization for DB storage (base64 in practice).

### `ScillionNet` — 8-phase architecture

**Phase 0 — KDE mode extraction** `[T+1, n_vars, D] → [T+1, n_vars]`
- For D>1 Monte Carlo runs: finds the most probable value at each (t, variable) using Gaussian KDE (mean-shift) with Scott's bandwidth.
- D=1: returns values unchanged.

**Phase 1 — Min-max scaling + finite differences** `→ [T, n_vars]`
- `scaled_mode = (mode - min) / (max - min)` per variable over time.
- `delta = scaled_mode[1:] - scaled_mode[:-1]`
- min/max saved for denormalization of predictions.

**Phase 2 — Dynamics Jacobian** `[n_vars, n_vars]` — ANALYTICAL (no parameters)
- `J[i,j] = ∂(Δxᵢ)/∂xⱼ` — how much variable j drives the change in variable i.
- Estimated via least squares: `X @ Jᵀ ≈ Δ` → `J = lstsq(X, Δ).solutionᵀ`.
- Asymmetric: preserves causal direction.

**Phase 3 — Sinusoidal positional encoding** — ANALYTICAL (no parameters)
- Standard PE added to both local and global streams.

**Phase 4 — Dual-stream causal transformer** — LEARNED
- Two parallel streams:
  - **Local stream**: `delta @ J` — captures *how fast* and *in what direction* each variable moves.
  - **Global stream**: `scaled_mode[:-1]` — captures *where* the system is in state space.
- Per layer: each stream does self-attention + FFN, then cross-attends to the other.
  - Local asks: "where am I in state space right now?"
  - Global asks: "how fast am I moving?"
- Both use causal masking (upper-triangular). `n_layers=1`, `n_heads=1` by default.
- Last token of both streams merged (summed) as final representation.

**Phase 5 — Output correlation gate** — ANALYTICAL matrix, LEARNED gate scalar
- Pearson correlation matrix of `scaled_mode` across time.
- Applied as: `σ(gate) · (last_token @ corr_matrix) + (1 - σ(gate)) · last_token`
- Gate initialized at 0 (sigmoid = 0.5, balanced).

**Phase 6 — Mixture Density Head** — LEARNED
- `LayerNorm → Linear(n_vars → n_vars × n_components × 3)`
- Outputs: `π` (softmax weights), `μ` (means), `σ` (exp-clamped stds) per variable per component.
- Default: `n_components=3`.

**Phase 7 — Denormalization + mode** `→ [n_vars]`
- Denormalizes mixture means/stds back to real-world units.
- Prediction = dominant component by full mixture density evaluation.

**Training:**
- Target: all D realization values at step T, scaled.
- Loss: Gaussian mixture NLL — `L = -1/D · Σ_d Σ_v log(Σ_k π[v,k] · N(x[v,d] | μ[v,k], σ[v,k]))`
- `from_embedding(embedding)`: builds network from embedding dims.
- `train_on_embedding(embedding)`: runs training, returns `TrainingResult` with Jacobian, correlation matrix, normalization params, training log.
- `to_base64()` / `from_base64()`: serialization for DB persistence.

**`TrainingResult`** dataclass:
- `training_log`, `x_min`, `x_range`, `delta_x_min`, `delta_x_range`, `dynamics_jacobian_matrix`, `output_correlation_matrix`.

---

## 4. SIMULATE — `backend/api/routers/simulation.py`

Three endpoints: `POST /simulate`, `POST /optimize`, `GET /`, `GET /optimization`, `DELETE /{id}`.

### `_wrap_named_operation(formula, operands)`
Translates a stored formula string (with real variable names) into a safe callable.
- Replaces variable names with `v0`, `v1`, etc. (longest-first to avoid partial matches).
- Returns a closure that builds a scope from live object references at eval time.
- `eval(formula, {"__builtins__": {}}, scope)` — no builtins for safety.

### `_build_state_from_db(db_session, state_id, user_id)`
4-phase reconstruction of a runnable `engine.State` from DB records:
1. Build all `engine_stock` objects from DB stocks.
2. Build all `engine_auxiliary_variable` objects — leaf nodes first (no operation), then computed ones in dependency-resolution passes (handles arbitrary DAGs; raises if cycle detected).
3. Build all `engine_flow` objects, attach to target stocks.
4. Build `engine_state` with `dimensionality` and per-variable `deviations` map.

### `POST /simulate`
1. Creates a `Simulation` DB record (status=pending).
2. Builds state from DB.
3. Runs `state.simulate()`. If `train_net=True`, runs with `embed=True`.
4. If `train_net=True`:
   - Builds `ScillionNet.from_embedding(embedding)`.
   - Trains it with `train_on_embedding(embedding)`.
   - Persists trained model + Jacobian + correlation matrix + normalization params to `predictive_models` table via `save_predictive_model()`.
5. Updates simulation record to `completed` with full `results` dict.
6. Returns `SimulationExecutionResponse`: `{state_id, final_stocks, history, gradients, agent_suggestion}`.

### `POST /optimize`
1. Creates `Optimization` DB record.
2. Builds state, resolves target stock and parameter variables by ID.
3. Runs `state.optimize()` with Adam.
4. Returns `OptimizationExecutionResponse`: `{state_id, target_stock_id, target_stock_name, target_value, optimized_parameters, epoch_history, agent_suggestion}`.

---

## 5. MODELS — `backend/models/`

SQLAlchemy ORM models (PostgreSQL).

### `State` (`states`)
- `id`, `user_id`, `name`, `description`, `dimensionality` (default 1), `created_at`
- Relationships: `stocks`, `flows`, `auxiliary_variables`, `simulations`, `optimizations`, `predictive_models` — all cascade delete.

### `Stock` (`stocks`)
- `id`, `state_id`, `name`, `initial_value` (Float), `deviation` (Float, default 0.0), `description`
- Relationships: `flows` (many-to-many via `FlowTarget`), `optimizations`.

### `Flow` (`flows`)
- `id`, `state_id`, `name`, `operation` (Text — formula string), `description`
- Relationships: `operands` (→ `FlowOperand`), `targets` (→ `FlowTarget`)
- `FlowOperand`: `flow_id`, `position`, `operand_stock_id | operand_auxiliary_variable_id`
- `FlowTarget`: `flow_id`, `stock_id` — which stocks this flow affects (many-to-many).

### `AuxiliaryVariable` (`auxiliary_variables`)
- `id`, `state_id`, `name`, `value` (Float — leaf value or initial), `operation` (Text — formula or None), `deviation` (Float), `description`
- Relationships: `output_operand_links` (→ `AuxiliaryVariableOperand`)
- `AuxiliaryVariableOperand`: `auxiliary_variable_id`, `position`, `operand_stock_id | operand_auxiliary_variable_id`

### `Simulation` (`simulations`)
- `id`, `state_id`, `steps`, `dt`, `status` (pending/completed/failed), `results` (JSON), `created_at`, `finished_at`

### `Optimization` (`optimizations`)
- `id`, `state_id`, `target_stock_id`, `simulation_id`, `steps`, `dt`, `mode`, `learning_rate`, `epochs`, `status`, `optimized_values` (JSON), timestamps
- Relationship: `optimization_parameters` (→ `OptimizationParameter`)

### `PredictiveModel` (`predictive_models`)
- `id`, `state_id`, `name`
- `model_weights` (Text — base64 PyTorch state dict)
- `dynamics_jacobian_matrix` (JSON — `[n_vars, n_vars]`)
- `output_correlation_matrix` (JSON — `[n_vars, n_vars]`)
- `x_min`, `x_range`, `delta_x_min`, `delta_x_range` (JSON — `[n_vars]`)
- `variable_names` (JSON — ordered list), `n_vars`, `n_components`, `n_heads`, `n_layers`
- `steps_trained_on`, `epochs`, `lr`, `final_loss`
- `variable_bounds` (JSON — `[[min|null, max|null], ...]` per variable)
- `created_at`

### `AgentMemory` (`agent_memory`)
- `id`, `chat_id`, `session_id`, `user_id`, `state_id` (CASCADE delete)
- `messages`, `context`, `global_context`, `pending_actions`, `metadata_context` (JSONB)
- `vectorized_messages`, `vectorized_logic`, `vectorized_context` (pgvector `Vector(1536)`)
- `updated_at`

### `Chat` (`chats`)
- `id`, `user_id`, `name`, `description`, `status`, `messages` (JSONB), `chat_metadata` (JSONB)

---

## 6. SCHEMAS — `backend/schemas/`

Pydantic v2 models for request/response validation.

### `simulation.py`
- `SimulationCreate`: `state_id`, `steps` (≥1, default 10), `dt` (>0, default 1.0), `constraints`
- `SimulationRead`: full simulation record including `results: dict | None`
- `SimulationExecutionRequest`: adds `attach_graph`, `with_agent`, `train_net`, `train_epochs` (1–100, default 50)
- `SimulationExecutionResponse`: `{state_id, final_stocks, history, gradients, agent_suggestion}`
- `OptimizationCreate` / `OptimizationRead` / `OptimizationExecutionRequest` / `OptimizationExecutionResponse`
- `value_types: TypeAlias = float | list[float] | list[list[float]]` — handles scalar, 1D (Monte Carlo), 2D outputs.

### `patterns.py`
- `PatternsRequest`: `data`, `state_id?`, `state_name?`, `degree` (polynomial), `threshold`, `r2_pass`, `epsilon`, `max_iter`, `apply_if_pass`, `roles`, `time_step`, `equations_override`, `with_agent`
- `PatternsResponse`: `score`, `equations`, `coefficients`, `applied`, `below_threshold`, `created_flows`, `state_id`, `agent_suggestion`

### `playground.py`
- `PredictiveModelCreate`: all fields to persist a trained ScillionNet.
- `PredictiveModelRead`: same + `id`, `created_at`.
- `PredictiveModelPredictRequest`: `variable_names`, `history` (last N steps as context), `steps_to_predict`
- `PredictiveModelPredictResponse`: `predictions` dict, `variable_names`, `model_id`

### Other schemas
- `stock.py`: `StockCreate`, `StockRead` (with `deviation`, `description`)
- `flow.py`: `FlowCreate` (with operands list), `FlowRead`
- `auxiliary_variable.py`: `AuxiliaryVariableCreate`, `AuxiliaryVariableRead`
- `state.py`: `StateCreate`, `StateRead` (includes `dimensionality`)
- `blueprint.py`: `BlueprintRead` (id, name, description, category, stock_count, flow_count, aux_variable_count), `BlueprintApplyResponse`
- `agent.py`: chat and memory schemas

---

## 7. ROUTERS — `backend/api/routers/`

All protected by `current_active_user` (FastAPI-Users).

### `state.py` — `GET/POST/PUT/DELETE /state`
CRUD for States. `PUT` updates name/description/dimensionality.

### `stock.py` — `/stock`
CRUD for Stocks. `GET` filters by `state_id`. `POST` creates with `initial_value`, `deviation`, `description`.

### `flow.py` — `/flow`
CRUD for Flows. `POST` creates flow + `FlowOperand` links + `FlowTarget` links in one transaction.

### `auxiliary_variable.py` — `/auxiliary_variable`
CRUD for AuxiliaryVariables. `POST` creates with optional operand links.

### `simulation.py` — `/simulation`
Covered in section 4. Key: `POST /simulate`, `POST /optimize`, `GET /`, `GET /optimization`, `DELETE /{id}`.

### `patterns.py` — `/patterns`
Covered in section 2. Single `POST /patterns`.

### `playground.py` — `/playground`
- `GET /playground/predictive_models?state_id=X` — list all predictive models for a state.
- `POST /playground/predict` — runs ScillionNet inference:
  - Loads model weights + normalization params from DB.
  - Builds `ScillionNet` from stored arch params.
  - Constructs context tensor from provided `history`.
  - Returns `n_steps` predictions as `{variable: [values...]}`.

### `blueprints.py` — `/blueprint`
- `GET /blueprint` — lists all blueprint JSON files from `blueprints/` directory.
- `POST /blueprint/{blueprint_id}/apply` — reads blueprint JSON, creates State + Stocks + Flows + AuxVars + operand links in one transaction. Returns `{state_id, state_name}`.

### `agent.py` — `/agent`
- `POST /agent/chat` — Claude-backed conversational agent with memory.
- `GET /agent/memory` — retrieve session memory.
- Agent has access to simulation context and can suggest model changes.

### `commands.py` — `/commands`
Natural language command parsing — translates free text into structured model operations.

### `user.py` — `/user`
Registration, login (FastAPI-Users), JWT token management.

---

## 8. FRONTEND — `frontend/src/`

Next.js 14 App Router, TypeScript, Tailwind CSS. Auto-generated API client from OpenAPI spec.

### Pages

**`/` (Homepage)**
- Hero section with product pitch and CTA.
- **Capabilities section**: 4 cards (Model, Simulate, Optimize, Predict) — Silicon Valley design with amber/blue/emerald/violet accent top borders, radial glows, SVG decorations, tag pills.
- **Blueprints demo section**: 3 mock blueprints (investment_portfolio_agency, workforce_dynamics, manufacturing_operations). "Run simulation" triggers a 2.4s fake delay then shows `BlueprintChart` (full ForecastChart clone) + `MiniSparkline` grid for secondary metrics.

**`/dashboard` — State list**
- Lists all user States. Click → goes to state detail.

**`/dashboard/[stateId]` — State detail**
- Shows state name, description, dimensionality.
- Navigation to stocks, flows, parameters, playground.

**`/dashboard/[stateId]/stocks` — Stock list**
- Table of stocks with initial value, deviation, inline edit (pencil icon) + delete (bin icon, with confirm dialog).

**`/dashboard/[stateId]/stocks/[stockId]` — Stock detail**
- Stock name, initial value, deviation.
- Description (if set).
- **Simulation trends**: amber-tinted card showing the stock's own history from latest simulation. Full sparkline with hover, HTML Y-axis labels (not SVG text, to avoid distortion with `preserveAspectRatio="none"`). Charts at H=120px, 2-col grid.
- Related flows list with inflow/outflow indicators and formula tooltip.
- Edit (pencil) + Delete (bin) icon buttons.

**`/dashboard/[stateId]/flows` — Flow list**
- Table of flows with operation formula, target stocks.

**`/dashboard/[stateId]/flows/[flowId]` — Flow detail**
- Flow name, operation formula.
- **Simulation trends**: same sparkline grid showing referenced stocks (amber) and referenced aux vars (blue) from latest simulation.
- References section: linked list of stocks and parameters referenced in the formula.
- Edit (pencil) + Delete (bin) icon buttons.

**`/dashboard/[stateId]/parameters` — Parameter list**
- Table of aux variables with value and optional operation.

**`/dashboard/[stateId]/parameters/[parameterId]` — Parameter detail**
- Variable name, value, operation formula (if computed).
- **Simulation trends**: same sparkline grid for referenced stocks and variables.
- References section.
- Edit (pencil) + Delete (bin) icon buttons.

**`/dashboard/[stateId]/playground` — Playground**
- Main simulation/optimization/prediction interface.
- Runs simulation → shows `ForecastChart` (full SVG with hover, axes, gridlines, area gradient).
- Runs optimization → shows epoch history chart per parameter.
- Runs prediction (ScillionNet) → shows predicted trajectory overlaid on simulation history.
- Constraint controls per variable.
- Agent suggestion panel.

### Key Components

**`Navbar`** (`ui.tsx`)
- Logo → dashboard (authenticated) or home (unauthenticated).
- **Blueprints button**: always visible, opens `BlueprintPickerModal`.
- Guide link.
- Logout button (authenticated only).
- `rightSlot` prop for page-specific actions.

**`BlueprintPickerModal`** (`blueprint-picker-modal.tsx`)
- Lists all blueprints from API.
- Category color coding: ecology (green), epidemiology (orange), business (blue), general (grey).
- Shows name, category badge, description.
- `showUseButton` prop: `true` (authenticated, "Use" button applies blueprint and redirects) / `false` (browsing only, no "Use" button).
- Navbar passes `showUseButton={isAuthenticated}`.

**`ForecastChart`** / **`Sparkline`**
- Pure SVG, no charting library.
- `preserveAspectRatio="none"` on SVG for responsive width.
- Y-axis labels rendered as **HTML elements** (not SVG text) to avoid horizontal stretch distortion.
- Hover: crosshair + dot + value bubble (flips side at >65% width to stay in bounds).
- `H=120px`, `PT=16`, `PB=30`, `PL=4` (after HTML label column of 34px), `PR=6`.

**`Shell`**
- Authenticated layout wrapper with sidebar navigation.

**`EditStockModal` / `EditFlowModal` / `EditVariableModal`**
- In-place edit modals for stocks, flows, and parameters respectively.

### API Client
Auto-generated from OpenAPI spec via `hey-api`. Located in `frontend/src/lib/api/`. Typed request/response functions for all endpoints.

### Utilities (`utils.ts`)
- `getAccessToken()` / `clearAccessToken()` — JWT token management (localStorage).
- `logoutSession()` — calls logout endpoint + clears token.
- `formatNumber(n)` — compact formatter: `1.2M`, `34.5k`, or fixed decimal.

---

## Architecture Summary

```
User → Frontend (Next.js)
         ↓ REST API
      FastAPI Routers
         ↓
      engine.py          ← custom autograd + system dynamics simulation
         ↓
      embeddings.py      ← Embedding builder + ScillionNet (PyTorch)
         ↓
      PostgreSQL (SQLAlchemy async)
         + pgvector (agent memory semantic search)
```

**Data flow for a full run:**
1. User defines State → Stocks + AuxVars + Flows (via UI or blueprints or SINDy).
2. `POST /simulate` → `_build_state_from_db` reconstructs engine graph → `state.simulate()` → history saved.
3. If `train_net=True`: `Embedding.builder()` → `ScillionNet.train_on_embedding()` → weights + structural matrices saved to `predictive_models`.
4. Playground fetches history → renders ForecastChart.
5. `POST /playground/predict` → loads ScillionNet from DB → runs inference → returns future trajectory.
6. Optimize: `POST /optimize` → Adam on the engine's autograd graph → returns optimal parameter values.
7. Patterns: `POST /patterns` → SINDy on uploaded CSV → equations discovered → flows auto-created in DB.
