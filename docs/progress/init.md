# Scillion — Init

**Status:** written 2026-08-17, at commit `546aa40` (`Beta | v8 | 0.0.03 | Refactor`).

---

## How this directory works — read this first

`docs/progress/` is the project's working memory, and **it is the way we work from now on, always.**

- **`init.md`** (this file) is the baseline: the whole system as it stands today — architecture, why
  each piece is the way it is, and the ordered TODO. It is the only file in the series that
  describes *everything*. It gets updated when a foundation changes, not when a feature lands.
- **`DDMMYYYY.md`** — one file per working day (`17082026.md` = 17 August 2026). Each one records
  what was touched **that day**: what changed, why, what broke, what was left open. Days without
  work have no file.

**Before writing any code, read this file plus the last few daily files.** That is the point of the
series: it tells you what already exists so you extend it instead of rebuilding it, and the dates
tell you what is fresh versus what has been sitting untouched for months. A module nobody has opened
since May is a module whose assumptions you must re-verify; a module touched yesterday is one where
someone else's intent is still in flight.

**The rule this series exists to enforce:** *look at what is already built — the schemas, the
interfaces, the service that already owns this concern — before writing a line.* The failure mode
this project has actually suffered is not bad code, it is **duplicated code**: five layers doing the
same job, none of them deleted, each drifting from the others. Every section below names **who owns
what**. If a concern already has an owner, extend the owner. If you find yourself writing a second
implementation of something, that is the signal to stop and read.

---

# Part 1 — The engine

**Owner:** [backend/backend/engine.py](../../backend/backend/engine.py) — 812 lines, zero
dependencies on the web layer.

This is the foundation. Everything else in the system is a consumer of it.

## Why an engine at all, and why this one

Scillion's claim is **causal dynamics**: a user declares a system as named parameters and formulas
between them, and the system answers not only *what happens* but *what moves what, and by how much*.
That second question is a derivative. So the engine is not a spreadsheet evaluator with a time loop
bolted on — it is a **reverse-mode automatic differentiation engine** with a time loop, and the
derivative is the primary product, not a post-hoc estimate.

The alternative would have been finite differences: re-run the model with parameter *p* nudged, and
subtract. That is O(n) simulations for n parameters, it is numerically fragile at the scales
business models actually use (this codebase routinely handles values spanning many orders of
magnitude), and it is approximate. Reverse mode gives **every** partial derivative of one output in
a single backward pass, exactly.

## `Element` — the autodiff node

`Element` wraps a NumPy array and records the operation that produced it plus its operands. Every
operator (`+ - * / ** neg abs log tanh`) builds a new `Element` and attaches a `backpropagation`
closure that pushes gradient to its operands. `backprop()` walks the graph, topologically orders it,
zeroes gradients, seeds the root with ones, and runs the closures in reverse.

Design decisions worth knowing:

- **NumPy arrays, not scalars.** An `Element` holds an array from the start, so a parameter can be a
  scalar, a vector (multi-dimensional models, Monte Carlo realizations) or a matrix without a
  separate code path. `shape_gradient` undoes NumPy broadcasting on the way back by summing the
  broadcast axes — without it, a scalar operand broadcast against a vector would receive a
  vector-shaped gradient and corrupt the accumulation.
- **`__bool__` raises deliberately.** Comparison operators return an `Element` of 1.0/0.0, not a
  Python bool, so logic can be *differentiable* (`stateless * (stateful > 0)` is a valid term in a
  formula). The cost is that `if a == b:` would silently be `True` for any `Element`. Rather than
  allow that class of silent, catastrophic bug, `__bool__` raises with a message naming both correct
  paths. This is a case where the loud failure was chosen on purpose.
- **`__iadd__` detaches on purpose.** It mutates in place and clears `operands`/`operation`. It is
  for the optimizer's parameter update step only — using it inside a formula would sever the
  computational graph. The comment in the source says exactly this, in capitals.

## `Stateless`, `Stateful`, `State`

The split is the domain model, and it is what makes a declaration readable:

- **`Stateless`** — recomputed from scratch every step from its operation, or a held constant when
  `operation is None`. Constants are the model's **levers**: the things a user can actually turn.
