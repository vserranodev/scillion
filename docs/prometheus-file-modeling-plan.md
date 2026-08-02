# Prometheus × Files — Build, Verify & Audit models from what the user already knows

**Working name:** *Source mode* (a file-anchored environment Prometheus operates in).

The killer feature. The user drops in a spreadsheet/CSV they **already understand**, and Prometheus
builds a live Scillion model from it — then *proves* the build by re-running it and diffing against the
file's own values. The file the user already trusts becomes the **answer key**, so they can judge
Prometheus at a glance. This is our **auditability + velocity + trust** moat in one motion.

---

## North star (the only success criterion)

> **A user uploads a spreadsheet they know cold, and within minutes has a live model they can*
> *immediately trust — because they can see, cell-by-cell, that it reproduces the file — all without
> blocking their work, and with Prometheus asking for their judgment only when it actually matters.**

Test: sit a quant/advisor in front of it. Upload their Excel → keep working → get a notification →
open the review → in seconds they say *"yes, that's my model, and the numbers match."* If they must
babysit it, or can't tell whether the model matches the file → it failed.

---

## Why this is the wedge (not just a feature)

- **Zero re-declaration.** The user does not learn our paradigm. They hand us the artifact they already
  live in (Excel / CSV / BI export). Prometheus does the mapping. (See `prometheus-file-modeling` is the
  concrete expression of the "minimize the mapping effort" thesis.)
- **The file is ground truth with an answer key.** A spreadsheet already contains the *computed values*.
  So we can **auto-verify** the built model by simulating it and comparing to the file — provable
  correctness, not hopeful correctness. No other model type hands you the answers.
- **Judgeable = trustable.** The user evaluates Prometheus against something they already know. That is
  the cheapest, highest-trust way to adopt an AI modeler.
- **Auditability = sellable.** File provenance + verified diffs = lineage a regulated buyer needs.

---

## Core concept: two ground truths, one clear relationship

At any moment there are two things that can be "the truth", and the UI must always make clear **which is
which and whether they agree**:

