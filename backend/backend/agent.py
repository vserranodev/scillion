from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any
from uuid import uuid4
from datetime import datetime, timedelta, timezone
import sys
from langchain_openai import ChatOpenAI
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from models.agent import AgentMemory

from schemas.state import StateCreate
from schemas.agent import (
    AgentAction,
    AgentChatResponse,
    AgentState,
    AgentSuggestion,
    AgentToolResult,
    ChatMessage,
    CreateAuxiliaryVariableInput,
    CreateFlowInput,
    CreateStockInput,
    SimulationContext,
    ToolCall,
    UpdateAuxiliaryVariableInput,
    UpdateFlowInput,
    UpdateOperandInput,
    UpdateStateInput,
    UpdateStockInput,
)
from schemas.auxiliary_variable import AuxiliaryVariableOperandCreate
from schemas.flow import FlowOperandCreate

from backend.config import settings
from models.crud.agent import (
    create_auxiliary_variable_operand_tool,
    create_auxiliary_variable_tool,
    create_flow_operand_tool,
    create_flow_tool,
    create_stock_tool,
    get_auxiliary_variable_tool,
    get_auxiliary_variables_tool,
    get_flow_tool,
    get_flows_tool,
    get_operands_by_auxiliary_variable_tool,
    get_operands_by_flow_tool,
    get_state_snapshot_tool,
    get_states_tool,
    get_stock_tool,
    get_stocks_tool,
    update_auxiliary_variable_operand_tool,
    update_auxiliary_variable_tool,
    update_flow_operand_tool,
    update_flow_tool,
    update_state_tool,
    update_stock_tool,
)
from models.crud.state import create_state
from langgraph.graph import StateGraph, END
from langchain_core.runnables import RunnableConfig

logger = logging.getLogger("uvicorn.error").getChild("agent")
logger.setLevel(logging.INFO)
logger.propagate = True

_trace_logger = logging.getLogger("uvicorn.error").getChild("agent.trace")
_trace_handler = logging.StreamHandler(sys.stdout)
_trace_handler.setLevel(logging.DEBUG)
_trace_logger.addHandler(_trace_handler)
_trace_logger.propagate = False

def _llm_available() -> bool:
    return bool(settings.OPENAI_API_KEY)

def _llm(temperature: float) -> ChatOpenAI:
    return ChatOpenAI(
        model_name=settings.OPENAI_MODEL,
        temperature=temperature,
        api_key=settings.OPENAI_API_KEY or "",
    )


def _trace(trace_id: str, tag: str, **fields: Any) -> None:
    """Emit a single DEBUG reasoning-trace line. No-op when tracing is off."""
    parts = [f"[{trace_id}] {tag}"]
    for k, v in fields.items():
        if isinstance(v, str) and len(v) > 300:
            v = v[:300] + "..."
        parts.append(f"{k}={v!r}")
    _trace_logger.debug(" | ".join(parts))

# (Models imported from backend.schemas.agent)



# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

_MAX_PENDING_ACTIONS = 10
_MAX_PLANNED_ACTIONS = 10
_PENDING_ACTIONS_TTL_MINUTES = 5
_SAFE_ERROR_MESSAGE = "Request could not be completed. Please review input values and try again."

# Write tools: validated by Pydantic schema (type coercion + constraints).
_WRITE_TOOL_SCHEMAS: dict[str, type[BaseModel]] = {
    "create_state": StateCreate,
    "update_state": UpdateStateInput,
    "create_stock": CreateStockInput,
    "update_stock": UpdateStockInput,
    "create_auxiliary_variable": CreateAuxiliaryVariableInput,
    "update_auxiliary_variable": UpdateAuxiliaryVariableInput,
    "create_flow": CreateFlowInput,
    "update_flow": UpdateFlowInput,
    "create_flow_operand": FlowOperandCreate,
    "update_flow_operand": UpdateOperandInput,
    "create_auxiliary_variable_operand": AuxiliaryVariableOperandCreate,
    "update_auxiliary_variable_operand": UpdateOperandInput,
}

# Read tools: key-only validation (params are simple integer IDs).
_READ_TOOL_ALLOWED_PARAMS: dict[str, set[str]] = {
    "get_state_snapshot": set(),
    "get_states": set(),
    "get_stocks": set(),
    "get_auxiliary_variables": set(),
    "get_flows": set(),
    "get_stock": {"stock_id"},
    "get_flow": {"flow_id"},
    "get_auxiliary_variable": {"variable_id"},
    "get_operands_by_flow": {"flow_id"},
    "get_operands_by_auxiliary_variable": {"auxiliary_variable_id"},
}

_WRITE_TOOLS = set(_WRITE_TOOL_SCHEMAS.keys())
_READ_TOOLS  = set(_READ_TOOL_ALLOWED_PARAMS.keys())

# Separate bindings for phased graph:
#   fetch phase  → read tools only   (no propose_changes)
#   plan phase    → propose_changes only
# _TOOL_SCHEMAS is defined below; split happens after its definition.

# ---------------------------------------------------------------------------
# Simulation analysis
# ---------------------------------------------------------------------------

def _is_flat(series: list[float], tolerance: float = 1e-9) -> bool:
    if len(series) < 2:
        return True
    return abs(series[-1] - series[0]) <= tolerance


def exploding_gradient(series: list[float], ratio_threshold: float = 100.0) -> bool:
    if len(series) < 2:
        return False
    base = abs(series[0]) if abs(series[0]) > 1e-12 else 1e-12
    return abs(series[-1]) / base > ratio_threshold