- **`Stateful`** — integrates: `value += operation(operands) * dt`. It carries `initial_value`
  separately from `value`, because a run must be repeatable and because the *initial* value is
  itself a lever.
- **`State`** — the orchestrator. Holds both lists, topologically orders the stateless ones so a
  derived parameter reads already-updated upstream values within the same step, and owns
  `simulate` / `step` / `reset` / `optimize`.

**Step order matters and is fixed:** all stateless parameters update first (in topological order),
then all stateful ones integrate. A stateful parameter therefore integrates against this step's
stateless values.

## `attach_graph` — the single most important performance decision

Both `update` methods take `attach_graph`. When **false** (the default), the new value is unwrapped
and re-wrapped as a fresh `Element` — the computational graph is **cut** at every step. When
**true**, the graph is retained across steps.

Retaining it costs memory proportional to *steps × parameters × operations-per-formula*. On a
115-parameter model over 20 steps this is enough to make the process appear to hang. **This actually
happened** and was diagnosed as a hang in the simulate endpoint.

The resolution, which is now load-bearing across the codebase: **the engine is always run with
`attach_graph=False`**, and gradients are obtained from **one extra graph-attached step** taken after
the run finishes. That single step is cheap and gives exact last-step partial derivatives. See
Part 5.

## `simulate` — and the index-0 convention

`simulate` seeds `history` with each parameter's value **before** the loop, then appends after each
step. Therefore:

> **`history[name][0]` is the present (t=0). The last index is the far-future projection.**

This convention has already caused one user-visible bug — the UI's "current value" was reading the
last index and showing a number like `-1.86e+186` where the true current value was 50. Anything
reading a trajectory must know which end is which.

`simulate` also guards against duplicate parameter names up front (they would silently collide in
`history`) and applies min/max `constraints` after each step. `embed=True` additionally returns a
`scillion_net.Embedding`.

## `optimize` — Adam over the levers

Gradient ascent/descent on a target stateful parameter with respect to chosen tunable parameters,
using Adam (`beta`, `beta_`, `epsilon`, bias-corrected moments). It **refuses parameters that have
an operation** — a computed parameter is not a free variable, and optimizing it would be
meaningless. Only constants and stateful initial values are valid targets. This is the same set
`services/graph.py` calls **levers**, and the two definitions agree.

Note the interplay with `attach_graph`: `optimize` calls `simulate(attach_graph=True, reset=False)`
because it genuinely needs the full-horizon graph to backprop through the whole run. It is the one
place that pays that cost knowingly.

## `Patterns` — SINDy discovery

`Patterns.fit_sindy` takes a dataframe and produces engine formulas: sparse identification of
nonlinear dynamics (pysindy) with a polynomial library, STLSQ inside an ensemble optimizer with
bagging, `IsolationForest` outlier removal above 50 rows, collinear-column dropping above 0.98
correlation, and RMS/standard scaling. The discovered coefficients become real `Stateless` constants
and the discovered expression is compiled into the target parameter's `operation`. So **discovery
outputs a model in the same representation as a hand-built one** — there is no separate "learned
model" type.

---

# Part 2 — Persistence: how a model is stored

**Owner:** [backend/models/](../../backend/models/) (SQLAlchemy) + [backend/alembic/](../../backend/alembic/)
(50 migrations) + [backend/models/crud/](../../backend/models/crud/) (queries).

PostgreSQL with `pgvector`. The central table is thin on purpose:

**`states`** — a model. `dimensionality` (JSONB: scalar or per-axis list), `constraints`, `labels`,
`axis_labels`, `dimension_deviations`, `last_opened_at`. Cascades to everything below.

**`parameters`** — the whole model definition lives here. `kind` is `'stateful' | 'stateless'`,
`value` is JSONB (scalar or vector), `operation` is a **string formula** (nullable → constant),
`deviation` drives Monte Carlo spread, `unit` is a display tag, `data_source` wires the parameter to
an external HTTP endpoint.