- **The FILE** — ground truth for *building* and for *spot-checking* ("does the model reproduce what the
  spreadsheet says?").
- **The MODEL** — ground truth for *simulation/projection* once built and possibly edited by the user.

The relationship between a file and the model it built is a small **state machine** (below). The whole
UX is about making that state machine obvious and every transition intuitive.

### File ↔ model status (the edge cases, made explicit)

| Status | Meaning | Primary user action |
|---|---|---|
| `attached` | File uploaded & attached, **not built yet** | Build from file |
| `building` | Prometheus is building (async, background) | Watch / keep working |
| `needs_review` | Built, but Prometheus wants a decision (ReAct checkpoint) | Approve / adjust / reject |
| `verified` | Built **and** model outputs match the file's values within tolerance | Use it / contrast |
| `diverged` | Model was **edited after build** → no longer matches the source file | Re-verify · re-sync · keep |
| `stale` | A **newer file** was attached but the model wasn't rebuilt from it yet | Rebuild to update · diff |
| `failed` | Build/verify failed | Inspect · retry · manual |

Key intuitions this must support:
- Upload a file **without** rebuilding (just attach / keep for reference).
- Build / **rebuild to update** from a newer file, and **diff** old-model vs new-model.
- **Revert to file** (rebuild the model to match the source again after edits).
- **Contrast** a *simulation result* against a *value in the file* (file as spot-check), independent of
  build status.
- The model is **dynamic**: editing it after a build is expected → we detect drift, we never silently
  overwrite the user's edits.

---

## "Source mode" — a capability graph Prometheus traverses (not a one-shot, not a fixed algorithm)

"Source mode" is a bounded agentic environment Prometheus (or a focused sub-agent) operates in. It is
literally a **graph/tree of capability nodes** — read · extract · propose-mapping · build · discover-
dynamics · simulate-and-diff · calibrate · contrast · request-approval — that the agent **traverses
adaptively per file**. This aligns with the existing **LangGraph `create_react_agent` + `interrupt()`**
the app already uses. The loop is classic ReAct, **asynchronous and non-blocking** — like Claude Code:
it thinks, reads data, applies functions, builds, verifies, and **notifies the user only when it needs
them**.

```
attach file ──▶ [background job spawned]
   └─▶ Prometheus traverses the Source-mode graph (ReAct):
        read_spreadsheet   → understand structure (cells, formulas, ranges, tables)
        choose approach    → structural (formulas→ops) · dynamics-from-data · hybrid · custom
        build              → create engine primitives (USER'S names)
        simulate_and_diff  → run model, compare to the file's own values   ◀── ALWAYS
        ├─ matches within tolerance ─────────▶ status: verified · notify "ready to review"
        ├─ diverges ─────────────────────────▶ iterate (re-map / adjust / calibrate) ↺
        └─ needs a human decision ───────────▶ emit checkpoint · notify · PAUSE
                                                (user approves/adjusts async → resume)
```

- **Non-blocking:** the user keeps working anywhere in the app. Progress + "needs you" arrive as
  checkpoints/notifications (reuse the existing notification system).
- **Human-in-the-loop only when it matters:** ambiguous mappings, destructive rebuilds, or low-confidence
  verifications become approval checkpoints — not every step.
- **Sub-agents:** heavy branches (parse a 20-sheet workbook, discover dynamics, calibrate) fan out to
  focused sub-agents; Prometheus orchestrates and reports.

### The two hard requirements — why the *agent*, not an algorithm, is the backbone

1. **Flexibility.** The engine must adapt to *whatever* the user brings — irregular time steps, mixed
   structure + data, formulas, partial models — never forcing the input into one rigid format.
   **Prometheus decides *how* to model, case by case.**
2. **Contrastability.** Whatever approach it takes, the result is **verified against the file**
   (`simulate_and_diff` / R²-style contrast). An unverifiable build is surfaced as such, never trusted.

These two are exactly what a single fixed algorithm can't give. **So the backbone is Prometheus + the
contrast loop — the algorithm never drives the pipeline.**

Crucially, the build **does not require formulas**. If a cell carries a formula, Prometheus maps it to an
operation; if a column is **only values**, Prometheus **infers/constructs the operation from the data**
itself (how it evolves, relationships to other columns) — using its own reasoning, *no formulas and no
SINDy required*. **That inference is the whole point.**

### The verbs are emergent — Source mode is a *toolset*, not one tool per verb

**analyze · explore · compare · modify · build** are **not** hardcoded tools. They are behaviours
Prometheus expresses by combining a few **new file primitives** with its **existing** toolset:

| Verb | How it resolves (reuse-first) |
|---|---|
| explore / analyze | agent reasoning over `read_spreadsheet` / `extract_*` (new) — no "analyze" tool |
| build | agent's existing write tools (`create_parameter`, …) + `read_spreadsheet` |
| modify | existing write tools (`update_parameter`, …) + `calibrate`, pointed at the file |
| compare / contrast | `simulate_and_diff` / `contrast` (new) — model↔file, sim↔file, file↔file |

So the **only genuinely new primitives** are **(a) file access** (`read_spreadsheet`, `extract_*`) and
**(b) contrast** (`simulate_and_diff`). Wire those + the file context into the agent, and every verb
emerges. `discover_patterns` (reworked, below) is one *optional* helper node — never a requirement.

### `discover_patterns` gets reworked OFF SINDy, and becomes one node in the graph

We already ship a "build model from data" endpoint — **`/patterns/discover_patterns`** — but it currently
**hard-depends on SINDy** (`backend.engine.Patterns.fit_sindy` + `PolynomialLibrary` + `STLSQ`), which
demands rigid assumptions (one row = one step, uniform dt, polynomial-friendly dynamics). We will:

- **Reuse its useful machinery** — data→params, equation→operation, param creation, the `source=` checkpoint —
- but **rework the internals to NOT depend on SINDy**, using other / our-own tools so it's flexible, and
- **demote it to one node/branch** of the Source-mode graph that Prometheus calls **only when the data
  suits dynamics discovery**. It stops being a standalone algorithm; it becomes a capability the agent
  may (or may not) traverse.

---

## Prometheus's toolset (what makes him a beast here)

Deterministic tools do the parsing and the math; the LLM does the *mapping and judgment*.

**Read / extract (deterministic):**
- `read_spreadsheet(file_id)` → structured dump: per sheet, every cell's **value AND formula**, named
  ranges, detected tables, data types. (openpyxl / pandas — the LLM reads structure, never raw bytes.)
- `extract_series(file_id, range)` / `extract_table(...)` → pull a range as a time series / table.
- `evaluate_formula(expr, context)` → sanity-check a single computation.

**Build / model — nodes the agent picks among (reuse existing write tools):**
- create/update **params** (stateful / stateless), **operations**, constraints — Prometheus already
  authors models; here it authors *from extracted structure, using the user's names*.
- `discover_patterns(data, …)` — **reworked off SINDy** (see above): a node the agent calls *only when
  the data suits dynamics discovery*. Reuses the existing param-creation machinery, not the algorithm.

**Verify & fit (the trust core):**
- `simulate_and_diff(state_id, file_id, mapping)` → run the built model and return **per-cell / per-series
  divergence** vs the file's known values (max diff, % cells matched, worst offenders).
- `calibrate_to_file(state_id, file_id)` → fit params so the model reproduces the file (reuse the
  existing calibration engine — file rows become observations).
- `contrast(state_id | simulation_id, file_id, targets)` → compare a model/sim result against file values
  on demand (spot-check), returning an aligned diff.

**Human-in-the-loop:**
- `request_approval(question, proposal, diff?)` → emits a checkpoint + notification, pauses that branch
  until the user responds. (Reuses the action-proposal/approval pattern already in the app.)

---

## Data model & provenance (the audit layer)

**Grounded against the codebase:** `State` has **no generic `settings`/`config` JSONB** — its JSONB
columns are specific-purpose (`dimensionality`, `constraints`, `labels`, `axis_labels`,
`dimension_deviations`). And the established convention for entities with a lifecycle is a **dedicated
related table** (`Simulation`, `Calibration`, `PredictiveModel`, `Optimization` all relate off `State`).
So source files get their **own table** — *not* a JSONB blob on the state.

### New model: `SourceFile` (dedicated table — **requires a migration**)

Files are attached to a model (state); **bytes live outside the DB**. Storage path is a **configurable
dir** `settings.SOURCE_FILES_DIRECTORY` (default `/source_files_directory`), backed by a **persistent
docker-compose volume** mounted there. Mirrors the `predictive_models` / `calibrations` pattern.

```python
class SourceFile(Base):                    # models/source_file.py
    id            = Column(Integer, primary_key=True)
    state_id      = Column(Integer, ForeignKey("states.id"), nullable=False)
    user_id       = Column(Integer, ForeignKey("users.id"), nullable=False)
    filename      = Column(String(255), nullable=False)
    kind          = Column(String(16), nullable=False)      # "excel" | "csv"
    storage_path  = Column(String(512), nullable=True)      # pointer under SOURCE_FILES_DIRECTORY;
                                                            # null once bytes are PURGED (superseded) — row kept for lineage
    checksum      = Column(String(64), nullable=False)      # sha256 — dedupe / integrity / "same file?"
    size_bytes    = Column(Integer, nullable=True)
    status        = Column(String(20), nullable=False, default="attached")
                    # attached | building | needs_review | verified | diverged | stale | failed
    is_reference  = Column(Boolean, default=False)          # user-pinned ground truth for contrasts
    superseded_at = Column(DateTime(timezone=True), nullable=True)   # null = CURRENT/active; set when swapped out
    built_at      = Column(DateTime(timezone=True), nullable=True)   # null = attached, not built
    build_session = Column(String, nullable=True)           # Prometheus run/thread that built it
    verification  = Column(JSONB, nullable=True)            # {cells_checked, matched, max_rel_diff, r2, …}
    mapping       = Column(JSONB, nullable=True)            # accepted cell→primitive / approach mapping (reproducible rebuild)
    error         = Column(Text, nullable=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())

# State gets:  source_files = relationship("SourceFile", back_populates="state", cascade="all, delete-orphan")
```

`status` is the file↔model state machine from above (single source of truth for the UI badge).

### Lifecycle: **max 3 current files, swap don't delete, permanent timeline**

- A user keeps **at most 3 *current* (active) source files** — `superseded_at IS NULL` — configurable via
  `settings.MAX_ACTIVE_SOURCE_FILES` (default 3). Enforced in the CRUD/router, **per user**.
- Files are **interchangeable/editable, not deletable**: replacing one **supersedes** the old row
  (`superseded_at = now`), **purges its bytes** (delete the file, `storage_path = null`), and inserts a
  **new** row. The user swaps a slot; they never accumulate junk or lose the record.
- **The row is kept forever** after the bytes are gone → a **permanent audit timeline**: which file was
  active when, its checksum, what it built, and to what verification tolerance. Lineage survives; only the
  raw bytes are reclaimed. ("We keep the reference that it was there, even if we no longer store it.")
- The UI shows the **current** set (≤3) plus a **history/timeline** of superseded entries.

This buys the three things that matter:
- **Rebuild from an updated file** → attach `portfolio_Q4.xlsx`, agent re-imports; because the accepted
  `mapping`/approach is stored, we can **diff Q3-build vs Q4-build** ("what changed"). Clients love this.
- **Audit trail** → "this model came from *this* file, on *this* date, verified to 0.04% of source."
- **Reproducibility** → file + stored `mapping` make a rebuild deterministic and inspectable.

**Migration:** one Alembic revision creating `source_files` + the `State.source_files` relationship. (The
earlier "no migration / JSONB" note was wrong — corrected here.)

*(Optional later: a `model_builds` history table for full multi-version lineage; the `SourceFile` row +
`mapping` is enough for v1.)*

---

## Verification & contrast (what the user sees to trust it)

The diff is the product surface where trust is won:

- **Build verification report:** side-by-side **file value vs model value** per mapped cell/series, with
  mismatches highlighted, a headline "% matched / max divergence", and jump-to-worst-offender.
- **Spot-check / contrast view:** pick a **simulation result** (or projected outcome) and a **file
  cell/range** → aligned comparison. File as the check on a live run.
- **File-vs-file diff:** Q3 vs Q4 upload → what inputs changed.
- **Drift view:** current model vs *model-as-built-from-file* → what the user edited since build.

Everything reuses the sparkline/units/number-formatting machinery already in the app.

---

## Frontend UX

- **No "mode" to activate.** Prometheus **always** has the `list_file_sources` / `read_spreadsheet` tools.
  "Source mode" is simply **attaching one or more file sources as context to a normal chat** — the UX is
  a regular Prometheus chat, only the trigger (a file in context) differs. The chat is **marked** with the
  attached file(s); Prometheus reads them via the tools it already has. No separate view, **no subagent**
  (each chat is already an independent Prometheus instance — one chat never blocks another; true detached/
  fire-and-forget background is Phase 3, and not needed for this).
- **Attach control:** a small **"📎 attach file sources"** button in the chat → pick 1–`MAX_ACTIVE` of the
  model's current files → chips above the input + the selected files injected as context on send.
- **Entry points:** an **icon-only button in the model page's action row** (`dashboard/[stateId]`, next to
  Model graph · Playground · Calibration) opens the "File sources" modal; the modal's **Build** button is a
  *shortcut* that opens a chat with that file pre-attached + a build intent.
