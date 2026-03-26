from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import json
import logging
import os
from typing import Any, Literal, TypedDict
from uuid import uuid4
from datetime import datetime, timedelta, timezone
import sys

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.config import settings
from backend.models.crud.agent import (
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
from backend.models.crud.state import create_state
from backend.schemas.state import StateCreate

from openai import AsyncOpenAI
from langgraph.graph import StateGraph, END
from langchain_core.runnables import RunnableConfig

openai_client: AsyncOpenAI | None = None

logger = logging.getLogger("uvicorn.error").getChild("agent")
logger.setLevel(logging.INFO)
if not any(isinstance(h, logging.StreamHandler) for h in logger.handlers):
    _stdout_handler = logging.StreamHandler(sys.stdout)
    _stdout_handler.setLevel(logging.INFO)
    logger.addHandler(_stdout_handler)
logger.propagate = True

_trace_logger = logging.getLogger("uvicorn.error").getChild("agent.trace")
_TRACE_ENABLED = os.getenv("AGENT_TRACE", "").lower() in {"1", "true", "yes"}
_trace_logger.setLevel(logging.DEBUG if _TRACE_ENABLED else logging.WARNING)
if _TRACE_ENABLED and not any(isinstance(h, logging.StreamHandler) for h in _trace_logger.handlers):
    _trace_handler = logging.StreamHandler(sys.stdout)
    _trace_handler.setLevel(logging.DEBUG)
    _trace_logger.addHandler(_trace_handler)
_trace_logger.propagate = False


def _trace(trace_id: str, tag: str, **fields: Any) -> None:
    """Emit a single DEBUG reasoning-trace line. No-op when tracing is off."""
    if not _TRACE_ENABLED:
        return
    parts = [f"[{trace_id}] {tag}"]
    for k, v in fields.items():
        if isinstance(v, str) and len(v) > 300:
            v = v[:300] + "..."
        parts.append(f"{k}={v!r}")
    _trace_logger.debug(" | ".join(parts))


def _summarise_payload(payload: Any, max_items: int = 5) -> str:
    """Return a short human-readable summary of a tool result payload."""
    if payload is None:
        return "null"
    if isinstance(payload, list):
        names = [
            item.get("name") or item.get("id") or "?"
            for item in payload[:max_items]
            if isinstance(item, dict)
        ]
        suffix = f" ...+{len(payload) - max_items} more" if len(payload) > max_items else ""
        return f"[{', '.join(str(n) for n in names)}{suffix}] ({len(payload)} total)"
    if isinstance(payload, dict):
        keys = list(payload.keys())[:6]
        return "{" + ", ".join(keys) + "}"
    return str(payload)[:120]


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------

class SimulationContext(BaseModel):
    stocks: dict[str, float]
    optimization_history: dict[str, list[float]] = Field(default_factory=dict)
    stock_value: float
    source: Literal["simulate", "optimize", "patterns"] = "optimize"


class AgentSuggestion(BaseModel):
    status: Literal["ok", "warning", "critical"]
    findings: list[str]
    actions: list[str]
    confidence: float = Field(ge=0.0, le=1.0)


class AgentToolResult(BaseModel):
    tool_name: str
    status: Literal["ok", "error"]
    payload: dict[str, Any] | list[dict[str, Any]] | None = None
    user_message: str


class AgentAction(BaseModel):
    action_id: str
    tool_name: str
    write_action: bool
    parameters: dict[str, Any]
    status: Literal["proposed", "executed", "failed", "cancelled"] = "proposed"
    result_message: str | None = None
    payload: dict[str, Any] | list[dict[str, Any]] | None = None


class CreateStateInput(BaseModel):
    name: str
    description: str | None = None


class UpdateStateInput(BaseModel):
    state_id: int
    name: str | None = None
    description: str | None = None


class CreateStockInput(BaseModel):
    name: str
    initial_value: float = 0.0


class UpdateStockInput(BaseModel):
    stock_id: int
    name: str | None = None
    initial_value: float | None = None
    description: str | None = None


@dataclass
class SessionMemory:
    messages: list[dict[str, str]] = field(default_factory=list)
    context: dict[str, Any] = field(default_factory=dict)
    pending_actions: list[AgentAction] = field(default_factory=list)
    pending_actions_created_at: datetime | None = None


# ---------------------------------------------------------------------------
# Session store
# ---------------------------------------------------------------------------

_SESSIONS: dict[str, SessionMemory] = {}


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

_MAX_ACTION_PARAMETERS = 20
_MAX_PENDING_ACTIONS = 10
_MAX_PLANNED_ACTIONS = 12
_MAX_REACT_ITERATIONS = 6
_PENDING_ACTIONS_TTL_MINUTES = 10
_SAFE_ERROR_MESSAGE = "Request could not be completed. Please review input values and try again."

_ALLOWED_TOOL_PARAMETERS: dict[str, set[str]] = {
    "get_state_snapshot": set(),
    "get_stocks": set(),
    "get_auxiliary_variables": set(),
    "get_flows": set(),
    "create_state": {"name", "description"},
    "create_stock": {"name", "initial_value"},
    "update_stock": {"stock_id", "name", "initial_value", "description"},
    "create_auxiliary_variable": {"name", "value", "operation", "description"},
    "update_auxiliary_variable": {"variable_id", "name", "value", "operation", "description"},
    "create_flow": {"stock_id", "name", "operation", "description"},
    "update_flow": {"flow_id", "stock_id", "name", "operation", "description"},
    "create_auxiliary_variable_operand": {
        "auxiliary_variable_id",
        "position",
        "operand_stock_id",
        "operand_auxiliary_variable_id",
    },
    "update_auxiliary_variable_operand": {
        "operand_id",
        "position",
        "operand_stock_id",
        "operand_auxiliary_variable_id",
    },
    "create_flow_operand": {"flow_id", "position", "operand_stock_id", "operand_auxiliary_variable_id"},
    "update_flow_operand": {"operand_id", "position", "operand_stock_id", "operand_auxiliary_variable_id"},
    "get_states": set(),
    "update_state": {"state_id", "name", "description"},
    "get_stock": {"stock_id"},
    "get_flow": {"flow_id"},
    "get_auxiliary_variable": {"variable_id"},
    "get_operands_by_flow": {"flow_id"},
    "get_operands_by_auxiliary_variable": {"auxiliary_variable_id"},
}

_WRITE_TOOLS = {
    "create_state", "update_state",
    "create_stock", "update_stock", "create_auxiliary_variable", "update_auxiliary_variable",
    "create_flow", "update_flow", "create_auxiliary_variable_operand", "update_auxiliary_variable_operand",
    "create_flow_operand", "update_flow_operand",
}
_READ_TOOLS = {
    "get_state_snapshot", "get_states",
    "get_stocks", "get_stock",
    "get_auxiliary_variables", "get_auxiliary_variable", "get_operands_by_auxiliary_variable",
    "get_flows", "get_flow", "get_operands_by_flow",
}
# ---------------------------------------------------------------------------
# Session helpers
# ---------------------------------------------------------------------------

def _session_key(user_id: int, state_id: int, session_id: str) -> str:
    return f"{user_id}:{state_id}:{session_id}"


def update_session_context(user_id: int, state_id: int, session_id: str = "default", **context: Any) -> None:
    key = _session_key(user_id=user_id, state_id=state_id, session_id=session_id)
    session = _SESSIONS.setdefault(key, SessionMemory())
    session.context.update(context)


def _get_openai_client() -> AsyncOpenAI | None:
    global openai_client
    api_key = settings.OPENAI_API_KEY or os.getenv("OPENAI_API_KEY")
    if not api_key:
        return None
    if openai_client is None:
        openai_client = AsyncOpenAI(api_key=api_key)
    return openai_client


def _llm_status_reason() -> str:
    api_key = settings.OPENAI_API_KEY or os.getenv("OPENAI_API_KEY")
    if not api_key:
        return "missing_openai_api_key"
    return "ok"


# ---------------------------------------------------------------------------
# Simulation analysis
# ---------------------------------------------------------------------------

def _is_flat(series: list[float], tolerance: float = 1e-9) -> bool:
    if len(series) < 2:
        return True
    return abs(series[-1] - series[0]) <= tolerance


def _is_exploding(series: list[float], ratio_threshold: float = 100.0) -> bool:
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
        if _is_exploding(series):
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


def _sanitize_action_parameters(tool_name: str, payload: dict[str, Any]) -> dict[str, Any]:
    if len(payload) > _MAX_ACTION_PARAMETERS:
        raise ValueError("Too many parameters for tool payload.")
    allowed = _ALLOWED_TOOL_PARAMETERS.get(tool_name)
    if allowed is None:
        raise ValueError("Unknown tool payload schema.")
    unknown = set(payload.keys()) - allowed
    if unknown:
        raise ValueError(f"Unknown parameters for tool '{tool_name}': {', '.join(sorted(unknown))}.")
    return payload


def _has_expired_pending_actions(session: SessionMemory) -> bool:
    if not session.pending_actions or session.pending_actions_created_at is None:
        return False
    return datetime.now(timezone.utc) - session.pending_actions_created_at > timedelta(minutes=_PENDING_ACTIONS_TTL_MINUTES)


# ---------------------------------------------------------------------------
# ReAct graph — LangGraph + OpenAI native tool calling
# ---------------------------------------------------------------------------

# Tool schemas passed to OpenAI — read tools execute immediately,
# propose_changes queues write operations for user confirmation.
_TOOL_SCHEMAS: list[dict[str, Any]] = [
    {"type": "function", "function": {
        "name": "create_state",
        "description": "Create a new simulation model (state) with a name and optional description.",
        "parameters": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Name of the new state/model."},
                "description": {"type": "string", "description": "Optional description of the model."},
            },
            "required": ["name"],
        },
    }},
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
                                "description": "Parameters for the operation.",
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