> The formula is stored as **text**, not as a parsed tree. That is what lets a user type
> `revenue - costs` and what lets the agent write formulas. The parsing and safety live in
> `state_builder` (Part 3), which is the only place allowed to turn text into a callable.

**`simulations`** / **`bulk_simulations`** — runs, with `status`, `results` JSON, and `time_config`
for scheduled/recurring runs. **`optimizations`** + **`optimization_parameters`** — optimize runs.
**`operation_actions`** — outbound actions attached to an operation, with a trigger condition.

**`predictive_models`** — trained ScillionNet weights (base64), the `dynamics_jacobian_matrix`,
normalisation vectors, parameter bounds and names. **`calibrations`** — drift of a run against
reality plus suggested parameter updates. **`source_files`** — uploaded spreadsheets with checksum,
verification and mapping, versioned by `superseded_at`.

**`chats`** + **`agent_memory`** — the agent's persistence. `agent_memory` carries `messages`,
three-way `context`, `pending_actions`, and **three 1536-dim pgvector columns**
(`vectorized_messages`, `vectorized_logic`, `vectorized_context`) for semantic recall.

**`users`** — FastAPI Users table plus `settings` JSONB and a Fernet-encrypted `mcp_token` with a
SHA-256 hash column for lookup.

---

# Part 3 — `state_builder`: the DB→engine bridge

**Owner:** [backend/services/state_builder.py](../../backend/services/state_builder.py).

Deliberately free of FastAPI, fastapi_users and pysindy imports, **because both the HTTP router and
the Celery worker need it** and the worker must not drag the web stack into its process.

`build_state_from_db` does four things, in order:

1. **Dangling-reference guard.** Every identifier in every operation must resolve to a defined
   parameter or to an allow-list (`RESERVED_PARAMETER_NAMES`, `dt`/`t`/`step`, `pi`/`e`, keywords).
   Anything else raises a clear, user-facing `ValueError` **before** the engine ever evaluates. The
   alternative is a `NameError` from inside an `eval`, buried in a traceback.
2. **Stateful shells first**, operations attached later — a stateful parameter may reference a
   stateless one and vice versa, so neither can be fully built first.
3. **Stateless in dependency order**, by repeated passes until no progress is made. No progress with
   items remaining ⇒ **circular dependency**, reported by name.
4. **Operations back onto statefuls**, now that every name resolves.

## `_wrap_named_operation` — why the placeholder rewrite

A formula's text uses parameter names, but the engine calls operations **positionally**. So each
name is rewritten to a positional placeholder `v0, v1, …` — longest name first, with word-boundary
regexes, so `cost` inside `cost_of_goods` is never clobbered. Unicode whitespace (a non-breaking
space pasted from a spreadsheet) is normalised to ASCII first.

`eval` runs with `{"__builtins__": {}}` and a scope of exactly the operands.

The wrapper is **backend-agnostic on purpose**: it evaluates whatever it is handed positionally, so
the same wrapped formula works with NumPy `Element`s *and* with torch tensors. That is what lets
`prometheus/m.py` differentiate the same model under torch without a second parser.

---

# Part 4 — `services/graph.py`: the canonical model structure

**Owner:** [backend/services/graph.py](../../backend/services/graph.py) (693 lines).
**Wire contract:** [backend/schemas/graph.py](../../backend/schemas/graph.py) — `ModelGraph`, 14 fields.

**This is the single source of truth for a model's structure.** Every surface — the master graph UI,
the agent, exports — reads this object. **Nothing re-derives structure client-side.** If the
frontend needs a structural quantity, it is added here, not computed in TypeScript.

It **composes** what already exists (the engine's simulate/backprop, `state_builder`, the torch
bridge in `prometheus/m.py`). It anchors nothing and owns no engine semantics.

## The mathematical objects, named as what they are

