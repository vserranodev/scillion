from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import json
import logging
import operator
from typing import Annotated, Any
from uuid import uuid4
from datetime import datetime, timedelta, timezone
import sys
from langchain_anthropic import ChatAnthropic
from langchain_openai import ChatOpenAI
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph.message import add_messages

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from backend.schemas.agent import (
    AgentAction,
    AgentChatResponse,
    AgentSuggestion,
    AgentToolResult,
    ChatMessage,
    CreateAuxiliaryVariableInput,
    CreateAuxiliaryVariableOperandInput,
    CreateFlowInput,
    CreateFlowOperandInput,
    CreateStateInput,
    CreateStockInput,
    SimulationContext,
    ToolCall,
    UpdateAuxiliaryVariableInput,
    UpdateAuxiliaryVariableOperandInput,
    UpdateFlowInput,
    UpdateFlowOperandInput,
    UpdateStateInput,
    UpdateStockInput,
)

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

from langgraph.graph import StateGraph, END
from langchain_core.runnables import RunnableConfig

logger = logging.getLogger("uvicorn.error").getChild("agent")
logger.setLevel(logging.INFO)
if not any(isinstance(h, logging.StreamHandler) for h in logger.handlers):
    _stdout_handler = logging.StreamHandler(sys.stdout)
    _stdout_handler.setLevel(logging.INFO)
    logger.addHandler(_stdout_handler)
logger.propagate = True

_trace_logger = logging.getLogger("uvicorn.error").getChild("agent.trace")
_trace_handler = logging.StreamHandler(sys.stdout)
_trace_handler.setLevel(logging.DEBUG)
_trace_logger.addHandler(_trace_handler)
_trace_logger.propagate = False

def _llm_available() -> bool:
    return bool(settings.OPENAI_API_KEY)