_SYSTEM_PROMPT = f"""You are Dotvector Copilot, an expert assistant for building System Dynamics simulation models.

## Domain vocabulary — never confuse these

- **State**: the top-level model container. Every stock, flow, and auxiliary variable belongs to a state.
- **Stock**: an accumulator that holds a quantity over time (e.g. Population, Capital, Inventory). Has an `initial_value`.
- **Flow**: a rate that increases or decreases a stock each time step (e.g. BirthRate, Depreciation). Belongs to one stock via `stock_id`. Has an optional `operation` string (e.g. `"multiply"`).
- **Auxiliary variable**: a named coefficient or intermediate value used by flows (e.g. birth_rate_coefficient = 0.03). Has a `value` and optional `operation`.
- **Operand**: a connection that wires a stock or auxiliary variable as an input to a flow or auxiliary variable. Operands have a `position` (0-based index) that defines the order of inputs.

## Naming conventions

- Use snake_case for all names: `birth_rate`, `susceptible_population`.
- Coefficient names must be prefixed with their target: `population_birth_rate_coefficient`.
- Encode operators in names: `_x_` = multiply, `_pow_` = exponent. Display as symbols to users.
- Never use spaces or special characters in names.

## How to behave

**Reading context:**
- Always call `get_state_snapshot` before proposing changes when the user's request is ambiguous or refers to existing elements by name.
- Use `get_stocks`, `get_flows`, `get_auxiliary_variables` to get real IDs before writing — never invent IDs.
- For a focused lookup, prefer `get_stock`, `get_flow`, or `get_auxiliary_variable` over fetching all.

**Proposing changes:**
- Group all related writes into a single `propose_changes` call. Do not call it more than once per turn.
- Always use real IDs obtained from read results. If you cannot find a required ID, ask the user to clarify.
- Maximum {_MAX_PLANNED_ACTIONS} write proposals per turn.

**Answering questions:**
- If the user asks a conceptual or platform question you can answer without data, do so directly — no tool calls needed.
- When reporting model contents, use names not IDs. Render `_x_` as `×` and `_pow_` as `^` for readability.

## Scenario examples

**1. Building a model from scratch**
> "Build me a basic SIR epidemiological model."
→ Call `get_state_snapshot` to confirm the model is empty. Then propose: create stocks Susceptible (initial 9900), Infected (initial 100), Recovered (initial 0); create aux vars beta_coefficient (0.3) and gamma_coefficient (0.1); create flows Infection (stock = Infected, operation = multiply) and Recovery (stock = Recovered, operation = multiply). Then propose operands to wire Susceptible and Infected into Infection, and Infected into Recovery.

**2. Adding a single element**
> "Add a stock called Inventory with initial value 500."
→ No read needed. Propose: create_stock with name="Inventory", initial_value=500.

**3. Inspecting the model**
> "What flows do I have?" / "Show me the model structure."
→ Call `get_flows` (and `get_stocks` if needed). Answer from the results using names and values.

**4. Modifying an existing element by name**
> "Change the birth_rate_coefficient to 0.05."
→ Call `get_auxiliary_variables` to find its ID. Propose: update_auxiliary_variable with that ID and value=0.05.

**5. Wiring inputs (operands)**
> "The Infection flow should take Population and beta_coefficient as inputs."
→ Call `get_flows` and `get_auxiliary_variables` to resolve IDs. Propose: create_flow_operand for each input with the correct position (0, 1).

**6. Renaming or updating metadata**
> "Rename the Infected stock to ActiveCases."
→ Call `get_stocks` to find its ID. Propose: update_stock with name="ActiveCases".

**7. Multi-step model extension**
> "Add a vaccination flow that removes people from Susceptible."
→ Call `get_stocks` to find the Susceptible ID. Propose: create aux var vaccination_rate_coefficient (e.g. 0.02), create flow Vaccination (stock = Susceptible), then create operand wiring Susceptible into Vaccination.

**8. Conceptual questions (no tools needed)**
> "What's the difference between a stock and a flow?"
→ Answer directly: "A stock accumulates quantities over time — it's the current state. A flow is the rate at which that stock changes each step. Think of a stock as a bathtub and a flow as the tap or drain."

**9. Platform / formula questions**
> "How do I encode a multiplicative flow?"
→ Answer directly: set the flow's `operation` to `"multiply"` and add two operands — the stock and the coefficient auxiliary variable.

**10. Ambiguous request**
> "Update the rate."
→ Call `get_flows` and `get_auxiliary_variables` to find all rate-like elements. Ask: "I found these: [list names]. Which one did you mean, and what should its new value be?"
"""