- **"File sources" modal** (opened by that button): a **minimal row of slots** — up to `MAX_ACTIVE_
  SOURCE_FILES` (3) **current** files, each a compact card with a **status badge** (from the state
  machine), size/date, `is_reference` ★ pin, and actions (*Replace* (swap) · *Detach*; *Build · Verify ·
  Diff · Contrast · Revert* arrive in later phases). Empty slots are **drop / + Add** targets. A
  collapsible **History (timeline)** below shows superseded files (audit trail).
- **Attach → checkpoint:** every upload emits a **`source_file_added`** checkpoint on that model, so it
  shows in the model's checkpoint feed and is **filterable** (a badge, like `source_synced`).
- **Non-blocking build:** kicking off a build shows a toast + a **notification**; the user keeps working;
  a notification arrives when it's **verified** or **needs review**.
- **Review/approval:** Prometheus's proposed mapping + the verification diff; **approve / adjust /
  reject** (the ReAct checkpoint UI). Same muscle as the existing action-approval flow.
- **Model sync badge:** a persistent, glanceable indicator on the model — *"in sync with portfolio_Q3
  ✓"*, *"modified since build"*, *"newer file pending"* — so the user always knows the file↔model truth.

---

## Reuse (verified against the codebase — we already have most of the plumbing)