def call_llm(model: str, temperature: float):
    return ChatOpenAI(
        model_name=model,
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



_SESSIONS: dict[str, SessionMemory] = {}

@dataclass
class SessionMemory:
    messages: list[ChatMessage] = field(default_factory=list)
    context: dict[str, Any] = field(default_factory=dict)
    pending_actions: list[AgentAction] = field(default_factory=list)
    pending_actions_created_at: datetime | None = None



# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

_MAX_PENDING_ACTIONS = 10
_MAX_PLANNED_ACTIONS = 12
_MAX_REACT_ITERATIONS = 6
_PENDING_ACTIONS_TTL_MINUTES = 10
_SAFE_ERROR_MESSAGE = "Request could not be completed. Please review input values and try again."

# Write tools: validated by Pydantic schema (type coercion + constraints).
_WRITE_TOOL_SCHEMAS: dict[str, type[BaseModel]] = {
    "create_state": CreateStateInput,
    "update_state": UpdateStateInput,
    "create_stock": CreateStockInput,
    "update_stock": UpdateStockInput,
    "create_auxiliary_variable": CreateAuxiliaryVariableInput,
    "update_auxiliary_variable": UpdateAuxiliaryVariableInput,
    "create_flow": CreateFlowInput,
    "update_flow": UpdateFlowInput,
    "create_flow_operand": CreateFlowOperandInput,
    "update_flow_operand": UpdateFlowOperandInput,
    "create_auxiliary_variable_operand": CreateAuxiliaryVariableOperandInput,
    "update_auxiliary_variable_operand": UpdateAuxiliaryVariableOperandInput,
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
# ---------------------------------------------------------------------------
# Session helpers
# ---------------------------------------------------------------------------

def _session_key(user_id: int, state_id: int, session_id: str) -> str:
    return f"{user_id}:{state_id}:{session_id}"


def update_session_context(user_id: int, state_id: int, session_id: str = "default", **context: Any) -> None:
    key = _session_key(user_id=user_id, state_id=state_id, session_id=session_id)
    session = _SESSIONS.setdefault(key, SessionMemory())
    session.context.update(context)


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


def _has_expired_pending_actions(session: SessionMemory) -> bool:
    if not session.pending_actions or session.pending_actions_created_at is None:
        return False
    return datetime.now(timezone.utc) - session.pending_actions_created_at > timedelta(minutes=_PENDING_ACTIONS_TTL_MINUTES)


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

_SYSTEM_PROMPT = f"""You are a Dotvector assistant, an expert for building System Dynamics simulation models.

## Domain vocabulary — never confuse these

- **State**: the top-level model container. Every stock, flow, and auxiliary variable belongs to a state.
- **Stock**: an accumulator that holds a quantity over time (e.g. Population, Capital, Inventory). Has an `initial_value`.
- **Flow**: a rate that increases or decreases a stock each time step (e.g. BirthRate, Depreciation). Belongs to one stock via `stock_id`. Has an optional `operation` string (e.g. `"multiply"`).
- **Auxiliary variable**: a named coefficient or intermediate value used by flows (e.g. birth_rate_coefficient = 0.03). Has a `value` and optional `operation`.
- **Operand**: a connection that wires a stock or auxiliary variable as an input to a flow or auxiliary variable. Operands have a `position` (0-based index) that defines the order of inputs.

## Naming conventions

- Use snake_case for all names: `birth_rate`, `susceptible_population`.
- Coefficient names must be prefixed with their target: `population_birth_rate_coefficient`.
- Encode operators in names: `_*_` = multiply, `_pow_` = exponent. Display as symbols to users.
- Never use spaces or special characters in names.

## How to behave

**Reading context:**
- Always call `get_state_snapshot` before proposing changes when the user's request is ambiguous or refers to existing elements by name.
- Use `get_stocks`, `get_flows`, `get_auxiliary_variables` to get real IDs before writing — never invent IDs.
- For a focused lookup, prefer `get_stock`, `get_flow`, or `get_auxiliary_variable` over fetching all.

**Proposing changes:**
- ALL writes — including creating a new state — must go through `propose_changes`. Never call a write tool directly.
- Group all related writes into a single `propose_changes` call. Do not call it more than once per turn.
- Always use real IDs obtained from read results. If you cannot find a required ID, ask the user to clarify.
- Maximum {_MAX_PLANNED_ACTIONS} write proposals per turn.

**Answering questions:**
- If the user asks a conceptual or platform question you can answer without data, do so directly — no tool calls needed.
- When reporting model contents, use names not IDs. Render `_x_` as `×` and `_pow_` as `^` for readability.

## Scenario examples

**1. Creating a new state (model container)**
> "Create a new state called Predator-Prey with a good description."
→ No read needed. Call `propose_changes` with: `create_state`, name="Predator-Prey", description="A Lotka-Volterra predator-prey model simulating population dynamics between two interacting species."

**2. Building a model from scratch**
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


class _ReactState(BaseModel):
    model_config = {"arbitrary_types_allowed": True}

    messages: Annotated[list[BaseMessage], add_messages] = Field(default_factory=list)
    executed: Annotated[list[AgentAction], operator.add] = Field(default_factory=list)
    proposed: list[AgentAction] = Field(default_factory=list)
    pending_tool_calls: list[ToolCall] = Field(default_factory=list)
    direct_answer: str | None = None
    trace_id: str = ""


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


async def _inference(state: _ReactState, config: RunnableConfig) -> dict:
    config = config["configurable"]
    trace_id = state.trace_id
    iteration = len(state.executed)

    t0 = datetime.now(timezone.utc)
    try:
        response: AIMessage = await config["model"].ainvoke(state.messages)
    except Exception as exc:
        logger.warning("agent: react_llm_error trace_id=%s iter=%d error=%s:%s",
                       trace_id, iteration, type(exc).__name__, exc)
        return {
            "pending_tool_calls": [],
            "direct_answer": f"The AI service is temporarily unavailable ({type(exc).__name__}). Please try again.",
        }

    elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
    logger.info("agent: react_llm_response trace_id=%s iter=%d elapsed_ms=%d tool_calls=%d",
                trace_id, iteration, elapsed_ms, len(response.tool_calls or []))

    if not response.tool_calls:
        content_preview = (response.content or "")[:200]
        logger.info("agent: react_direct_answer trace_id=%s iter=%d chars=%d preview=%r",
                    trace_id, iteration, len(response.content or ""), content_preview)
        return {"messages": [response], "pending_tool_calls": [], "direct_answer": response.content}

    # propose_changes is terminal — parse proposals and stop
    for tc in response.tool_calls:
        if tc["name"] == "propose_changes":
            proposed = _get_write_action_proposals(tc["args"].get("actions", []), trace_id)
            logger.info("agent: react_done trace_id=%s iter=%d reads=%d writes=%d",
                        trace_id, iteration, len(state.executed), len(proposed))
            return {"messages": [response], "proposed": proposed, "pending_tool_calls": []}

    # All other calls are read tools — execute them next
    read_calls = [
        ToolCall(id=tc["id"], name=tc["name"], args=tc["args"])
        for tc in response.tool_calls
        if tc["name"] in _READ_TOOLS
    ]
    return {"messages": [response], "pending_tool_calls": read_calls}


async def _run_read_tool_call(
    call: ToolCall, config: dict[str, Any], trace_id: str
) -> tuple[str, AgentAction]:
    """Execute one read tool call, return (tool_call_id, result)."""
    act = _action(call.name, False, _validate_action_parameters(call.name, call.args) if call.args else {})
    result = await _execute_action(
        db_session=config["db_session"], user_id=config["user_id"],
        state_id=config["state_id"], action=act, trace_id=trace_id,
    )
    payload_preview = json.dumps(result.payload)[:120] if result.payload else "null"
    logger.info("agent: react_read_result trace_id=%s tool=%s status=%s payload=%s",
                trace_id, call.name, result.status, payload_preview)
    return call.id, result


async def _execute_tool_node(state: _ReactState, config: RunnableConfig) -> dict:
    cfg = config["configurable"]
    trace_id = state.trace_id

    # Execute all pending read tool calls in parallel
    pairs = await asyncio.gather(*[
        _run_read_tool_call(call, cfg, trace_id)
        for call in state.pending_tool_calls
    ])

    tool_messages = [
        ToolMessage(
            content=json.dumps(result.payload) if result.payload is not None else "{}",
            tool_call_id=call_id,
        )
        for call_id, result in pairs
    ]
    return {
        "messages": tool_messages,
        "executed": [result for _, result in pairs],
        "pending_tool_calls": [],
    }


def _route_react(state: _ReactState) -> str:
    if state.pending_tool_calls and len(state.executed) < _MAX_REACT_ITERATIONS:
        return "execute_tool"
    return END


_react_graph_builder = StateGraph(_ReactState)
_react_graph_builder.add_node("reason", _inference)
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
    session_messages: list[ChatMessage],
    trace_id: str,
) -> tuple[list[AgentAction], list[AgentAction], str | None]:

    model_name = settings.OPENAI_MODEL
    model = call_llm(model=model_name, temperature=0.0).bind_tools(_TOOL_SCHEMAS)

    history = session_messages[-8:]
    initial_messages: list[BaseMessage] = [
        SystemMessage(content=_SYSTEM_PROMPT),
        *[
            HumanMessage(content=m.content) if m.role == "user" else AIMessage(content=m.content)
            for m in history
        ],
        HumanMessage(content=message),
    ]
    logger.info("agent: react_start trace_id=%s model=%s history_turns=%d message_preview=%r",
                trace_id, model_name, len(history), message[:80])

    initial_state = _ReactState(messages=initial_messages, trace_id=trace_id)
    config = {"configurable": {
        "model": model,
        "db_session": db_session, "user_id": user_id, "state_id": state_id,
    }}
    final_state = _ReactState.model_validate(await _react_graph.ainvoke(initial_state, config=config))

    executed, proposed = final_state.executed, final_state.proposed
    direct_answer = final_state.direct_answer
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
    p = action.parameters
    sc = {"db_session": db_session, "state_id": state_id, "user_id": user_id}
    uc = {"db_session": db_session, "user_id": user_id}

    # --- Reads ---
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
        return success_result(tool, payload, f"{label} loaded.") if payload else _err_result(tool, f"{label} not found.")
    if tool in _OPERAND_READS_UC:
        fn, key = _OPERAND_READS_UC[tool]
        payload = await fn(**uc, **{key: p[key]})
        return success_result(tool, payload, f"Operands loaded: {len(payload)}.")

    # --- Writes ---
    if tool == "create_state":
        w = CreateStateInput.model_validate(p)
        db_obj = await create_state(db_session=db_session, state_schema=StateCreate(name=w.name, description=w.description), user_id=user_id)
        return success_result(tool, {"id": db_obj.id, "name": db_obj.name, "description": db_obj.description}, f"State '{w.name}' created.")
    if tool == "update_state":
        w = UpdateStateInput.model_validate(p)
        payload = await update_state_tool(**uc, state_id=w.state_id, name=w.name, description=w.description)
        return success_result(tool, payload, "State updated.") if payload else _err_result(tool, "State not found.")
    if tool == "create_stock":
        w = CreateStockInput.model_validate(p)
        payload = await create_stock_tool(**sc, name=w.name, initial_value=w.initial_value)
        return success_result(tool, payload, f"Stock '{w.name}' created.")
    if tool == "update_stock":
        w = UpdateStockInput.model_validate(p)
        payload = await update_stock_tool(**uc, stock_id=w.stock_id, name=w.name, initial_value=w.initial_value, description=w.description)
        return success_result(tool, payload, "Stock updated.") if payload is not None else _err_result(tool, "Stock not found.")
    if tool == "create_auxiliary_variable":
        w = CreateAuxiliaryVariableInput.model_validate(p)
        payload = await create_auxiliary_variable_tool(**sc, name=w.name, value=w.value, operation=w.operation, description=w.description)
        return success_result(tool, payload, f"Auxiliary variable '{w.name}' created.")
    if tool == "update_auxiliary_variable":
        w = UpdateAuxiliaryVariableInput.model_validate(p)
        payload = await update_auxiliary_variable_tool(**uc, variable_id=w.variable_id, name=w.name, value=w.value, operation=w.operation, description=w.description)
        return success_result(tool, payload, "Auxiliary variable updated.") if payload is not None else _err_result(tool, "Auxiliary variable not found.")
    if tool == "create_flow":
        w = CreateFlowInput.model_validate(p)
        payload = await create_flow_tool(**sc, stock_id=w.stock_id, name=w.name, operation=w.operation, description=w.description)
        return success_result(tool, payload, f"Flow '{w.name}' created.")
    if tool == "update_flow":
        w = UpdateFlowInput.model_validate(p)
        payload = await update_flow_tool(**uc, flow_id=w.flow_id, stock_id=w.stock_id, name=w.name, operation=w.operation, description=w.description)
        return success_result(tool, payload, "Flow updated.") if payload is not None else _err_result(tool, "Flow not found.")
    if tool == "create_flow_operand":
        w = CreateFlowOperandInput.model_validate(p)
        payload = await create_flow_operand_tool(**uc, flow_id=w.flow_id, position=w.position, operand_stock_id=w.operand_stock_id, operand_auxiliary_variable_id=w.operand_auxiliary_variable_id)
        return success_result(tool, payload, "Flow operand created.")
    if tool == "update_flow_operand":
        w = UpdateFlowOperandInput.model_validate(p)
        payload = await update_flow_operand_tool(**uc, operand_id=w.operand_id, position=w.position, operand_stock_id=w.operand_stock_id, operand_auxiliary_variable_id=w.operand_auxiliary_variable_id)
        return success_result(tool, payload, "Flow operand updated.") if payload is not None else _err_result(tool, "Flow operand not found.")
    if tool == "create_auxiliary_variable_operand":
        w = CreateAuxiliaryVariableOperandInput.model_validate(p)
        payload = await create_auxiliary_variable_operand_tool(**uc, auxiliary_variable_id=w.auxiliary_variable_id, position=w.position, operand_stock_id=w.operand_stock_id, operand_auxiliary_variable_id=w.operand_auxiliary_variable_id)
        return success_result(tool, payload, "Auxiliary variable operand created.")
    if tool == "update_auxiliary_variable_operand":
        w = UpdateAuxiliaryVariableOperandInput.model_validate(p)
        payload = await update_auxiliary_variable_operand_tool(**uc, operand_id=w.operand_id, position=w.position, operand_stock_id=w.operand_stock_id, operand_auxiliary_variable_id=w.operand_auxiliary_variable_id)
        return success_result(tool, payload, "Auxiliary variable operand updated.") if payload is not None else _err_result(tool, "Auxiliary variable operand not found.")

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
        if action.write_action and action.status == "executed":
            await db_session.commit()

        logger.info(
            "agent: execute_result trace_id=%s action_id=%s tool=%s status=%s "
            "message=%r elapsed_ms=%d",
            trace_id, action.action_id, action.tool_name, action.status,
            result.user_message, elapsed_ms,
        )
        _trace(trace_id, "execute_result",
               action_id=action.action_id,
               tool=action.tool_name,
               status=action.status,
               result_message=result.user_message,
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
    return "I couldn't build a safe proposal from that. Could you clarify the name and value? If it's a formula, include the operation too."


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

    model_name = settings.OPENAI_MODEL
    model = call_llm(model=model_name, temperature=0.2)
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

def _build_response(
    session_id: str,
    answer: str,
    session: SessionMemory,
    trace_id: str,
    pending_confirmation: bool = False,
    proposed_actions: list[AgentAction] | None = None,
    executed_actions: list[AgentAction] | None = None,
) -> AgentChatResponse:
    return AgentChatResponse(
        session_id=session_id,
        answer=answer,
        messages=session.messages[-10:],
        context=session.context,
        pending_confirmation=pending_confirmation,
        proposed_actions=proposed_actions or [],
        executed_actions=executed_actions or [],
        trace_id=trace_id,
        langgraph_enabled=True,
        llm_enabled=(_llm_ok := _llm_available()),
        llm_status_reason="ok" if _llm_ok else "missing_model_api_key",
    )


async def run_agent(
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    session_id: str,
    message: str,
    confirm_action_ids: list[str] | None = None,
    cancel_pending: bool = False,
) -> AgentChatResponse:
    trace_id = uuid4().hex[:12]
    turn_start = datetime.now(timezone.utc)
    key = _session_key(user_id=user_id, state_id=state_id, session_id=session_id)
    session = _SESSIONS.setdefault(key, SessionMemory())
    session.messages.append(ChatMessage(role="user", content=message))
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
        session.messages.append(ChatMessage(role="assistant", content=answer))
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
        session.messages.append(ChatMessage(role="assistant", content=answer))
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
        except Exception:
            read_actions, write_proposals, direct_answer = [], [], None
            logger.exception("agent: react_exception trace_id=%s", trace_id)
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
        logger.info("agent: answer_path trace_id=%s path=direct chars=%d", trace_id, len(answer))
    else:
        base_answer = _format_answer(executed_actions, proposed_actions, pending_confirmation)
        if base_answer is None:
            # Read-only turn: synthesize a natural answer from the fetched data
            answer = await _generate_answer(
                message=message, executed_actions=executed_actions, trace_id=trace_id,
            )
            logger.info("agent: answer_path trace_id=%s path=renderer chars=%d", trace_id, len(answer))
        else:
            # Write/confirm turn: answer is deterministic, no LLM call needed
            answer = base_answer
            logger.info("agent: answer_path trace_id=%s path=deterministic chars=%d", trace_id, len(answer))
    session.messages.append(ChatMessage(role="assistant", content=answer))
    turn_ms = int((datetime.now(timezone.utc) - turn_start).total_seconds() * 1000)
    logger.info("agent: turn_end trace_id=%s pending=%s executed=%d proposed=%d turn_ms=%d",
                trace_id, pending_confirmation, len(executed_actions), len(proposed_actions), turn_ms)

    return _build_response(session_id, answer, session, trace_id,
                           pending_confirmation=pending_confirmation,
                           proposed_actions=proposed_actions, executed_actions=executed_actions)