class _ReactState(TypedDict):
    llm_messages: list[dict[str, Any]]
    executed: list[AgentAction]
    proposed: list[AgentAction]
    pending_tool_calls: list[dict[str, Any]]
    direct_answer: str | None
    trace_id: str


def _parse_write_proposals(raw_actions: list, trace_id: str) -> list[AgentAction]:
    proposed: list[AgentAction] = []
    for raw in raw_actions[:_MAX_PLANNED_ACTIONS]:
        if not isinstance(raw, dict):
            continue
        tool_name = str(raw.get("tool_name", "")).strip()
        if tool_name not in _WRITE_TOOLS:
            logger.info("agent: react_skip_non_write trace_id=%s tool=%s", trace_id, tool_name)
            continue
        raw_params = raw.get("parameters", {})
        if not isinstance(raw_params, dict):
            continue
        try:
            proposed.append(_action(tool_name, True, _sanitize_action_parameters(tool_name, raw_params)))
            logger.info("agent: react_write_proposal trace_id=%s tool=%s params=%s",
                        trace_id, tool_name, json.dumps(raw_params))
        except ValueError as exc:
            logger.info("agent: react_skip_invalid_params trace_id=%s tool=%s reason=%s",
                        trace_id, tool_name, exc)
    return proposed


async def _reason_node(state: _ReactState, config: RunnableConfig) -> dict:
    cfg = config["configurable"]
    trace_id = state["trace_id"]
    iteration = len(state["executed"])

    t0 = datetime.now(timezone.utc)
    try:
        completion = await cfg["client"].chat.completions.create(
            model=cfg["model"],
            messages=state["llm_messages"],
            tools=_TOOL_SCHEMAS,
            tool_choice="auto",
            temperature=0.0,
            max_tokens=1000,
        )
    except Exception as exc:
        logger.warning("agent: react_llm_error trace_id=%s iter=%d error=%s:%s",
                       trace_id, iteration, type(exc).__name__, exc)
        return {"pending_tool_calls": []}

    msg = completion.choices[0].message
    elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
    logger.info("agent: react_llm_response trace_id=%s iter=%d elapsed_ms=%d tool_calls=%d",
                trace_id, iteration, elapsed_ms, len(msg.tool_calls or []))

    # Serialise assistant message (tool_calls must be in the thread for OpenAI continuity)
    assistant_msg: dict[str, Any] = {"role": "assistant", "content": msg.content}
    if msg.tool_calls:
        assistant_msg["tool_calls"] = [
            {"id": tc.id, "type": "function",
             "function": {"name": tc.function.name, "arguments": tc.function.arguments}}
            for tc in msg.tool_calls
        ]
    new_messages = [*state["llm_messages"], assistant_msg]

    if not msg.tool_calls:
        logger.info("agent: react_direct_answer trace_id=%s iter=%d", trace_id, iteration)
        return {"llm_messages": new_messages, "pending_tool_calls": [], "direct_answer": msg.content}

    # propose_changes is terminal — parse proposals and stop
    for tc in msg.tool_calls:
        if tc.function.name == "propose_changes":
            try:
                args = json.loads(tc.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            proposed = _parse_write_proposals(args.get("actions", []), trace_id)
            logger.info("agent: react_done trace_id=%s iter=%d reads=%d writes=%d",
                        trace_id, iteration, len(state["executed"]), len(proposed))
            return {"llm_messages": new_messages, "proposed": proposed, "pending_tool_calls": []}

    # All other calls are read tools — execute them next
    read_calls = [
        {"id": tc.id, "name": tc.function.name, "arguments": tc.function.arguments}
        for tc in msg.tool_calls
        if tc.function.name in _READ_TOOLS
    ]
    return {"llm_messages": new_messages, "pending_tool_calls": read_calls}


async def _run_read_tool_call(
    call: dict[str, Any], cfg: dict[str, Any], trace_id: str
) -> tuple[str, AgentAction]:
    """Execute one read tool call, return (tool_call_id, result)."""
    tool_name = call["name"]
    try:
        params = json.loads(call["arguments"] or "{}")
    except json.JSONDecodeError:
        params = {}
    act = _action(tool_name, False, _sanitize_action_parameters(tool_name, params) if params else {})
    result = await _execute_action(
        db_session=cfg["db_session"], user_id=cfg["user_id"],
        state_id=cfg["state_id"], action=act, trace_id=trace_id,
    )
    logger.info("agent: react_read_result trace_id=%s tool=%s status=%s summary=%s",
                trace_id, tool_name, result.status, _summarise_payload(result.payload))
    return call["id"], result


async def _execute_tool_node(state: _ReactState, config: RunnableConfig) -> dict:
    cfg = config["configurable"]
    trace_id = state["trace_id"]

    # Execute all pending read tool calls in parallel
    pairs = await asyncio.gather(*[
        _run_read_tool_call(call, cfg, trace_id)
        for call in state["pending_tool_calls"]
    ])

    # OpenAI requires a role:"tool" message per tool_call_id
    tool_messages = [
        {"role": "tool", "tool_call_id": call_id, "content": json.dumps(result.payload)}
        for call_id, result in pairs
    ]
    new_executed = [*state["executed"], *(result for _, result in pairs)]
    return {
        "llm_messages": [*state["llm_messages"], *tool_messages],
        "executed": new_executed,
        "pending_tool_calls": [],
    }


def _route_react(state: _ReactState) -> str:
    if state["pending_tool_calls"] and len(state["executed"]) < _MAX_REACT_ITERATIONS:
        return "execute_tool"
    return END


_react_graph_builder = StateGraph(_ReactState)
_react_graph_builder.add_node("reason", _reason_node)
_react_graph_builder.add_node("execute_tool", _execute_tool_node)
_react_graph_builder.set_entry_point("reason")
_react_graph_builder.add_conditional_edges("reason", _route_react)
_react_graph_builder.add_edge("execute_tool", "reason")
_react_graph = _react_graph_builder.compile()


async def _react_loop(
    message: str,
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    session_messages: list[dict[str, str]],
    trace_id: str,
) -> tuple[list[AgentAction], list[AgentAction], str | None]:
    client = _get_openai_client()
    if client is None:
        logger.warning("agent: react_skipped trace_id=%s reason=no_openai_client", trace_id)
        return [], [], None

    model = settings.OPENAI_MODEL or os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    history = [m for m in session_messages[-8:] if m["role"] in ("user", "assistant")]

    llm_messages: list[dict[str, Any]] = [
        {"role": "system", "content": _SYSTEM_PROMPT},
        *history,
        {"role": "user", "content": message},
    ]
    logger.info("agent: react_start trace_id=%s model=%s history_turns=%d message_preview=%r",
                trace_id, model, len(history), message[:80])

    initial_state: _ReactState = {
        "llm_messages": llm_messages,
        "executed": [],
        "proposed": [],
        "pending_tool_calls": [],
        "direct_answer": None,
        "trace_id": trace_id,
    }
    config = {"configurable": {
        "client": client, "model": model,
        "db_session": db_session, "user_id": user_id, "state_id": state_id,
    }}
    final_state: _ReactState = await _react_graph.ainvoke(initial_state, config=config)

    executed, proposed = final_state["executed"], final_state["proposed"]
    direct_answer = final_state.get("direct_answer")
    logger.info("agent: react_complete trace_id=%s reads=%d writes=%d direct=%s",
                trace_id, len(executed), len(proposed), bool(direct_answer))
    return executed, proposed, direct_answer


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

def _ok_result(tool_name: str, payload: Any, message: str) -> AgentToolResult:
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
    params = action.parameters
    sc = {"db_session": db_session, "state_id": state_id, "user_id": user_id}
    uc = {"db_session": db_session, "user_id": user_id}

    if tool == "create_state":
        req = CreateStateInput.model_validate(params)
        db_obj = await create_state(db_session=db_session, state_schema=StateCreate(name=req.name, description=req.description), user_id=user_id)
        return _ok_result(tool, {"id": db_obj.id, "name": db_obj.name, "description": db_obj.description}, f"State '{req.name}' created.")
    if tool == "update_state":
        req = UpdateStateInput.model_validate(params)
        payload = await update_state_tool(**uc, state_id=req.state_id, name=req.name, description=req.description)
        return _ok_result(tool, payload, f"State {req.state_id} updated.") if payload else _err_result(tool, "State not found.")
    if tool == "get_states":
        payload = await get_states_tool(**uc)
        return _ok_result(tool, payload, f"States loaded: {len(payload)}.")
    if tool == "get_state_snapshot":
        return _ok_result(tool, await get_state_snapshot_tool(**sc), "State snapshot loaded.")
    if tool == "get_stocks":
        payload = await get_stocks_tool(**sc)
        return _ok_result(tool, payload, f"Stocks loaded: {len(payload)}.")
    if tool == "get_stock":
        payload = await get_stock_tool(**sc, stock_id=params["stock_id"])
        return _ok_result(tool, payload, "Stock loaded.") if payload else _err_result(tool, "Stock not found.")
    if tool == "get_auxiliary_variables":
        payload = await get_auxiliary_variables_tool(**sc)
        return _ok_result(tool, payload, f"Aux variables loaded: {len(payload)}.")
    if tool == "get_auxiliary_variable":
        payload = await get_auxiliary_variable_tool(**sc, variable_id=params["variable_id"])
        return _ok_result(tool, payload, "Auxiliary variable loaded.") if payload else _err_result(tool, "Auxiliary variable not found.")
    if tool == "get_operands_by_auxiliary_variable":
        payload = await get_operands_by_auxiliary_variable_tool(**uc, auxiliary_variable_id=params["auxiliary_variable_id"])
        return _ok_result(tool, payload, f"Operands loaded: {len(payload)}.")
    if tool == "get_flows":
        payload = await get_flows_tool(**sc)
        return _ok_result(tool, payload, f"Flows loaded: {len(payload)}.")
    if tool == "get_flow":
        payload = await get_flow_tool(**sc, flow_id=params["flow_id"])
        return _ok_result(tool, payload, "Flow loaded.") if payload else _err_result(tool, "Flow not found.")
    if tool == "get_operands_by_flow":
        payload = await get_operands_by_flow_tool(**uc, flow_id=params["flow_id"])
        return _ok_result(tool, payload, f"Operands loaded: {len(payload)}.")
    if tool == "create_stock":
        req = CreateStockInput.model_validate(params)
        payload = await create_stock_tool(**sc, name=req.name, initial_value=req.initial_value)
        return _ok_result(tool, payload, f"Stock '{req.name}' created.")
    if tool == "update_stock":
        req = UpdateStockInput.model_validate(params)
        payload = await update_stock_tool(**uc, stock_id=req.stock_id, name=req.name, initial_value=req.initial_value, description=req.description)
        return _ok_result(tool, payload, f"Stock {req.stock_id} updated.") if payload is not None else _err_result(tool, "Stock not found.")

    create_state_context = {
        "create_auxiliary_variable": (create_auxiliary_variable_tool, "Auxiliary variable created."),
        "create_flow": (create_flow_tool, "Flow created."),
    }
    create_user_context = {
        "create_auxiliary_variable_operand": (create_auxiliary_variable_operand_tool, "Auxiliary operand created."),
        "create_flow_operand": (create_flow_operand_tool, "Flow operand created."),
    }
    update_user_context = {
        "update_auxiliary_variable": (update_auxiliary_variable_tool, "Auxiliary variable updated.", "Auxiliary variable not found."),
        "update_flow": (update_flow_tool, "Flow updated.", "Flow not found."),
        "update_auxiliary_variable_operand": (update_auxiliary_variable_operand_tool, "Auxiliary operand updated.", "Auxiliary operand not found."),
        "update_flow_operand": (update_flow_operand_tool, "Flow operand updated.", "Flow operand not found."),
    }

    if tool in create_state_context:
        fn, msg = create_state_context[tool]
        return _ok_result(tool, await fn(**sc, **params), msg)
    if tool in create_user_context:
        fn, msg = create_user_context[tool]
        return _ok_result(tool, await fn(**uc, **params), msg)
    if tool in update_user_context:
        fn, ok_msg, err_msg = update_user_context[tool]
        payload = await fn(**uc, **params)
        return _ok_result(tool, payload, ok_msg) if payload is not None else _err_result(tool, err_msg)
    return _err_result(tool, f"Unsupported tool '{tool}'.")


async def _execute_action(
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    action: AgentAction,
    trace_id: str,
) -> AgentAction:
    logger.info(
        "agent: execute trace_id=%s action_id=%s tool=%s write=%s params=%s",
        trace_id, action.action_id, action.tool_name, action.write_action,
        json.dumps(action.parameters) if action.parameters else "{}",
    )
    _trace(trace_id, "execute_action",
           action_id=action.action_id,
           tool=action.tool_name,
           write=action.write_action,
           params=action.parameters)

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

        payload_summary = _summarise_payload(result.payload)
        logger.info(
            "agent: execute_result trace_id=%s action_id=%s tool=%s status=%s "
            "message=%r payload_summary=%s elapsed_ms=%d",
            trace_id, action.action_id, action.tool_name, action.status,
            result.user_message, payload_summary, elapsed_ms,
        )
        _trace(trace_id, "execute_result",
               action_id=action.action_id,
               tool=action.tool_name,
               status=action.status,
               result_message=result.user_message,
               payload_summary=payload_summary,
               full_payload=result.payload,
               elapsed_ms=elapsed_ms)
        return action

    except Exception:
        elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
        await db_session.rollback()
        action.status = "failed"
        action.result_message = _SAFE_ERROR_MESSAGE
        logger.exception(
            "agent: execute_exception trace_id=%s action_id=%s tool=%s elapsed_ms=%d",
            trace_id, action.action_id, action.tool_name, elapsed_ms,
        )
        return action


# ---------------------------------------------------------------------------
# Answer formatting
# ---------------------------------------------------------------------------

def _format_answer(
    executed_actions: list[AgentAction],
    proposed_actions: list[AgentAction],
    pending_confirmation: bool,
) -> str | None:
    """
    Returns a fixed base answer for deterministic cases, or None when the
    renderer should generate the answer freely from the tool payloads.
    """
    if pending_confirmation and proposed_actions:
        return "I prepared the changes you requested. Please review and click Confirm or Cancel below."
    if executed_actions:
        has_writes = any(action.write_action for action in executed_actions)
        if has_writes:
            return "Your requested changes were completed successfully."
        # Read-only turn: let the renderer answer from the actual payload data.
        return None
    return "I couldn't generate a safe proposal from your message alone. What variable name and approximate value should I draft? (If it should be a formula, tell me the operation too.)"


async def _generate_answer(
    message: str,
    executed_actions: list[AgentAction],
    trace_id: str,
) -> str:
    """Generate a natural-language answer from read-only tool results."""
    client = _get_openai_client()
    fallback = "I reviewed your model data. What would you like to do next?"
    if client is None:
        return fallback

    model = settings.OPENAI_MODEL or os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    executed_detail = [
        {"tool_name": a.tool_name, "status": a.status, "result_message": a.result_message, "payload": a.payload}
        for a in executed_actions
    ]
    prompt = (
        "You are Dotvector Copilot. The user asked a question and the system fetched live data. "
        "Answer directly from executed_actions — use concrete names and values. "
        "Do not say 'I reviewed your setup'. Do not expose internal IDs or tool names.\n\n"
        f"user_message={message}\nexecuted_actions={json.dumps(executed_detail)}"
    )

    logger.info("agent: renderer_start trace_id=%s executed=%d", trace_id, len(executed_actions))
    try:
        t0 = datetime.now(timezone.utc)
        completion = await client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": "You are Dotvector Copilot. Be helpful, concise and natural."},
                {"role": "user", "content": prompt},
            ],
            temperature=0.2,
        )
        content = completion.choices[0].message.content if completion.choices else None
        elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
        if content:
            logger.info("agent: renderer_ok trace_id=%s elapsed_ms=%d", trace_id, elapsed_ms)
            return content.strip()
        logger.warning("agent: renderer_empty trace_id=%s elapsed_ms=%d", trace_id, elapsed_ms)
    except Exception as exc:
        logger.warning("agent: renderer_error trace_id=%s error=%s:%s", trace_id, type(exc).__name__, exc)

    return fallback


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------