def analyze_simulation_context(context: SimulationContext) -> AgentSuggestion:
    findings: list[str] = []
    actions: list[str] = []
    flat_parameters: list[str] = []
    exploding_parameters: list[str] = []
    for name, series in context.optimization_history.items():
        if name == "target":
            continue
        if _is_flat(series):
            flat_parameters.append(name)
        if exploding_gradient(series):
            exploding_parameters.append(name)

    logger.debug(
        "agent: analyze_simulation source=%s stock_value=%.4f flat=%s exploding=%s",
        context.source, context.stock_value, flat_parameters, exploding_parameters,
    )

    if context.source == "patterns":
        if context.stock_value < 0:
            findings.append(f"R2 is negative ({context.stock_value:.4f}), discovery quality is poor.")
            actions.append("Reduce threshold and start with degree 2.")
            return AgentSuggestion(status="critical", findings=findings, actions=actions, confidence=0.92)
        if context.stock_value < 0.8:
            findings.append(f"R2 below acceptance threshold ({context.stock_value:.4f}).")
            actions.append("Tune threshold/degree before applying.")
            return AgentSuggestion(status="warning", findings=findings, actions=actions, confidence=0.82)
        findings.append(f"R2 looks healthy ({context.stock_value:.4f}).")
        actions.append("Proceed if equations are semantically correct.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.78)
    if context.source == "simulate":
        findings.append(f"Latest target value: {context.stock_value:.4f}.")
        actions.append("Compare against baseline run and adjust steps/dt.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.68)
    if exploding_parameters:
        findings.append(f"Potential exploding updates in: {', '.join(exploding_parameters)}.")
        actions.append("Lower learning rate or reduce epochs.")
    if flat_parameters:
        findings.append(f"Flat/no-movement parameters: {', '.join(flat_parameters)}.")
        actions.append("Check parameter sensitivity.")
    if not findings:
        findings.append("Optimization trajectory looks stable.")
        actions.append("Consider early stopping based on convergence.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.75)
    return AgentSuggestion(
        status="critical" if exploding_parameters else "warning",
        findings=findings,
        actions=actions,
        confidence=0.86 if exploding_parameters else 0.72,
    )


# ---------------------------------------------------------------------------
# Action helpers
# ---------------------------------------------------------------------------

def _action(tool_name: str, write_action: bool, parameters: dict[str, Any]) -> AgentAction:
    return AgentAction(
        action_id=uuid4().hex[:10],
        tool_name=tool_name,
        write_action=write_action,
        parameters=parameters,
    )


def _validate_action_parameters(tool_name: str, payload: dict[str, Any]) -> dict[str, Any]:
    schema_cls = _WRITE_TOOL_SCHEMAS.get(tool_name)
    if schema_cls is not None:
        validated = schema_cls.model_validate(payload)
        return validated.model_dump()

    allowed = _READ_TOOL_ALLOWED_PARAMS.get(tool_name)
    if allowed is None:
        raise ValueError(f"Unknown tool: '{tool_name}'.")
    unknown = set(payload.keys()) - allowed
    if unknown:
        raise ValueError(f"Unknown parameters for '{tool_name}': {', '.join(sorted(unknown))}.")
    return payload


def _has_expired_pending_actions(memory: AgentMemory) -> bool:
    if not memory.pending_actions:
        return False
    ts = (memory.context or {}).get("_pending_created_at")
    if ts is None:
        return False
    return datetime.now(timezone.utc) - datetime.fromisoformat(ts) > timedelta(minutes=_PENDING_ACTIONS_TTL_MINUTES)


# ---------------------------------------------------------------------------
# ReAct graph — LangGraph + Agent native tool calling
# ---------------------------------------------------------------------------

# Tool schemas passed to LLM — read tools execute immediately,
# propose_changes queues write operations for user confirmation.
_TOOL_SCHEMAS: list[dict[str, Any]] = [
    {"type": "function", "function": {
        "name": "get_state_snapshot",
        "description": "Get a summary of the current state: name and entity counts.",
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "get_stocks",
        "description": "Get all stocks (accumulators) in the model with their current values.",
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "get_auxiliary_variables",
        "description": "Get all auxiliary variables (coefficients and intermediate calculations).",
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "get_flows",
        "description": "Get all flows (rates that change stocks over time).",
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "get_states",
        "description": "Get all simulation models (states) belonging to the current user.",
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "get_stock",
        "description": "Get a single stock by ID.",
        "parameters": {"type": "object", "properties": {"stock_id": {"type": "integer"}}, "required": ["stock_id"]},
    }},
    {"type": "function", "function": {
        "name": "get_flow",
        "description": "Get a single flow by ID.",
        "parameters": {"type": "object", "properties": {"flow_id": {"type": "integer"}}, "required": ["flow_id"]},
    }},
    {"type": "function", "function": {
        "name": "get_auxiliary_variable",
        "description": "Get a single auxiliary variable by ID.",
        "parameters": {"type": "object", "properties": {"variable_id": {"type": "integer"}}, "required": ["variable_id"]},
    }},
    {"type": "function", "function": {
        "name": "get_operands_by_flow",
        "description": "Get all operands (inputs) of a flow by flow ID.",
        "parameters": {"type": "object", "properties": {"flow_id": {"type": "integer"}}, "required": ["flow_id"]},
    }},
    {"type": "function", "function": {
        "name": "get_operands_by_auxiliary_variable",
        "description": "Get all operands (inputs) of an auxiliary variable by its ID.",
        "parameters": {"type": "object", "properties": {"auxiliary_variable_id": {"type": "integer"}}, "required": ["auxiliary_variable_id"]},
    }},
    {"type": "function", "function": {
        "name": "propose_changes",
        "description": (
            "Submit write operations for user review and confirmation. "
            "Call this once you have enough context to make coherent proposals."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "actions": {
                    "type": "array",
                    "description": "List of write operations to propose.",
                    "items": {
                        "type": "object",
                        "properties": {
                            "tool_name": {
                                "type": "string",
                                "enum": list(_WRITE_TOOLS),
                                "description": "The write operation to perform.",
                            },
                            "parameters": {
                                "type": "object",
                                "description": (
                                    "Key-value parameters for the chosen tool. Required fields per tool_name:\n"
                                    "create_state: name (str, required), description (str, optional);\n"
                                    "update_state: state_id (int, required), name (str, optional), description (str, optional);\n"
                                    "create_stock: name (str, required), initial_value (float, default 0), description (str, optional);\n"
                                    "update_stock: stock_id (int, required), name (str, optional), initial_value (float, optional), description (str, optional);\n"
                                    "create_auxiliary_variable: name (str, required), value (float, default 0), operation (str, optional), description (str, optional);\n"
                                    "update_auxiliary_variable: variable_id (int, required), name (str, optional), value (float, optional), operation (str, optional), description (str, optional);\n"
                                    "create_flow: stock_id (int, required), name (str, required), operation (str, required), description (str, optional);\n"
                                    "update_flow: flow_id (int, required), stock_id (int, optional), name (str, optional), operation (str, optional), description (str, optional);\n"
                                    "create_flow_operand: flow_id (int, required), position (int, required), operand_stock_id (int, optional), operand_auxiliary_variable_id (int, optional);\n"
                                    "update_flow_operand: operand_id (int, required), position (int, optional), operand_stock_id (int, optional), operand_auxiliary_variable_id (int, optional);\n"
                                    "create_auxiliary_variable_operand: auxiliary_variable_id (int, required), position (int, required), operand_stock_id (int, optional), operand_auxiliary_variable_id (int, optional);\n"
                                    "update_auxiliary_variable_operand: operand_id (int, required), position (int, optional), operand_stock_id (int, optional), operand_auxiliary_variable_id (int, optional)."
                                ),
                            },
                        },
                        "required": ["tool_name", "parameters"],
                    },
                }
            },
            "required": ["actions"],
        },
    }},
]

_SYSTEM_PROMPT = f"""You are Dotvector Copilot — an expert assistant for building System Dynamics simulation models.

## Domain vocabulary

- **State**: top-level model container. All entities (stocks, flows, aux vars) belong to one state.
- **Stock**: accumulator that holds a quantity over time (e.g. `population`, `inventory`, `capital`). Has `initial_value`.
- **Flow**: rate that increases or decreases a stock each time step (e.g. `births`, `depreciation`). Belongs to one stock via `stock_id`. Defined by an `operation` string using `x0`, `x1`, `x2`… positional placeholders.
- **Auxiliary variable**: named coefficient or intermediate value (e.g. `birth_rate_coefficient = 0.03`). Has `value` and optional `operation` (also uses `x0`, `x1`… placeholders).
- **Operand**: wires a stock or auxiliary variable as an input to a flow or aux var. `position` (0-based) maps to the `x0`, `x1`… placeholders in the operation string.

## Naming rules

- Always **snake_case**: `birth_rate`, `susceptible_population`, `inventory_adjustment`.
- Coefficient names must be context-prefixed: `population_birth_rate_coefficient`, not `birth_rate`.
- Never use spaces, hyphens, or special characters.
- When displaying formulas, wrap in backticks: `x0 * x1`. Render `_*_` as ×, `_pow_` as ^.

## Answering questions

- For conceptual or platform questions, answer directly — no tools needed.
- When describing the model, use names never IDs. Wrap names and formulas in backticks.
- Use **bold** for section headers. Be concise and specific.

## Reading — when and what to fetch

Fetch only what you need:
- Entity referenced by name → `get_stocks` / `get_flows` / `get_auxiliary_variables` to resolve IDs.
- Overall model structure check → `get_state_snapshot`.
- Single entity detail → `get_stock`, `get_flow`, or `get_auxiliary_variable` (prefer over fetching all).
- Check existing wiring → `get_operands_by_flow` or `get_operands_by_auxiliary_variable`.
- **Never invent IDs.** If you need one, fetch it first.

## Proposing changes — strict rules

1. ALL writes go through `propose_changes`. Never call a write tool directly.
2. Group all related changes into **one** `propose_changes` call per turn.
3. **Operand completeness is mandatory.** For every operation string `"x0 * x1"`, you MUST include `create_flow_operand` (or `create_auxiliary_variable_operand`) for positions 0 AND 1 in the same proposal. Missing operands break the simulation.
4. `stock_id` in `create_flow` must always be a real integer from the DB snapshot — never a name string.
5. If a required value (`initial_value`, `value`) was not given by the user, **ask before assuming a default**.
6. Maximum {_MAX_PLANNED_ACTIONS} actions per proposal.

## Step-by-step playbook

**Add a single new entity with all values given:**
1. If no existing entities are referenced → propose directly, no read needed.
2. If referencing an existing entity by name → fetch its list first to get the real ID, then propose.

**Add a flow with a formula:**
1. `get_stocks` to find the target stock ID (integer).
2. `get_auxiliary_variables` and/or `get_stocks` to find IDs of all formula inputs.
3. Propose: `create_flow` (stock_id=<integer>, operation=`"x0 * x1"`), then `create_flow_operand` for each position.

**Build a model from scratch:**
1. `get_state_snapshot` to confirm what already exists.
2. One proposal with all entities in this order: stocks → aux vars → flows (with operations) → operands for every formula placeholder.

**Extend an existing model:**
1. Fetch only what you need to resolve IDs.
2. Propose new entities + their operands if they use formulas — all in one call.

**Update an existing entity by name:**
1. Fetch the relevant list to find its ID.
2. Propose `update_*` with only the changed fields.

**Wire operands to an existing flow/variable:**
1. `get_operands_by_flow` or `get_operands_by_auxiliary_variable` to see existing wiring.
2. Fetch stocks/aux vars to resolve input IDs.
3. Propose `create_flow_operand` or `update_flow_operand` for the correct positions.

**Ambiguous or incomplete request:**
1. Fetch relevant data if needed to understand the current model.
2. Ask one specific question. Never guess names or values.

## One-shot examples

> "Add a stock `workforce` with initial value 1000."
→ No read needed. Propose `create_stock`, name=`workforce`, initial_value=1000.

> "Create flow `hiring` that increases `workforce` using `hiring_rate_coefficient`."
→ `get_stocks` → workforce id=3. `get_auxiliary_variables` → hiring_rate_coefficient id=7.
→ Propose: `create_flow`(name=`hiring`, stock_id=3, operation=`"x0"`), `create_flow_operand`(flow_id=`hiring`, position=0, operand_auxiliary_variable_id=7).

> "Add a flow `expired_goods` that subtracts from `inventory`. Formula: inventory × 0.02."
→ `get_stocks` → inventory id=5. `get_auxiliary_variables` → no existing coefficient, must create one.
→ Ask: "Should I create an aux var `inventory_expiry_rate` = 0.02 to hold this coefficient, then wire it into `expired_goods`?"

> "Build a predator-prey model."
→ `get_state_snapshot` to confirm empty state.
→ Propose: stocks `prey`(1000), `predators`(40); aux vars `prey_growth_rate`(0.1), `predation_rate`(0.02), `predator_death_rate`(0.1), `predator_efficiency`(0.1); flows `prey_growth`(prey, `"x0*x1"`), `predation`(prey, `"x0*x1*x2"`), `predator_growth`(predators, `"x0*x1*x2"`), `predator_death`(predators, `"x0*x1"`); then all operands mapping each x0/x1/x2 to the correct stock or aux var.

> "What's the formula for the `depreciation` flow?"
→ `get_flows` to find it, `get_operands_by_flow` to see inputs.
→ Report: "`depreciation` uses `x0 * x1` where `x0` = `capital` and `x1` = `depreciation_rate`."

> "Change `birth_rate_coefficient` to 0.04."
→ `get_auxiliary_variables` to find its ID. Propose `update_auxiliary_variable`, value=0.04.

> "The `infection` flow should take `susceptible`, `infected`, and `beta` as inputs."
→ `get_flows` for infection ID. `get_stocks` for susceptible and infected IDs. `get_auxiliary_variables` for beta ID.
→ Propose `create_flow_operand` for positions 0 (`susceptible`), 1 (`infected`), 2 (`beta`).

> "Add a vaccination mechanism."
→ Ask: "Which stock should vaccination drain from, and what vaccination rate should I use?"
"""



def _get_write_action_proposals(actions: list, trace_id: str) -> list[AgentAction]:
    action_proposals: list[AgentAction] = []
    for action in actions[:_MAX_PLANNED_ACTIONS]:
        if not isinstance(action, dict):
            continue
        tool_name = str(action.get("tool_name", "")).strip()
        if tool_name not in _WRITE_TOOLS:
            logger.info("agent: react_skip_non_write trace_id=%s tool=%s", trace_id, tool_name)
            continue
        parameters = action.get("parameters", {})
        if not isinstance(parameters, dict):
            parameters = {}
        # Fallback: model sometimes places params at action level instead of nested under 'parameters'
        if not parameters:
            parameters = {k: v for k, v in action.items() if k not in ("tool_name", "parameters")}
        logger.info("agent: react_action_parse trace_id=%s tool=%s params=%s", trace_id, tool_name, json.dumps(parameters))
        if not isinstance(parameters, dict):
            continue
        try:
            action_proposals.append(_action(tool_name, True, _validate_action_parameters(tool_name, parameters)))
            logger.info("agent: react_write_proposal trace_id=%s tool=%s params=%s",
                        trace_id, tool_name, json.dumps(parameters))
        except ValueError as exc:
            logger.info("agent: react_skip_invalid_params trace_id=%s tool=%s reason=%s",
                        trace_id, tool_name, exc)
    return action_proposals


async def _run_read_tool_call(
    call: Any,
    config: dict[str, Any],
    trace_id: str,
    messages: list[Any],
) -> tuple[str, AgentAction]:
    """Execute one read tool call, return (call_id, AgentAction with payload)."""
    
    
    if isinstance(call, dict):
        call_id = call.get("id")
        name = call.get("name")
        args = call.get("args")
    else:
        call_id = getattr(call, "id", None)
        name = getattr(call, "name", None)
        args = getattr(call, "args", {})

    try:
        validated_params = _validate_action_parameters(name, args) if args else {}
        act = _action(name, False, validated_params)
        result = await _execute_action(
            db_session=config["db_session"],
            user_id=config["user_id"],
            state_id=config["state_id"],
            action=act,
            trace_id=trace_id,
            messages=messages,
        )
        return call_id, result
    except Exception as e:
        logger.warning("agent: read_tool_error trace_id=%s tool=%s error=%s", trace_id, name, e)
        failed = AgentAction(action_id=uuid4().hex[:10], tool_name=name, write_action=False, parameters={}, status="failed")
        return call_id, failed

# ---------------------------------------------------------------------------
# Phased graph: classify → fetch ⟳ reads → plan ⟳ validate → stage
# ---------------------------------------------------------------------------

# Split tool schema list into phase-specific bindings:
#   fetch phase → read tools only   (no propose_changes)
#   plan phase   → propose_changes only


_READ_TOOL_SCHEMAS = _TOOL_SCHEMAS[:-1]
_PROPOSE_SCHEMA    = [_TOOL_SCHEMAS[-1]]
_MAX_FETCH_ITERATIONS = 4
_MAX_PLAN_ITERATIONS  = 3

# Cached model instances — built once at startup, reused across all requests.
if _llm_available():
    _base           = _llm(temperature=0.0)
    _answer_model   = _llm(temperature=0.1)
    _renderer_model = _llm(temperature=0.2)
    _fetch_model    = _base.bind_tools(_READ_TOOL_SCHEMAS)
    _plan_model     = _base.bind_tools(_PROPOSE_SCHEMA)
else:
    _answer_model = _renderer_model = _fetch_model = _plan_model = None


# ── Node: classify_intent ─────────────────────────────────────────────────

_CLASSIFY_PROMPT = (
    "Classify the system dynamics modeling request. Reply with exactly one word:\n"
    "  answer  — conceptual/platform question, no model data needed\n"
    "  read    — user wants to inspect or query existing model data\n"
    "  write   — user wants to create, update, or modify model elements\n"
    "Default to 'write' when unsure."
)


async def _node_classify_intent(state: AgentState, config: RunnableConfig) -> dict:
    if isinstance(state, dict):
        state = AgentState.model_validate(state)

    cfg = config.get("configurable", {})
    tid = state.trace_id
    
    _trace(tid, "classify_intent_start", intent=state.intent)
    
    msg = next((m.content for m in reversed(state.messages) if isinstance(m, HumanMessage)), "")
    
    resp: AIMessage = await cfg["answer_model"].ainvoke([
        SystemMessage(content=_CLASSIFY_PROMPT),
        HumanMessage(content=msg),
    ])

    content = (resp.content or "write").strip().lower()
    if "answer" in content:
        intent = "direct_answer"
    elif "read" in content:
        intent = "needs_data"
    else:
        intent = "write_plan"

    logger.info("agent [%s] classify → %s", tid, intent)
    return {"intent": intent}

# ── Node: answer_directly ─────────────────────────────────────────────────

async def _node_answer_directly(state: AgentState, config: RunnableConfig) -> dict:
    cfg  = config["configurable"]
    resp: AIMessage = await cfg["answer_model"].ainvoke([
        SystemMessage(content=_SYSTEM_PROMPT),
        *state.messages,
    ])
    return {"messages": [resp], "direct_answer": resp.content or ""}


# ── Node: fetch ──────────────────────────────────────────────────

_FETCH_SYSTEM = (
    "You are the data-fetching phase of Dotvector Copilot. Your only job is to load the live model data "
    "needed to fulfill the user's request. You do NOT answer, plan, or propose changes here.\n\n"
    "## Decision rules\n"
    "- User adds/creates something new and gives all values, no existing entity referenced → fetch nothing, respond immediately with NO tool calls.\n"
    "- User references an existing entity by name (e.g. 'the inventory stock', 'the births flow') → fetch the relevant list to resolve IDs: get_stocks, get_flows, or get_auxiliary_variables.\n"
    "- User wants to modify, rename, or extend something → fetch the list(s) that contain that entity.\n"
    "- User asks to build a full model or is ambiguous → get_state_snapshot, then get_stocks + get_flows + get_auxiliary_variables.\n"
    "- User asks to wire operands → also call get_operands_by_flow or get_operands_by_auxiliary_variable.\n"
    "- User asks a conceptual question → fetch nothing, respond with NO tool calls.\n\n"
    "## Hard rules\n"
    "- Never call propose_changes or any write tool.\n"
    "- Never fetch data you do not need — fetch only what resolves the IDs required for the request.\n"
    "- When you have everything needed, respond with NO tool calls and NO text."
)

async def _node_fetch_context(state: AgentState, config: RunnableConfig) -> dict:
    if isinstance(state, dict):
        state = AgentState.model_validate(state)

    cfg      = config.get("configurable", {})
    trace_id = state.trace_id
        
    resp: AIMessage = await cfg["fetch_model"].ainvoke([
        SystemMessage(content=_FETCH_SYSTEM),
        *state.messages,
    ])

    if not resp.tool_calls:
        logger.info("agent [%s] fetch done (iter %d) — no more reads needed", trace_id, state.fetch_iteration)
        return {"messages": [resp], "read_tool_calls": [], "fetch_iteration": state.fetch_iteration + 1}

    calls = [
        ToolCall(id=tc["id"], name=tc["name"], args=tc["args"])
        for tc in resp.tool_calls if tc["name"] in _READ_TOOLS
    ]
    logger.info("agent [%s] fetch iter %d → reading: %s", trace_id, state.fetch_iteration, [c.name for c in calls])
    return {"messages": [resp], "read_tool_calls": calls, "fetch_iteration": state.fetch_iteration + 1}

# ── Node: execute_reads ───────────────────────────────────────────────────
async def _node_execute_reads(state: AgentState, config: RunnableConfig) -> dict:
    cfg      = config.get("configurable", {})
    trace_id = state.trace_id
    
    last_message = state.messages[-1]
    tool_calls = getattr(last_message, "tool_calls", []) or []

    if not tool_calls:
        return {}

    pairs = await asyncio.gather(*[
        _run_read_tool_call(
            call=tool_call, 
            config=cfg,
            trace_id=trace_id,
            messages=state.messages, 
        )
        for tool_call in tool_calls
    ])
    
    new_messages = []
    new_snapshot = dict(state.db_snapshot) 

    for call_id, action in pairs:
        new_messages.append(ToolMessage(
            content=json.dumps(action.payload) if action.payload is not None else "{}",
            tool_call_id=call_id,
            name=action.tool_name
        ))
        if action.status == "executed" and action.payload is not None:
            count = len(action.payload) if isinstance(action.payload, list) else 1
            logger.info("agent [%s] read %-30s → %d item(s)", trace_id, action.tool_name, count)
            new_snapshot[action.tool_name] = action.payload
        else:
            logger.warning("agent [%s] read %-30s → FAILED", trace_id, action.tool_name)

    return {
        "messages": new_messages,
        "db_snapshot": new_snapshot,
    }

# ── Node: answer_from_reads ───────────────────────────────────────────────

async def _node_answer_from_reads(state: AgentState, config: RunnableConfig) -> dict:
    cfg    = config["configurable"]
    msg    = next((message.content for message in reversed(state.messages) if isinstance(message, HumanMessage)), "")
    prompt = (
        f"User asked: {msg}\n\n"
        f"Model data: {json.dumps(state.db_snapshot)}\n\n"
        "Answer concisely using names and values, not raw IDs."
    )
    resp: AIMessage = await cfg["answer_model"].ainvoke([
        SystemMessage(content="You are Dotvector Copilot. Be helpful and concise."),
        HumanMessage(content=prompt),
    ])
    return {"messages": [resp], "direct_answer": resp.content or ""}


# ── Node: plan_actions ────────────────────────────────────────────────────

_PLAN_SYSTEM = _SYSTEM_PROMPT + (
    "\n\n---\n## Planning phase — additional rules\n\n"

    "### ID rules (critical)\n"
    "- EXISTING entities (already in DB snapshot): always use the real **integer** ID. Never use a name string for stock_id, flow_id, or variable_id.\n"
    "- NEW entities created in the same proposal (no ID yet): use their **exact name string** as a placeholder ONLY for `flow_id` or `auxiliary_variable_id` in operand creates. The system will resolve them at execution time.\n"
    "- `stock_id` in `create_flow` must ALWAYS be a real integer — never a placeholder.\n"
    "- Example: creating flow `production_adjustment` (new) with stock_id=5 (existing) → in create_flow_operand, set flow_id=`production_adjustment` (name placeholder). But stock_id=5 is the real integer.\n\n"

    "### Operand wiring (mandatory)\n"
    "- Every `xN` in an operation string requires exactly one operand at position N. No more, no less.\n"
    "- `x0 * x1` → exactly 2 operands (positions 0 and 1). `x0 * 100` → exactly 1 operand (position 0 only). `x0 * x1 - x2 + x3` → 4 operands.\n"
    "- NEVER propose an operand for a position that does not appear in the operation string. Surplus operands cause validation errors.\n"
    "- Each operand must have either `operand_stock_id` OR `operand_auxiliary_variable_id` (not both, not neither).\n\n"

    "### Formula quality\n"
    "- Every new flow must have a meaningful formula — never `operation='x0'` pointing at nothing.\n"
    "- Prefer creating a named aux var coefficient over hardcoding constants in formulas.\n"
    "- If creating an aux var that drives a flow, create the operand that wires it in the same proposal.\n\n"

    "### Missing information\n"
    "- If the user did not specify a required numeric value (`initial_value`, `value`), ask — do not default to 0.\n"
    "- If you are unsure which stock a flow should belong to, ask.\n"
    "- One targeted question is better than a wrong proposal.\n\n"

    "### Proposal format reminder\n"
    "- One `propose_changes` call per turn. All related entities in a single call.\n"
    "- Order within the proposal: stocks → aux vars → flows → operands.\n"
    "- Use snake_case names. Never omit required fields.\n"
)



async def _node_plan_actions(state: AgentState, config: RunnableConfig) -> dict:
    cfg       = config["configurable"]
    trace_id  = state.trace_id
    snap_json = json.dumps(state.db_snapshot)

    messages = []
    for m in state.messages:
        # Si es un mensaje de asistente con tool_calls, nos aseguramos 
        # de que NO lo enviamos a menos que sea estrictamente necesario.
        if hasattr(m, "tool_calls") and m.tool_calls:
            continue 
        if isinstance(m, ToolMessage):
            continue
        messages.append(m)

    err_ctx   = (
    "\n\n**VALIDATION ERRORS — fix before proposing again:**\n"
    + "\n".join(f"- {e}" for e in state.validation_errors)
    if state.validation_errors else ""
    )


    resp: AIMessage = await cfg["plan_model"].ainvoke([
        SystemMessage(content=_PLAN_SYSTEM),
        *messages,
        HumanMessage(content=f"[DB snapshot: {snap_json}]{err_ctx}"),
    ])

    if not resp.tool_calls:
        _trace(trace_id, "plan_no_proposals", iteration=state.plan_iteration)
        return {
            "messages": [resp],
            "planned_actions": [],
            "direct_answer": resp.content,
            "plan_iteration": state.plan_iteration + 1,
        }

    for tc in resp.tool_calls:
        if tc["name"] == "propose_changes":
            actions = _get_write_action_proposals(tc["args"].get("actions", []), trace_id)
            _trace(trace_id, "plan_proposals", n=len(actions), iteration=state.plan_iteration)
            return {
                "messages": [resp],
                "planned_actions": actions,
                "validation_errors": [],
                "plan_iteration": state.plan_iteration + 1,
            }

    return {"messages": [resp], "planned_actions": [], "plan_iteration": state.plan_iteration + 1}


# ── Node: validate_plan ───────────────────────────────────────────────────

def _node_validate_plan(state: AgentState) -> dict:
    """Pure-Python barrier: ID existence and operand completeness."""
    errors:  list[str] = []
    snap     = state.db_snapshot
    actions  = state.planned_actions

    # Build known ID sets from every read that returned entity lists
    known_stock_ids = {stocks["id"] for stocks in (snap.get("get_stocks") or [])}
    known_flow_ids  = {f["id"] for f in (snap.get("get_flows")  or [])}
    known_var_ids   = {v["id"] for v in (snap.get("get_auxiliary_variables") or [])}

    # Include single-entity reads
    for key, bucket in (
        ("get_stock",              known_stock_ids),
        ("get_flow",               known_flow_ids),
        ("get_auxiliary_variable", known_var_ids),
    ):
        item = snap.get(key)
        if isinstance(item, dict) and "id" in item:
            bucket.add(item["id"])

    # ID existence check for updates and create_flow (stock_id must exist)
    id_checks = [
        ("update_stock",              "stock_id",    known_stock_ids),
        ("update_flow",               "flow_id",     known_flow_ids),
        ("update_auxiliary_variable", "variable_id", known_var_ids),
        ("create_flow",               "stock_id",    known_stock_ids),
    ]
    for tool, field, known in id_checks:
        for action in actions:
            if action.tool_name == tool:
                eid = action.parameters.get(field)
                if eid and eid not in known:
                    read_hint = (
                        "get_stocks" if "stock" in field
                        else "get_flows" if "flow" in field
                        else "get_auxiliary_variables"
                    )
                    errors.append(
                        f"{tool}: {field}={eid} not found in DB. "
                        f"Fetch {read_hint} to get real IDs."
                    )

    # Operand completeness check — must match exactly, no missing and no surplus
    total_positions = 0
    for action in actions:
        if action.tool_name in ("create_flow", "create_auxiliary_variable"):
            op = action.parameters.get("operation") or ""
            used = {int(m) for m in re.findall(r'x(\d+)', op)}
            total_positions += len(used)
            # Check that proposed operand positions match the used xN indices
            operand_positions = set()
            for oa in actions:
                if oa.tool_name in ("create_flow_operand", "create_auxiliary_variable_operand"):
                    pos = oa.parameters.get("position")
                    if pos is not None:
                        operand_positions.add(int(pos))
            missing = used - operand_positions
            surplus = operand_positions - used
            if missing:
                errors.append(
                    f"Operation '{op}' references positions {sorted(missing)} but no operand is planned for them. "
                    "Add create_flow_operand / create_auxiliary_variable_operand for every referenced xN."
                )
            if surplus:
                errors.append(
                    f"Operation '{op}' does not use positions {sorted(surplus)} but operands are planned for them. "
                    "Remove unused create_flow_operand / create_auxiliary_variable_operand actions."
                )

    _trace(state.trace_id, "validate_plan", errors=len(errors), actions=len(actions))
    return {"validation_errors": errors}


# ── Node: stage_proposals ─────────────────────────────────────────────────

def _resolve_formula(operation: str, operands_by_pos: dict[int, str]) -> str:
    """Replace x0, x1... in operation string with actual entity names."""
    result = operation
    # Reverse order to avoid x1 replacing inside x10, x11, etc.
    for pos, name in sorted(operands_by_pos.items(), reverse=True):
        result = re.sub(rf"\bx{pos}\b", name, result)
    return result


def _node_stage_proposals(state: AgentState) -> dict:
    _trace(state.trace_id, "stage_proposals", n=len(state.planned_actions))

    actions = state.planned_actions
    if not actions:
        text = state.direct_answer or "I couldn't identify specific changes to make. Could you clarify what you'd like me to do?"
    else:
        snap = state.db_snapshot
        stocks_by_id: dict[int, str] = {s["id"]: s["name"] for s in (snap.get("get_stocks") or [])}
        aux_by_id:    dict[int, str] = {v["id"]: v["name"] for v in (snap.get("get_auxiliary_variables") or [])}

        # Build operand-name lookup keyed by parent entity identifier (name string or int id)
        # {parent_key: {position: human_name}}
        operand_map: dict[str, dict[int, str]] = {}
        for a in actions:
            p = a.parameters
            if a.tool_name in ("create_flow_operand", "update_flow_operand"):
                key = str(p.get("flow_id", ""))
            elif a.tool_name in ("create_auxiliary_variable_operand", "update_auxiliary_variable_operand"):
                key = str(p.get("auxiliary_variable_id", ""))
            else:
                continue
            pos  = int(p.get("position", 0))
            sid  = p.get("operand_stock_id")
            aid  = p.get("operand_auxiliary_variable_id")
            human_name = (
                stocks_by_id.get(sid) if sid is not None
                else aux_by_id.get(aid) if aid is not None
                else None
            ) or f"x{pos}"
            operand_map.setdefault(key, {})[pos] = human_name

        summary_parts = []
        for a in actions:
            name = a.parameters.get("name", "")
            t = a.tool_name
            if t == "create_stock":
                val = a.parameters.get("initial_value")
                summary_parts.append(f"• Stock **{name}**" + (f" = {val}" if val is not None else ""))
            elif t == "update_stock":
                summary_parts.append(f"• Update stock **{name}**")
            elif t == "create_auxiliary_variable":
                op  = a.parameters.get("operation")
                val = a.parameters.get("value")
                if op:
                    human = _resolve_formula(op, operand_map.get(name, {}))
                    summary_parts.append(f"• Variable **{name}** = {human}")
                else:
                    summary_parts.append(f"• Variable **{name}** = {val}")
            elif t == "update_auxiliary_variable":
                summary_parts.append(f"• Update variable **{name}**")
            elif t == "create_flow":
                op = a.parameters.get("operation", "")
                human = _resolve_formula(op, operand_map.get(name, {})) if op else ""
                summary_parts.append(f"• Flow **{name}**" + (f" — {human}" if human else ""))
            elif t == "update_flow":
                summary_parts.append(f"• Update flow **{name}**")
            # Operand actions are folded into parent lines above — skip

        n_actions = len(actions)
        shown = summary_parts[:8]
        text = "Here's what I'll apply:\n\n" + "\n".join(shown)
        if n_actions > len(shown):
            text += f"\n…and {n_actions - len(shown)} more wiring steps."

    return {
        "proposed_actions": actions,
        "direct_answer": text,
        "messages": [AIMessage(content=text)],
    }


# ── Routing ───────────────────────────────────────────────────────────────

def _route_classify(state: AgentState) -> str:
    return "answer_directly" if state.intent == "direct_answer" else "fetch_context"


def _route_fetch(state: AgentState) -> str:
    if state.read_tool_calls:
        return "execute_reads"

    if state.intent == "needs_data":
        return "answer_from_reads"

    if state.db_snapshot or state.fetch_iteration >= _MAX_FETCH_ITERATIONS:
        return "plan_actions"

    return "fetch_context"


def _route_validate(state: AgentState) -> str:
    if state.validation_errors and state.plan_iteration < _MAX_PLAN_ITERATIONS:
        return "plan_actions"
    return "stage_proposals"


# ── Graph construction ────────────────────────────────────────────────────

_graph_builder = StateGraph(AgentState)
_graph_builder.add_node("classify_intent",   _node_classify_intent)
_graph_builder.add_node("answer_directly",   _node_answer_directly)
_graph_builder.add_node("fetch_context",    _node_fetch_context)
_graph_builder.add_node("execute_reads",     _node_execute_reads)
_graph_builder.add_node("answer_from_reads", _node_answer_from_reads)
_graph_builder.add_node("plan_actions",      _node_plan_actions)
_graph_builder.add_node("validate_plan",     _node_validate_plan)
_graph_builder.add_node("stage_proposals",   _node_stage_proposals)

_graph_builder.set_entry_point("classify_intent")
_graph_builder.add_conditional_edges("classify_intent",  _route_classify)
_graph_builder.add_conditional_edges("fetch_context",   _route_fetch)
_graph_builder.add_edge("execute_reads",     "fetch_context")
_graph_builder.add_edge("answer_directly",   END)
_graph_builder.add_edge("answer_from_reads", END)
_graph_builder.add_edge("plan_actions",      "validate_plan")
_graph_builder.add_conditional_edges("validate_plan", _route_validate)
_graph_builder.add_edge("stage_proposals",   END)

_agent_graph = _graph_builder.compile()

_NODE_LABELS: dict[str, str] = {
    "classify_intent":   "Classifying request…",
    "fetch_context":    "Fetching model data…",
    "execute_reads":     "Reading from database…",
    "answer_from_reads": "Composing answer…",
    "plan_actions":      "Planning changes…",
    "validate_plan":     "Validating plan…",
    "stage_proposals":   "Preparing proposals…",
    "answer_directly":   "Generating answer…",
}


# ---------------------------------------------------------------------------
# Confirm / cancel helpers
# ---------------------------------------------------------------------------

def _is_confirm_message(message: str) -> bool:
    return message.strip().lower() in {"confirm", "yes", "approve", "run", "execute", "confirm all"}


def _is_cancel_message(message: str) -> bool:
    return message.strip().lower() in {"cancel", "stop", "abort", "cancel pending"}


# ---------------------------------------------------------------------------
# Tool dispatcher
# ---------------------------------------------------------------------------

# Read dispatch tables — built once at import time.
# List reads (state context): return list, message uses count
_LIST_READS_SC: dict[str, tuple[Any, str]] = {
    "get_stocks":              (get_stocks_tool,              "Stocks"),
    "get_auxiliary_variables": (get_auxiliary_variables_tool, "Aux variables"),
    "get_flows":               (get_flows_tool,               "Flows"),
}
# Single-entity reads (state context): may return None → "not found"
_SINGLE_READS_SC: dict[str, tuple[Any, str, str]] = {
    "get_stock":              (get_stock_tool,              "stock_id",    "Stock"),
    "get_flow":               (get_flow_tool,               "flow_id",     "Flow"),
    "get_auxiliary_variable": (get_auxiliary_variable_tool, "variable_id", "Auxiliary variable"),
}
# Operand list reads (user context): return list keyed by one param
_OPERAND_READS_UC: dict[str, tuple[Any, str]] = {
    "get_operands_by_flow":               (get_operands_by_flow_tool,               "flow_id"),
    "get_operands_by_auxiliary_variable": (get_operands_by_auxiliary_variable_tool, "auxiliary_variable_id"),
}

# Write dispatch: (SchemaClass, crud_fn, use_state_ctx, success_msg, nullable)
# use_state_ctx=True  → pass sc={db_session, state_id, user_id}
# use_state_ctx=False → pass uc={db_session, user_id}
# All schema field names match the crud function parameter names exactly,
# so model_dump() can be unpacked directly.
_WRITE_DISPATCH: dict[str, tuple[type[BaseModel], Any, bool, str, bool]] = {
    "update_state":                       (UpdateStateInput,                    update_state_tool,                     False, "State updated.",            True),
    "create_stock":                       (CreateStockInput,                    create_stock_tool,                     True,  "Stock '{name}' created.",   False),
    "update_stock":                       (UpdateStockInput,                    update_stock_tool,                     False, "Stock updated.",            True),
    "create_auxiliary_variable":          (CreateAuxiliaryVariableInput,        create_auxiliary_variable_tool,        True,  "Variable '{name}' created.", False),
    "update_auxiliary_variable":          (UpdateAuxiliaryVariableInput,        update_auxiliary_variable_tool,        False, "Variable updated.",         True),
    "create_flow":                        (CreateFlowInput,                     create_flow_tool,                      True,  "Flow '{name}' created.",    False),
    "update_flow":                        (UpdateFlowInput,                     update_flow_tool,                      False, "Flow updated.",             True),
    "create_flow_operand":                (FlowOperandCreate,              create_flow_operand_tool,              False, "Flow operand created.",     False),
    "update_flow_operand":                (UpdateOperandInput,              update_flow_operand_tool,              False, "Flow operand updated.",     True),
    "create_auxiliary_variable_operand":  (AuxiliaryVariableOperandCreate, create_auxiliary_variable_operand_tool, False, "Variable operand created.", False),
    "update_auxiliary_variable_operand":  (UpdateOperandInput,             update_auxiliary_variable_operand_tool, False, "Variable operand updated.", True),
}


def success_result(tool_name: str, payload: Any, message: str) -> AgentToolResult:
    return AgentToolResult(tool_name=tool_name, status="ok", payload=payload, user_message=message)


def _err_result(tool_name: str, message: str) -> AgentToolResult:
    return AgentToolResult(tool_name=tool_name, status="error", payload=None, user_message=message)


async def _run_tool(
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    action: AgentAction,
) -> AgentToolResult:
    tool = action.tool_name
    p    = action.parameters
    sc   = {"db_session": db_session, "state_id": state_id, "user_id": user_id}
    uc   = {"db_session": db_session, "user_id": user_id}

    # ── Reads ─────────────────────────────────────────────────────────────────
    if tool == "get_state_snapshot":
        return success_result(tool, await get_state_snapshot_tool(**sc), "State snapshot loaded.")
    if tool == "get_states":
        payload = await get_states_tool(**uc)
        return success_result(tool, payload, f"States loaded: {len(payload)}.")
    if tool in _LIST_READS_SC:
        fn, label = _LIST_READS_SC[tool]
        payload = await fn(**sc)
        return success_result(tool, payload, f"{label} loaded: {len(payload)}.")
    if tool in _SINGLE_READS_SC:
        fn, key, label = _SINGLE_READS_SC[tool]
        payload = await fn(**sc, **{key: p[key]})
        return (success_result(tool, payload, f"{label} loaded.") if payload
                else _err_result(tool, f"{label} not found."))
    if tool in _OPERAND_READS_UC:
        fn, key = _OPERAND_READS_UC[tool]
        payload = await fn(**uc, **{key: p[key]})
        return success_result(tool, payload, f"Operands loaded: {len(payload)}.")

    # ── create_state (uses StateCreate wrapper, not a tool fn) ────────────────
    if tool == "create_state":
        w = StateCreate.model_validate(p)
        obj = await create_state(db_session=db_session, state_schema=StateCreate(**w.model_dump()), user_id=user_id)
        return success_result(tool, {"id": obj.id, "name": obj.name, "description": obj.description}, f"State '{w.name}' created.")

    # ── All other writes: validate → unpack → call ────────────────────────────
    if tool in _WRITE_DISPATCH:
        schema_cls, fn, use_sc, msg_tpl, nullable = _WRITE_DISPATCH[tool]
        w       = schema_cls.model_validate(p)
        payload = await fn(**(sc if use_sc else uc), **w.model_dump())
        if nullable and payload is None:
            entity = tool.split("_", 1)[1].replace("_", " ")
            return _err_result(tool, f"{entity} not found.")
        name = p.get("name", "")
        return success_result(tool, payload, msg_tpl.format(name=name) if name else msg_tpl.replace(" '{name}'", ""))

    return _err_result(tool, f"Unsupported tool '{tool}'.")


async def _execute_action(
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    action: AgentAction,
    trace_id: str,
    messages: list[ChatMessage],
) -> AgentAction:
    kind = "WRITE" if action.write_action else "read"
    logger.info("agent [%s] exec %-5s %-35s %s",
                trace_id, kind, action.tool_name,
                json.dumps(action.parameters) if action.parameters else "{}")

    t0 = datetime.now(timezone.utc)
    try:
        result = await _run_tool(
            db_session=db_session, user_id=user_id,
            state_id=state_id, action=action,
        )
        elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
        action.status = "executed" if result.status == "ok" else "failed"
        action.result_message = result.user_message
        action.payload = result.payload
        if action.write_action and action.status == "executed":
            await db_session.commit()

        icon = "✓" if action.status == "executed" else "✗"
        logger.info("agent [%s] %s %-35s %s (%dms)",
                    trace_id, icon, action.tool_name, result.user_message, elapsed_ms)
        return action

    except Exception:
        elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
        await db_session.rollback()
        action.status = "failed"
        action.result_message = _SAFE_ERROR_MESSAGE
        logger.exception("agent [%s] ✗ %s raised after %dms", trace_id, action.tool_name, elapsed_ms)
        return action


# ---------------------------------------------------------------------------
# Answer formatting
# ---------------------------------------------------------------------------

_TOOL_VERB: dict[str, str] = {
    "create_state": "Create state",
    "update_state": "Update model",
    "create_stock": "Create stock",
    "update_stock": "Update stock",
    "create_flow": "Create flow",
    "update_flow": "Update flow",
    "create_auxiliary_variable": "Create variable",
    "update_auxiliary_variable": "Update variable",
    "create_flow_operand": "Wire flow input",
    "update_flow_operand": "Update flow input",
    "create_auxiliary_variable_operand": "Wire variable input",
    "update_auxiliary_variable_operand": "Update variable input",
}


def _describe_action(tool_name: str, params: dict[str, Any]) -> str:
    p = params
    if tool_name in ("create_state", "update_state"):
        name = p.get("name", "")
        desc = p.get("description", "")
        line = f"**{name}**" if name else ""
        if desc:
            line += f' — "{desc}"'
        return line
    if tool_name in ("create_stock", "update_stock"):
        name = p.get("name", "")
        value = p.get("initial_value")
        line = f"**{name}**" if name else ""
        if value is not None:
            line += f" — initial value: {value}"
        desc = p.get("description", "")
        if desc:
            line += f' — "{desc}"'
        return line
    if tool_name in ("create_auxiliary_variable", "update_auxiliary_variable"):
        name = p.get("name", "")
        value = p.get("value")
        operation = p.get("operation", "")
        line = f"**{name}**" if name else ""
        if value is not None:
            line += f" = {value}"
        if operation:
            line += f" (operation: {operation})"
        return line
    if tool_name in ("create_flow", "update_flow"):
        name = p.get("name", "")
        operation = p.get("operation", "")
        line = f"**{name}**" if name else ""
        if operation:
            line += f" (operation: {operation})"
        return line
    if tool_name in ("create_flow_operand", "update_flow_operand",
                     "create_auxiliary_variable_operand", "update_auxiliary_variable_operand"):
        position = p.get("position")
        line = f"position {position}" if position is not None else ""
        return line
    return ""


def _summarise_proposals(proposed_actions: list[AgentAction]) -> str:
    lines: list[str] = []
    for a in proposed_actions:
        verb = _TOOL_VERB.get(a.tool_name, a.tool_name)
        detail = _describe_action(a.tool_name, a.parameters)
        lines.append(f"- {verb}{f': {detail}' if detail else ''}")
    return "\n".join(lines)


def _format_answer(
    executed_actions: list[AgentAction],
    proposed_actions: list[AgentAction],
    pending_confirmation: bool,
) -> str | None:
    """
    Returns a fixed answer for deterministic cases, or None when the
    renderer should synthesize the answer from live tool payloads.
    """
    if pending_confirmation and proposed_actions:
        summary = _summarise_proposals(proposed_actions)
        return f"Here's what I'll apply:\n\n{summary}\n\nConfirm to proceed or Cancel to discard."
    if executed_actions:
        has_writes = any(a.write_action for a in executed_actions)
        if has_writes:
            summary = _summarise_proposals([a for a in executed_actions if a.write_action])
            return f"Done. Applied the following changes:\n\n{summary}"
        return None
    return "I've entered in a confused state. Could you clarify exactly what you want?"


async def _generate_answer(
    message: str,
    executed_actions: list[AgentAction],
    trace_id: str,
) -> str:
    """Generate a natural-language answer from read-only tool results."""
    fallback = "I reviewed your model data. What would you like to do next?"

    def _strip_ids(payload: Any) -> Any:
        if isinstance(payload, list):
            return [_strip_ids(item) for item in payload]
        if isinstance(payload, dict):
            return {k: v for k, v in payload.items() if k != "id"}
        return payload

    executed_detail = [
        {"result_message": a.result_message, "payload": _strip_ids(a.payload)}
        for a in executed_actions
    ]
    prompt = (
        "You are Dotvector Copilot. The user asked a question and the system fetched live data. "
        "Answer directly from executed_actions — use concrete names and values. "
        "Do not say 'I reviewed your setup'. Do not expose internal IDs or tool names.\n\n"
        f"user_message={message}\nexecuted_actions={json.dumps(executed_detail)}"
    )

    model = _renderer_model
    msgs: list[BaseMessage] = [
        SystemMessage(content="You are Dotvector Copilot. Be helpful, concise and natural."),
        HumanMessage(content=prompt),
    ]

    logger.info("agent: renderer_start trace_id=%s executed=%d", trace_id, len(executed_actions))
    try:
        t0 = datetime.now(timezone.utc)
        response: AIMessage = await model.ainvoke(msgs)
        content = response.content
        elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
        if content:
            logger.info("agent: renderer_ok trace_id=%s elapsed_ms=%d", trace_id, elapsed_ms)
            return str(content).strip()
        logger.warning("agent: renderer_empty trace_id=%s elapsed_ms=%d", trace_id, elapsed_ms)
    except Exception as exc:
        logger.warning("agent: renderer_error trace_id=%s error=%s:%s", trace_id, type(exc).__name__, exc)

    return fallback


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------


async def run_agent(
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    session_id: str,
    message: str,
    memory: AgentMemory,
    confirm_action_ids: list[str] | None = None,
    cancel_pending: bool = False,
) -> AgentChatResponse:
    """Non-streaming wrapper: consumes run_agent_stream and returns the final event."""
    done: dict[str, Any] = {}
    async for event in run_agent_stream(
        db_session=db_session,
        user_id=user_id,
        state_id=state_id,
        session_id=session_id,
        message=message,
        memory=memory,
        confirm_action_ids=confirm_action_ids,
        cancel_pending=cancel_pending,
    ):
        if event["type"] == "done":
            done = event

    return AgentChatResponse(
        session_id=done["session_id"],
        answer=done["answer"],
        messages=[ChatMessage(**message) for message in (memory.messages or [])][-10:],
        context=memory.context or {},
        pending_confirmation=done["pending_confirmation"],
        proposed_actions=[AgentAction(**a) for a in done["proposed_actions"]],
        executed_actions=[AgentAction(**a) for a in done["executed_actions"]],
        trace_id=done["trace_id"],
        langgraph_enabled=True,
        llm_enabled=done["llm_enabled"],
        llm_status_reason=done["llm_status_reason"],
    )


async def run_agent_stream(
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    session_id: str,
    message: str,
    memory: AgentMemory,
    confirm_action_ids: list[str] | None = None,
    cancel_pending: bool = False,
):
    """Async generator yielding SSE dicts: {type: 'thinking'|'done', ...}"""
    trace_id   = uuid4().hex[:12]
    turn_start = datetime.now(timezone.utc)

    messages:        list[ChatMessage]  = [ChatMessage(**message) for message in (memory.messages or [])]
    pending_actions: list[AgentAction]  = [AgentAction(**a) for a in (memory.pending_actions or [])]
    context:         dict[str, Any]     = dict(memory.context or {})
    messages.append(ChatMessage(role="user", content=message))

    executed_actions:  list[AgentAction] = []
    proposed_actions:  list[AgentAction] = []
    pending_confirmation                 = False
    direct_answer: str | None            = None

    def _done(answer: str, pending_conf: bool, proposed: list, executed: list) -> dict:
        messages.append(ChatMessage(role="assistant", content=answer))
        memory.messages         = [message.model_dump() for message in messages[-50:]]
        memory.pending_actions  = [a.model_dump() for a in pending_actions]
        memory.context          = context
        return {
            "type": "done",
            "session_id": session_id,
            "answer": answer,
            "pending_confirmation": pending_conf,
            "proposed_actions": [a.model_dump() for a in proposed],
            "executed_actions":  [a.model_dump() for a in executed],
            "trace_id": trace_id,
            "langgraph_enabled": True,
            "llm_enabled": _llm_available(),
            "llm_status_reason": "ok" if _llm_available() else "missing_model_api_key",
        }

    # ── Expired ───────────────────────────────────────────────────────────────
    if _has_expired_pending_actions(memory):
        pending_actions = []
        answer = "Pending actions expired for safety. Please request the action again."
        messages.append(ChatMessage(role="assistant", content=answer))
        memory.messages        = [message.model_dump() for message in messages[-50:]]
        memory.pending_actions = []
        context.pop("_pending_created_at", None)
        memory.context = context
        yield {"type": "done", "session_id": session_id, "answer": answer, "trace_id": trace_id,
               "pending_confirmation": False, "proposed_actions": [], "executed_actions": [],
               "langgraph_enabled": True, "llm_enabled": _llm_available(), "llm_status_reason": "ok"}
        return

    # ── Cancel ────────────────────────────────────────────────────────────────
    if cancel_pending or _is_cancel_message(message):
        cancelled = [
            a.model_copy(update={"status": "cancelled", "result_message": "Cancelled by user."})
            for a in pending_actions
        ]
        pending_actions = []
        answer = "Pending actions cancelled."
        messages.append(ChatMessage(role="assistant", content=answer))
        memory.messages        = [message.model_dump() for message in messages[-50:]]
        memory.pending_actions = []
        context.pop("_pending_created_at", None)
        memory.context = context
        yield _done(answer, False, cancelled, [])
        return

    # ── Confirm ───────────────────────────────────────────────────────────────
    if pending_actions:
        selected = set(confirm_action_ids or [])
        if _is_confirm_message(message) and not selected:
            selected = {a.action_id for a in pending_actions}

        if selected:
            yield {"type": "thinking", "text": "Executing changes…"}
            remaining: list[AgentAction] = []
            for action in pending_actions:
                if action.action_id in selected:
                    executed_actions.append(await _execute_action(
                        db_session=db_session, user_id=user_id,
                        state_id=state_id, action=action, trace_id=trace_id,
                        messages=messages,
                    ))
                else:
                    remaining.append(action)
            pending_actions = remaining
            if not pending_actions:
                context.pop("_pending_created_at", None)
        else:
            pending_confirmation = True
            proposed_actions     = pending_actions

    # ── New turn: run phased graph ────────────────────────────────────────────
    write_proposals: list[AgentAction] = []
    if not pending_actions and not executed_actions and not pending_confirmation:
        history: list[BaseMessage] = []
        for m in messages[-20:]:
            if m.role == "user":
                history.append(HumanMessage(content=m.content))
            elif m.role == "assistant":
                history.append(AIMessage(content=m.content or "", tool_calls=m.tool_calls or []))
            elif m.role == "tool":
                history.append(ToolMessage(content=m.content, tool_call_id=m.tool_call_id))

        graph_config = {
            "configurable": {
                "db_session":   db_session,
                "user_id":      user_id,
                "state_id":     state_id,
                "answer_model": _answer_model,
                "fetch_model":  _fetch_model,
                "plan_model":   _plan_model,
            },
            "recursion_limit": 25  
        }

        try:
            initial_input = {
                "messages": history,
                "trace_id": trace_id, 
                "db_snapshot": {},
                "plan_iteration": 0,
            }

            async for mode, data in _agent_graph.astream(
                initial_input,
                config=graph_config,
                stream_mode=["updates", "values"],
            ):
                if mode == "updates":
                    for node_name in data:
                        yield {"type": "thinking", "text": _NODE_LABELS.get(node_name, "Thinking...")}
                    
                elif mode == "values":
                    
                    actions = data.get("proposed_actions") or data.get("planned_actions") or []
                    write_proposals = actions
                    
                    if data.get("direct_answer"):
                        direct_answer = data["direct_answer"]
                        yield {"type": "answer_delta", "content": direct_answer}

        except Exception as e:
            logger.exception("agent: stream_graph_exception trace_id=%s error=%s", trace_id, str(e))



        if write_proposals:
            pending_actions      = write_proposals[:_MAX_PENDING_ACTIONS]
            context["_pending_created_at"] = datetime.now(timezone.utc).isoformat()
            pending_confirmation = True
            proposed_actions     = pending_actions

    if pending_confirmation and not proposed_actions:
        proposed_actions = pending_actions

    # ── Render answer ─────────────────────────────────────────────────────────
    if direct_answer:
        answer = direct_answer
    else:
        base_answer = _format_answer(executed_actions, proposed_actions, pending_confirmation)
        if base_answer is None:
            answer = await _generate_answer(message=message, executed_actions=executed_actions, trace_id=trace_id)
        else:
            answer = base_answer

    turn_ms = int((datetime.now(timezone.utc) - turn_start).total_seconds() * 1000)
    logger.info("agent [%s] turn done — executed=%d proposed=%d pending=%s (%dms)",
                trace_id, len(executed_actions), len(proposed_actions), pending_confirmation, turn_ms)

    yield _done(answer, pending_confirmation, proposed_actions, executed_actions)