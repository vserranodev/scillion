# Prometheus Agentic Actions — Plan

## North star
Make Actions **agentic**. Today an Action is a pre-configured **outbound HTTP call** attached to
an operation, fired when a trigger fires. We add a second **kind** of Action whose effect is a
**prompt to Prometheus**: when the trigger fires, we run the agent with that prompt and it does the
work using the tools it already has.

More intuitive for the user (describe intent, not wire an HTTP body) and more powerful (Prometheus
gains a place to act on its own), while staying safe because **the tools it is allowed to use are
the security boundary** — and we curate that list from tools that already exist.

## Hard constraints (from the user)
- **No new infrastructure, no new tools.** Reuse `_ALL_REACT_TOOLS` — the tools Prometheus already
  has. The autonomous set is just a **curated allow-list of existing tool names**, marked by a
  convention (an `_action` suffix / explicit list). We grow it from the existing set, at the user's
  pace.
- **Autonomous = no human present.** A trigger fires with nobody to confirm, so the allow-list
  **excludes human-in-the-loop tools** (`propose_changes`) and anything destructive. Safety is not a
  new mechanism — it is simply which existing tools are in the list.
- Reuse everything else: `OperationAction`, `trigger_condition`, Celery execution, the kill-switch,
  `{{param}}` substitution.

## Design (all reuse) — as built

### Key realisation
Current actions do NOT fire by themselves: when a `trigger_condition` is met during an operation
run, `_evaluate_action_triggers` sets the action to `pending_approval`; the user approves it in the
Checkpoints panel; only then does `execute_action` run. So a prometheus action inherits a **human
approval gate on launching the run** for free — no trigger changes needed. Inside the run, the
tools it has are the boundary.

### Backend
1. **Action kind discriminator.** `ActionConfig` (stored in `OperationAction.config`, JSONB — no
   migration) gains `kind: "standard" | "prometheus"` (default `"standard"`, backward compatible)
   and `prompt: str | None`. For prometheus: `config = { kind: "prometheus", prompt }`.
2. **No denylist — full tools.** The action agent (`run_agent_action`) reuses the SAME
   `_ALL_REACT_TOOLS`, no checkpointer. The only tool that needs a human is `propose_changes`
   (the only `interrupt()`); in autonomous mode it **applies directly** instead of interrupting —
   `_tool_propose_changes` checks `cfg.get("autonomous")`. Safety = the approval gate on the run +
   the tools available.
3. **Execution branch.** In `execute_action` (`services/operations/actions.py`): if
   `config.kind == "prometheus"`, `_execute_prometheus_action` substitutes `{{param}}` in the prompt
   (from `trigger_snapshot`) and calls `run_agent_action`, storing the result in `response_body`.
   Kill-switch still applies.

### Frontend
4. **Action modal.** A tab bar `HTTP call | Prometheus`; the Prometheus tab shows a prompt textarea
   (HTTP fields + Test step hidden, Save is direct). Name/Description/Trigger are shared. Needs SDK
   regen so `ActionConfig` carries `kind`/`prompt`.

### Deferred
- `create_action` (agent write tool) accepting the `prometheus` kind so Prometheus can propose one
  from chat (next slice).

### Trigger
Reuse the existing trigger machinery (`trigger_condition` and whatever the system already supports).
No special new trigger for this kind.

## First testable slice (harmless)
- `kind` discriminator in the config schema (backward compatible).
- Execution branch that runs the agent with a **minimal** allow-list (2–3 existing read tools).
- Modal toggle + prompt field.
- Trigger reused as-is.
Then add more existing tools to the allow-list incrementally.

## Open detail
Naming of the `_action`-suffixed allow-list must not collide with the existing HTTP-actions tools
(`create_action`, `propose_action`, `get_actions`). Settle the exact convention at implementation.