- **Prometheus / LangGraph agent** (`services/agent/agent.py`, `create_react_agent` + `interrupt()`/
  `Command`) → add Source-mode nodes/tools onto the existing ReAct graph; the interrupt/resume path is
  **already** how human-in-the-loop works (the `confirmed_ids` flow).
- **`patterns` / SINDy machinery** (`api/routers/patterns.py`, `backend.engine.Patterns`) → reuse the
  data→params / equation→operation / param-creation path, **but rework `discover_patterns` off SINDy**
  and expose it as a graph node (see above).
- **Calibration** (`_tool_run_calibration` / `_tool_apply_calibration` + `models/crud/calibration.py`) →
  `calibrate_to_file` (file rows = observations).
- **Notifications & checkpoints** (`NotificationEvent` enum + `_write_notification`) → add
  **`source_file_added`** (emitted on attach → filterable checkpoint) and the build events
  (`model_build_started` · `model_build_needs_review` · `model_build_completed` · `model_build_failed`).
- **Simulation + influence graph** → verification (`simulate_and_diff`) and, later, "what drives the
  divergence" attribution.
- **File upload** → `python-multipart` + `pandas` are already installed. **Add `openpyxl`** for
  reading cell **formulas** (pandas reads values only).

### Async architecture — grounded in the current Celery usage (operations)