| Field | What it is |
|---|---|
| `jacobian` | `J[target][source] = ∂target/∂source` at the final step, exact, from reverse-mode autodiff. **Every node is an output** — one row each, none privileged. |
| `jacobian_midpoint` | The same derivatives halfway through the run, so influence can be compared against its own earlier self. A property of the base model ⇒ omitted on what-if runs. |
| `jacobian_gram` | `G = JᵀJ` over the levers. `G[i,j] = Σ_outputs (∂o/∂θᵢ)(∂o/∂θⱼ)`. Built from **first** derivatives only — it is the Gram matrix of the Jacobian (Gauss-Newton), **not a Hessian**. Output-agnostic and positive semi-definite, so terms cannot cancel. |
| `hessian` | The Hessian **tensor** `H[output][i][j] = ∂²output/∂θᵢ∂θⱼ` — one Hessian per output, i.e. the gradient of the Jacobian. Contracted along the output axis by **Frobenius norm** for the output-agnostic view, and kept per-output so a node can be asked about its own interactions. |
| `edges` | Declared structure (source appears in target's operation), each edge carrying its partial derivative and the **Pearson correlation** of the two trajectories over the horizon. |
| `nodes` | Per-parameter behaviour: final, mean, trend, volatility, what-if delta. |
| `rankings` | Every lens ranked: sensitivity out/in, degree, volatility, what-if delta, curvature, alignment. |
| `names` | **The shared basis** — parameters in a fixed order. Every matrix is indexed by it. |
| `levers` | The subset that can be moved directly: constants and stateful initial values. Gram and Hessian are expressed over these. |
| `history` / `base_history` | Trajectories, and the override-free run beside them. **Omitted when the caller already carries them** — the simulate response does. |
| `jacobian_components` | Un-collapsed per-component derivatives for n-dimensional entries, only when `reduce="components"`, so dimensionality is never silently averaged away. |
| `meta` | Run parameters and **honest declarations**: Hessian status and output coverage, what was omitted and why. |

**Why the Hessian is a tensor and not a matrix.** An earlier version computed second derivatives
against a single chosen output. That is wrong for describing *structure*: structure cannot be
defined relative to one privileged quantity. Every node is an output, so there is one Hessian per
output, contracted by Frobenius norm along the output axis — a norm, so contributions **cannot
cancel**. The relative aggregate residual of the contraction is verified at ~1.8e-07.

## Representation: dense arrays over one stated basis

Every matrix lives in **one basis** (`names`) as a dense NumPy array, never a dict-of-dicts. A
dict-of-dicts repeats every key string once per row, costs several times the memory and payload, and
leaves the shared index implicit instead of stated. Records (per-node behaviour, rankings, ranked
pairs) stay keyed by name, **because they are records, not matrices**. Arrays become nested lists
only at the wire edge.

Parameters are always named in user-facing fields — never ids.

## Budgets and caching

The Hessian tensor runs in a background thread under a **measured time budget**
(`HESSIAN_TIME_BUDGET_SECONDS = 60.0`): the first output's Hessian is timed, then as many further
ones as fit. Coverage is **always declared** in `meta` — never silently truncated. A blind lever cap
was tried and was wrong (a 52-lever model measures 0.4 s per Hessian); `HESSIAN_MAX_LEVERS = 160`
remains only as the point past which a single Hessian is not worth attempting.

Two in-process caches are keyed by a **fingerprint of the model itself** (names + operations +
values), so any model edit invalidates them naturally. What-if overrides deliberately do **not**
enter the base/Hessian keys — the base run and the second-order structure describe the *model*, so
slider exploration reuses them. That is what makes a slider drag cost one simulation instead of
three.

---

# Part 5 — The API layer

**Owner:** [backend/api/api.py](../../backend/api/api.py) + [backend/api/routers/](../../backend/api/routers/).
FastAPI, everything under `/api/v1`, CORS and rate limiting from `backend/config.py`.

| Router | Surface |
|---|---|
| `user` | login / logout / register, settings, MCP token issue + regenerate |
| `state` | CRUD, duplicate, `load_external_values`, `test_data_source` |
| `parameter` | CRUD, `units` registry |
| `simulation` | `simulate`, `simulate-bulk`, `optimize`, operations, checkpoints, cancel |
| `calibration` | calibrate from a run, apply, list, delete |
| `playground` | train / predict / download / update / delete predictive models |
| `patterns` | SINDy discovery |
| `action` | action CRUD, approve / reject / propose / test |
| `agent` | chat, chat streaming, chat CRUD, Hermes dialogue + result |
| `blueprints` | list, apply |
| `source_file` | upload, list, detach |
| `testing` | demo simulate / blueprint / train / predict (public demo surface) |
| `deck` | promo deck |

## The simulate flow, in detail

`POST /api/v1/simulations/simulate` is the busiest path in the system and the one where the
architecture is most visible:

1. If `save`, create the `Simulation` row. If it also carries a `time_config`, hand it to Celery
   with an `eta` and **return immediately** as scheduled.
2. `build_state_from_db` (Part 3).
3. Apply `parameter_overrides` — **one-shot, never persisted**. This is what powers what-if sliders.
4. `simulate(..., attach_graph=False)` — **always false**, see Part 1.
5. **One extra `step(attach_graph=True)`**, then `backprop()` per parameter to fill
   `gradient_matrix`. This is the cheap route to exact last-step gradients.
6. If `attach_graph` on the **request** — which means *"attach the canonical model graph to the
   response"*, a different thing entirely from the engine flag — call `build_model_graph`,
   **reusing the run just computed** via `active_run=(history, gradient_matrix, simulation_state)`
   and passing `include_trajectories=False` because the response already carries `history`.

The naming collision between the request field and the engine parameter is real and has bitten once.
Both call sites now carry comments; renaming the request field is on the TODO.

---

# Part 6 — Async execution: operations, triggers, actions

**Owner:** [backend/services/operations/](../../backend/services/operations/) — Celery on Redis.

- **`run_simulation`** — a scheduled operation runs **step by step**, persisting after each one, so
  a long-horizon operation streams into the UI live rather than landing at the end.
- **`reconcile_operations`** — a Celery **beat** task every 5 minutes that resumes any scheduled
  operation that fell behind its schedule. Needed because the self-rescheduling `eta` chain lives in
  memory and a deploy or restart loses it. Also wired to `worker_ready` so a fresh worker reconciles
  on startup.
- **Anomaly detection + trigger evaluation** — during a run, `_evaluate_action_triggers` compares
  parameter values against each action's `trigger_condition`; a fired trigger moves the action to
  **`pending_approval`** and writes a notification. It does **not** execute.
- **`execute_action`** — runs only after a human approves in the Checkpoints panel, substituting
  `{{param}}` placeholders from the run snapshot. A kill-switch (`_block_action_execution`) can veto.

**The human approval gate is the security boundary**, and it is what makes autonomous Prometheus
actions safe: an agent-backed action inherits the same gate for free.

---

# Part 7 — ScillionNet: the learned surrogate

**Owner:** [backend/backend/scillion_net.py](../../backend/backend/scillion_net.py). PyTorch.

A trained fast approximation of a model, for instant what-if in the Playground. Three variants, all
sharing one preprocessing pipeline.

**Why a PCA subspace instead of fitting VAR(1) directly.** Business simulations contain **perfectly
collinear pairs by conservation law** (`robot_arrival = -robot_delivery_out`). Fitting on all n
variables is ill-conditioned: the minimum-norm solution inflates singular values in the collinear
directions, the spectral clip then shrinks the whole transition matrix, and predictions **collapse
to zero**. SVD finds the effective rank k and the dynamics are fitted in a well-conditioned
k-dimensional subspace, then back-projected.

Other decisions that are load-bearing:

- **RMS normalisation, not z-scoring.** No mean subtraction: zero stays zero, ratios are preserved,
  and the full dynamic range is carried by `A` and `bias`.
- **Ridge prior toward identity, not zero.** `x[t+1] ≈ x[t]` is a far better prior for simulation
  data than `x[t+1] ≈ 0`; standard ridge collapses predictions at equilibrium.
- **Velocity weighting.** Equilibrium-dominated runs have many near-zero-velocity steps; uniform
  least squares drives `A → 0` and predictions go flat. High-velocity transitions are up-weighted.
- **KDE mode extraction.** Monte Carlo realizations are collapsed to the most probable value by
  Gaussian mean-shift seeded from the **median** (robust to multimodality), Scott's-rule bandwidth.
- **`const_mask`.** Variables with numerically zero variance are pinned to their initial value
  during rollout so the dynamics cannot drift a fixed user input.

**Variants.** `ScillionNet` = linear DMD. `ScillionNetAnalyticEDMD` = Koopman lift with pairwise
products fitted jointly in k-space. `ScillionNetStructural` = linear backbone plus a **sparse**
bilinear residual correction over pairs extracted from the actual formulas
(`extract_multiplicative_pairs` scans operation strings for `a * b`) — typically 5–30 pairs versus
300+ for full EDMD, so it stays well-conditioned.

Both nonlinear variants carry **explosion and collapse guards**: if a step's norm ratio leaves the
envelope seen in training (× / ÷ `DMD_FALLBACK_MARGIN`), the rollout **latches permanently** back to
the linear update. Serialisation is base64 `state_dict`, and `from_base64` **dispatches on buffer
presence** (`B_structural` → structural, `B_k` → EDMD) so stored models load as the right class.

---

# Part 8 — Prometheus: the agent, and the world-model embedding

**Owner:** [backend/services/agent/](../../backend/services/agent/).

## The agent — `agent.py` (2867 lines)

LangGraph ReAct over Anthropic Claude. Roughly 25 tools split into **read** (state snapshot,
parameters, simulations, operations, actions, checkpoints, spreadsheets) and **write**, plus
`render` (rich inline blocks), `remember`, and `delegate_to_subagent`.

Safety is structural rather than prompt-based:

- Write tools go through **`propose_changes`** → the user approves in the UI. The agent does not
  mutate a model unilaterally.
- `_validate_action_parameters` checks payloads against per-tool schemas before anything runs.
- Pending actions are capped (`_MAX_PENDING_ACTIONS = 10`) and **expire** after 30 minutes, so a
  stale proposal cannot be confirmed much later against a model that has since changed.
- Errors are returned as a fixed `_SAFE_ERROR_MESSAGE` rather than leaking internals.

Memory is `agent_memory`: messages, layered context (per-chat, global, metadata) and three pgvector
embeddings for semantic recall.

## `m.py` — the world-model embedding

Separate concern, same package. It turns **any** engine-representable model into a short vector so
systems can be **compared, retrieved and clustered by structural similarity** regardless of domain —
a drone supply chain and a sleep model land in the same space.

The principle is a **minimal sufficient statistic** — the fewest numbers from which the most about a
system can be reconstructed, a rate–distortion objective. Comparability across heterogeneous systems
requires **invariance**, so every measurement is reduced to the **eigenvalue spectrum** of a matrix
read from the system (invariant to relabeling and to size) and then compressed to fixed-length
moments.

Four "varas" (measuring sticks): adjacency of the declared operand graph (**structure**), trajectory
correlation (**behaviour**), Koopman-lifted correlation (**nonlinear** dependence), and the
**Hessian** of the simulated model. Structure and behaviour are complementary — empirically,
combining them nearly doubles reconstructible information.

Two phases: learn the rank-k compression `M` **once, offline** by reduced-rank regression against a
diverse descriptor battery; then apply analytically forever (`z = (features − μ) @ M`).

`TorchElement` subclasses the engine's `Element` to run the same model under torch autograd — which
is what makes the true Hessian available. `to_torch(state, steps, dt, output=None)` optionally
differentiates against a single named quantity.

A **C++ port** (`engine.cpp/hpp`, `autodiff.hpp`, `linalg.cpp/hpp`, `m.cpp/hpp`, `CMakeLists.txt`)
sits beside the Python. It is committed but not yet wired into the build or the runtime — see TODO.

---

# Part 9 — Attached services

Each of these exists so a concern has exactly one home.

- **`services/data/`** — `data_sources.py` fetches a parameter's value from an HTTP endpoint before
  a run (bearer or API-key-in-query auth); `spreadsheet.py` reads uploaded workbooks;
  `file_storage.py` stores them under a configured directory, deduplicated by SHA-256.
- **`services/cryptography/crypto.py`** — Fernet at rest for data-source secrets and MCP tokens.
- **`services/blueprints/`** — 22 JSON model templates (SaaS growth, supply chain, quant
  strategies, workforce, sleep quality, …) applied in one click. They are also the public landing
  page's live demos.
- **`services/mcp/server.py`** — a standalone MCP process (its own docker-compose service) exposing
  Scillion to external MCP clients, authenticated by the user's `mcp_token`.
- **`services/notifications.py`** — checkpoint events.
- **`services/deck/`** — promo deck + video.
- **`services/authentication/`** — FastAPI Users wiring, JWT.

---

# Part 10 — Frontend

**Owner:** [frontend/](../../frontend/) — Next.js 16, React 19, Tailwind 4, Plotly, d3
(`d3-force`, `d3-zoom`, `d3-selection`), lucide icons.

## The SDK is the contract

`@hey-api/openapi-ts` generates `src/lib/api/` **from the live backend's `/openapi.json`**
(`npm run hey_api`, backend must be running). Types and SDK are generated — **never hand-edited**.
A backend schema change is not done until the SDK is regenerated.

This is why `operation_id` on every route matters: it becomes the client function name. FastAPI
0.141's lazy `_IncludedRouter` made post-hoc route mutation a no-op, which is why
`rename_user_routes` now overrides `app.openapi` instead of mutating routes — without it the client
emitted names like `usersCurrentUserApiV1UsersMeGet`.

## Structure

`src/app/` — App Router pages: landing, `/auth`, `/demo`, `/os`, `/usage`, `/testing`, and
`/dashboard` (model detail, parameters, calibration, playground, operations).
`src/lib/components/` — ~45 components, barrelled through `index.ts`.
`src/lib/utils.ts` — the shared client: token handling, the API client config with an auth
interceptor, number formatting, unit symbols (fetched once from the backend registry and cached),
history flattening, operation tokenizing.
`src/app/globals.css` — theme tokens. Both themes are defined; `--scaffold-rgb` exists separately
from `--accent-rgb` because amber on the light canvas measures 1.90:1 contrast against 8.86:1 on the
dark one.

## The master model graph

[master-model-graph.tsx](../../frontend/src/lib/components/master-model-graph.tsx) — **4712 lines**,
mounted on `/os`. It consumes `ModelGraph` (Part 4) in **one call**
(`simulateState({ save: false, attach_graph: true })`) and derives nothing structural itself.

Three views, one shared interaction model:

- **Time** — trajectories in 3D, with walls at both ends of the horizon so the start and end of a
  run are both readable.
- **Structure** — the globe/onion. Not an option but *the* structure view: nodes on shells with
  bent meridians, so depth is real geometry rather than a flat scatter.
- **Organic** — force layout, for dense clusters.

Shared mechanisms, deliberately **abstracted rather than duplicated** across views: `claimNearest`
for nearest-point picking (radius 44 px on touch, 28 px otherwise, divided by zoom scale);
double-tap-to-enter-orbit implemented as a **native capture listener** with pointerdown timing,
because d3-zoom calls `stopImmediatePropagation` on mousedown and severs React's delegated events;
`layoutSignature` derived from **topology only** so background Hessian polling cannot reset the view.

On **mobile only**, parameter labels use zoom-based level of detail — everything stays present and
becomes readable as you zoom in. Nothing is dropped; other screen sizes are unchanged.

---

# Part 11 — Running it

**Docker (full stack):** `docker-compose up` — `db` (pgvector/pg15), `redis`, `backend` (uvicorn),
`worker` (celery + beat), `mcp`, `frontend`, `nginx`, `certbot`.

**Local dev — the commands that actually work:**

```bash
# backend — must be the project venv, not a global pyenv uvicorn
cd backend && .venv/bin/uvicorn api.api:app --reload

# worker
cd backend && .venv/bin/celery -A services.operations.celery_app.celery worker --beat --loglevel=info

# frontend — Node 20.x; Node 18 hits npm/cli#4828 on the tailwind oxide binary
cd frontend && npm run dev

# regenerate the SDK (backend must be up)
cd frontend && npm run hey_api
```

`make install` / `make tests` / `make format` / `make lint` cover the Python side.

---

# Current status

**Working and verified.** Engine, persistence, state builder, the canonical graph service (Hessian
tensor contraction verified to ~1.8e-07 relative residual), the API surface, Celery operations with
triggers and the approval gate, ScillionNet's three variants, the agent, the master model graph's
three views. `npx tsc --noEmit` is clean; `next build` compiles all 15 routes; the backend imports
clean.

**Built but not verified on a real device.** The entire mobile and tablet interaction layer of the
master graph — gestures, double-tap orbit, level-of-detail, card dragging — is verified by types and
by reasoning over the code only. **No physical device or emulator has touched it.**

**Committed but not wired.** The Prometheus C++ port has no build step, no test, and no runtime
caller.

---

# TODO — fundamental first

## Tier 0 — Foundations (do before anything else builds on them)

1. **Delete the stale duplicates, and commit the deletions.**
   - `backend/models/crud/simulation 2.py` — a literal duplicate; already deleted from the working
     tree but the deletion is **uncommitted**, so it is still in `HEAD`.
   - `backend/backend/visualizer.py` (71 lines) — imported by nothing.
   - `backend/services/agent/prometheus/llm.py` — a standalone transformer-from-scratch experiment,
     imported by nothing including `m.py`.
   - `backend/utils/utils.py` — 7 bytes, empty.
2. **Resolve the four-way graph-component overlap in the frontend.** `master-model-graph.tsx` (4712)
   describes itself in a comment as the *"mastered clone"* of `simulation-influence-graph.tsx`
   (1071); `model-structure-graph.tsx` (606) renders structure too; `causal-field.tsx` (324) is
   decorative only and is fine. All three real ones are mounted in different places today. Decide
   one owner for "render a model's structure" and reduce to it. **This is the single largest source
   of the duplication problem in the repo.**
3. **Rename the `attach_graph` request field.** It means "attach the canonical graph to the
   response" and collides with the engine's memory-retention flag of the same name. Call it
   `include_graph`. Touches the schema, the router, the SDK and the frontend call sites.

## Tier 1 — Structural integrity

4. **Split `master-model-graph.tsx`.** 4712 lines in one file is where the TDZ ordering bugs came
   from (`trendOf`, then `resolves` — both were memos reading a `const` declared below them, invisible
   to `tsc` because the read sat inside a callback). Extract: projection/geometry, the three view
   layouts, interaction handling, and the panel chrome.
5. **Verify mobile on real devices.** iOS Safari and Android Chrome, phone and tablet. Everything in
   Part 10's mobile paragraph is currently unverified.
6. **Add a regression test for the index-0 convention.** `history[name][0]` is the present. It has
   been read from the wrong end once already, in the UI.
7. **Wire or remove the Prometheus C++ port.** 2285 lines currently committed with no build, no
   test, no caller. Either add the CMake step to the build and a smoke test, or move it to a branch.

## Tier 2 — Correctness and coverage

8. **Test coverage for the graph service.** The Hessian contraction invariant is verified by hand
   today; make it a test. Cover the budget path (partial coverage declared in `meta`) and the
   what-if omissions.
9. **Test coverage for `state_builder`.** Circular dependencies, dangling references, name-collision
   rewriting (`cost` inside `cost_of_goods`), Unicode whitespace.
10. **Audit the `simulate` endpoint's gradient block.** The stateless `backprop` loop swallows every
    exception with a bare `except Exception: pass`. Decide what failure there actually means and
    either handle it or let it surface.
11. **Cache eviction is FIFO, not LRU.** `_cache_put` drops the oldest inserted entry, so a
    frequently reused base run can be evicted by a burst of one-off models. Fine at 64 entries;
    revisit if models get bigger.

## Tier 3 — Product

12. Calibration → agent loop: let the agent act on drift directly.
13. Blueprint coverage for the newer model shapes.
14. Export: the graph object is rich enough to drive a real report, not just standalone HTML.

## Tier 4 — Infrastructure

15. CI: `tsc --noEmit`, `next build`, `pytest`, and an SDK-drift check that fails when
    `openapi.json` no longer matches the committed client.
16. Alembic has 50 migrations including a `merge_heads` — squash before the count doubles.