def _build_response(
    session_id: str,
    answer: str,
    session: SessionMemory,
    trace_id: str,
    pending_confirmation: bool = False,
    proposed_actions: list[AgentAction] | None = None,
    executed_actions: list[AgentAction] | None = None,
) -> dict[str, Any]:
    return {
        "session_id": session_id,
        "answer": answer,
        "messages": session.messages[-10:],
        "context": session.context,
        "pending_confirmation": pending_confirmation,
        "proposed_actions": [a.model_dump() for a in (proposed_actions or [])],
        "executed_actions": [a.model_dump() for a in (executed_actions or [])],
        "trace_id": trace_id,
        "langgraph_enabled": True,
        "llm_enabled": _get_openai_client() is not None,
        "llm_status_reason": _llm_status_reason(),
    }


async def run_agent(
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    session_id: str,
    message: str,
    confirm_action_ids: list[str] | None = None,
    cancel_pending: bool = False,
) -> dict[str, Any]:
    trace_id = uuid4().hex[:12]
    turn_start = datetime.now(timezone.utc)
    key = _session_key(user_id=user_id, state_id=state_id, session_id=session_id)
    session = _SESSIONS.setdefault(key, SessionMemory())
    session.messages.append({"role": "user", "content": message})
    logger.info("agent: turn_start trace_id=%s session=%s user=%d state=%d pending=%d msg=%r",
                trace_id, session_id, user_id, state_id, len(session.pending_actions), message[:80])

    executed_actions: list[AgentAction] = []
    proposed_actions: list[AgentAction] = []
    pending_confirmation = False
    direct_answer: str | None = None

    # ── Expired pending actions ───────────────────────────────────────────────
    if _has_expired_pending_actions(session):
        logger.info("agent: pending_expired trace_id=%s count=%d", trace_id, len(session.pending_actions))
        session.pending_actions = []
        session.pending_actions_created_at = None
        answer = "Pending actions expired for safety. Please request the action again."
        session.messages.append({"role": "assistant", "content": answer})
        return _build_response(session_id, answer, session, trace_id)

    # ── Cancel ────────────────────────────────────────────────────────────────
    if cancel_pending or _is_cancel_message(message):
        logger.info("agent: cancel trace_id=%s tools=%s",
                    trace_id, [a.tool_name for a in session.pending_actions])
        cancelled = [
            a.model_copy(update={"status": "cancelled", "result_message": "Cancelled by user."})
            for a in session.pending_actions
        ]
        session.pending_actions = []
        session.pending_actions_created_at = None
        answer = "Pending actions cancelled."
        session.messages.append({"role": "assistant", "content": answer})
        return _build_response(session_id, answer, session, trace_id, proposed_actions=cancelled)

    # ── Confirm pending actions ───────────────────────────────────────────────
    if session.pending_actions:
        selected = set(confirm_action_ids or [])
        is_confirm = _is_confirm_message(message)
        if is_confirm and not selected:
            selected = {a.action_id for a in session.pending_actions}

        if selected:
            logger.info("agent: confirm trace_id=%s selected=%d/%d",
                        trace_id, len(selected), len(session.pending_actions))
            remaining: list[AgentAction] = []
            for action in session.pending_actions:
                if action.action_id in selected:
                    executed_actions.append(await _execute_action(
                        db_session=db_session, user_id=user_id,
                        state_id=state_id, action=action, trace_id=trace_id,
                    ))
                else:
                    remaining.append(action)
            session.pending_actions = remaining
            if not session.pending_actions:
                session.pending_actions_created_at = None
            ok = sum(1 for a in executed_actions if a.status == "executed")
            logger.info("agent: confirm_done trace_id=%s ok=%d failed=%d remaining=%d",
                        trace_id, ok, len(executed_actions) - ok, len(session.pending_actions))
        else:
            logger.info("agent: awaiting_confirm trace_id=%s tools=%s",
                        trace_id, [a.tool_name for a in session.pending_actions])
            pending_confirmation = True
            proposed_actions = session.pending_actions

    # ── New turn: plan ────────────────────────────────────────────────────────
    if not session.pending_actions and not executed_actions and not pending_confirmation:
        logger.info("agent: react_dispatch trace_id=%s", trace_id)
        try:
            read_actions, write_proposals, direct_answer = await _react_loop(
                message=message, db_session=db_session, user_id=user_id,
                state_id=state_id, session_messages=session.messages, trace_id=trace_id,
            )
        except Exception as exc:
            read_actions, write_proposals, direct_answer = [], [], None
            logger.warning("agent: react_exception trace_id=%s error=%s:%s",
                           trace_id, type(exc).__name__, exc)
        executed_actions.extend(read_actions)
        if write_proposals:
            session.pending_actions = write_proposals[:_MAX_PENDING_ACTIONS]
            session.pending_actions_created_at = datetime.now(timezone.utc)
            pending_confirmation = True
            proposed_actions = session.pending_actions
            logger.info("agent: writes_staged trace_id=%s count=%d tools=%s",
                        trace_id, len(proposed_actions), [a.tool_name for a in proposed_actions])

    if pending_confirmation and not proposed_actions:
        proposed_actions = session.pending_actions

    # ── Render answer ─────────────────────────────────────────────────────────
    if direct_answer:
        # LLM answered directly without tool calls — use as-is
        answer = direct_answer
    else:
        base_answer = _format_answer(executed_actions, proposed_actions, pending_confirmation)
        if base_answer is None:
            # Read-only turn: synthesize a natural answer from the fetched data
            answer = await _generate_answer(
                message=message, executed_actions=executed_actions, trace_id=trace_id,
            )
        else:
            # Write/confirm turn: answer is deterministic, no LLM call needed
            answer = base_answer
    session.messages.append({"role": "assistant", "content": answer})
    turn_ms = int((datetime.now(timezone.utc) - turn_start).total_seconds() * 1000)
    logger.info("agent: turn_end trace_id=%s pending=%s executed=%d proposed=%d turn_ms=%d",
                trace_id, pending_confirmation, len(executed_actions), len(proposed_actions), turn_ms)

    return _build_response(session_id, answer, session, trace_id,
                           pending_confirmation=pending_confirmation,
                           proposed_actions=proposed_actions, executed_actions=executed_actions)