Today Celery runs **operations**: `services/operations/celery_app.py` (`Celery("operations", broker/
backend=REDIS_URL, include=[…])` + a 5-min `reconcile` beat). Tasks are **sync functions decorated
`@celery.task(name="operations.simulation.run", bind=True, max_retries=3)`, take an ID, open their own
DB session, do the work, write notifications, and self-reschedule via `apply_async(args=[id], eta=…)`.**
We copy that pattern:

- **New task module** `services/agent/model_build.py` (added to `celery_app` `include`) with
  `@celery.task(name="agent.model_build.run")` → takes `source_file_id`, opens a session, runs the
  Source-mode agent (wrap the async graph with `asyncio.run`, as the ops tasks do), updates
  `SourceFile.status`, emits notifications.
- **Dispatch** from the build endpoint: `model_build.apply_async(args=[source_file_id])`. Non-blocking by
  construction — the HTTP request returns immediately.
- **Durable interrupts (the real new work):** the graph today uses `MemorySaver` (in-memory → lost on
  restart). For a background job the user can leave and come back to, swap in a **persistent LangGraph
  checkpointer (Postgres)** keyed by a build thread_id, so an `interrupt()` (needs-review) survives, and
  a **resume endpoint** continues it with `Command(resume=…)` (optionally in another task).
- **Safety net:** an optional `reconcile`-style beat can re-poll builds stuck in `building`.

---

## Build phases (each shippable, each testable against the north star)

0. **Attach & store** — `SourceFile` model + **Alembic migration** + `State.source_files` relationship;
   config (`SOURCE_FILES_DIRECTORY=/source_files_directory` + docker volume, `MAX_ACTIVE_SOURCE_FILES=3`);
   upload endpoint (`UploadFile`, `python-multipart`) storing bytes under the dir; **swap/supersede** logic
   (≤3 current per user, replace-purges-bytes-keeps-row); Sources panel (current set + timeline). *No agent
   yet.* (Proves storage + provenance + the lifecycle.)
1. **Source-mode toolset** — add **`openpyxl`**; the **file-access primitives** `read_spreadsheet` /
   `extract_*` (pandas for values/CSV, openpyxl for formulas) registered on the agent; **wire the model's
   file sources into the agent's context** so Prometheus can read them. With these + its existing
   write/calibrate/simulate tools, every verb (analyze/explore/build/modify) emerges — the **"Build"**
   button just fires a build intent (Celery, `agent.model_build.run`, copying the ops pattern). Build maps
   formulas *and infers operations from values when none exist*. (`discover_patterns` off-SINDy and the
   `contrast` primitive land here or 1b as helpers.) Result = a proposed model. (Proves the mapping.)
2. **Verify loop** — `simulate_and_diff` vs the file + the **verification report UI**. Status → `verified`
   / `needs_review`. (Proves trust — the answer-key check.)
3. **Non-blocking orchestration** — durable background build: **persistent LangGraph checkpointer
   (Postgres)** + resume endpoint (`Command(resume=…)`) + notifications/approval checkpoints. The user is
   never blocked and is pulled in only when needed. (Proves the Claude-Code-style flow.)
4. **Contrast & drift** — spot-check (sim vs file), file-vs-file diff, model-drift view, sync badge.
   (Proves the "both file and model as ground truth" duality.)
5. **Rebuild / update / calibrate** — rebuild-to-update from a newer file with old-vs-new model diff,
   revert-to-file, and `calibrate_to_file`. (Proves the dynamic lifecycle.)

Ship 0→1→2 before the rest; re-run the trust test after each.

---

## Non-goals / guardrails (v1)

- ❌ **No encryption / tenant-isolation yet** — too early; the user anonymizes. Revisit for enterprise.
- ❌ Don't put file **bytes** in the DB (metadata + pointer only). *(But `SourceFile` **is** a real table
  → it needs a migration; "no migration" was wrong.)*
- ❌ **Don't hard-depend on any single algorithm** (SINDy included). The backbone is Prometheus + the
  contrast loop; algorithms/`discover_patterns` are optional nodes the agent may traverse.
- ❌ Don't **block** the user's main path — every build/verify is async with notifications.
- ❌ Don't **overwrite** user edits silently — detect `diverged`, offer re-sync, never auto-clobber.
- ❌ Don't rename the user's variables — the model speaks **their** vocabulary.
- ❌ Don't **hard-delete** a file's history — **max 3 current** files per user
  (`MAX_ACTIVE_SOURCE_FILES`); replacing **supersedes + purges bytes** but **keeps the row** as permanent
  lineage/timeline.
- ✅ Start with **clean spreadsheets**; expand parsing coverage over time (the mapping accuracy compounds
  into the moat).
- ✅ Every build carries a **verification result** — an unverifiable build is surfaced as such, never
  presented as trustworthy.

---

## Evaluation checklist (per phase)

- [ ] A user uploads a file and keeps working — the build never blocks them.
- [ ] They get a notification, open the review, and can tell **in seconds** whether the model matches the
      file (cell-level diff, clear % match).
- [ ] Prometheus asks for a decision **only** when genuinely ambiguous/destructive.
- [ ] The model↔file status is **always** glanceable and correct through edits, re-uploads, and rebuilds.
- [ ] A simulation result can be contrasted against a file value on demand.
- [ ] Provenance is inspectable: which file, when, verified to what tolerance.
