from __future__ import annotations

import asyncio
import inspect
import json
import logging
import re
from typing import Any
from uuid import uuid4
from datetime import datetime, timedelta, timezone
import sys
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langchain.chat_models import init_chat_model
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
    CreateParameterInput,
    DeleteParameterInput,
    DeleteStateInput,
    SimulationContext,
    ToolCall,
    UpdateParameterInput,
    UpdateStateInput,
    ScheduleOperationInput,
)

from backend.config import settings
from models.crud.agent import (
    create_parameter_tool,
    delete_parameter_tool,
    delete_state_tool,
    get_last_simulation_tool,
    get_parameter_tool,
    get_parameters_tool,
    get_state_snapshot_tool,
    get_states_tool,
    list_simulations_tool,
    update_parameter_tool,
    update_state_tool,
)
from models.crud.state import create_state
from langgraph.graph import StateGraph, END
from langgraph.errors import GraphRecursionError
from langgraph.types import RetryPolicy
from anthropic import APIStatusError as _AnthropicAPIStatusError
from langchain_core.runnables import RunnableConfig


logger = logging.getLogger("uvicorn.error").getChild("agent")

def _jdumps(obj: Any) -> str:
    """json.dumps that safely serialises datetime/date objects."""
    return json.dumps(obj, default=lambda o: o.isoformat() if hasattr(o, "isoformat") else str(o))
logger.setLevel(logging.INFO)
logger.propagate = True

_trace_logger = logging.getLogger("uvicorn.error").getChild("agent.trace")
_trace_handler = logging.StreamHandler(sys.stdout)
_trace_handler.setLevel(logging.DEBUG)
_trace_logger.addHandler(_trace_handler)
_trace_logger.propagate = False

def _llm_available() -> bool:
    return bool(settings.ANTHROPIC_API_KEY or settings.OPENAI_API_KEY)

def _llm(model: str = settings.ANTHROPIC_MODEL, temperature: float = 0.0):
    return init_chat_model(model=model, temperature=temperature, api_key=settings.ANTHROPIC_API_KEY or "", max_retries=5)


def _trace(trace_id: str, tag: str, **fields: Any) -> None:
    """Emit a single DEBUG reasoning-trace line. No-op when tracing is off."""
    parts = [f"[{trace_id}] {tag}"]
    for key, value in fields.items():
        if isinstance(value, str) and len(value) > 300:
            value = value[:300] + "..."
        parts.append(f"{key}={value!r}")
    _trace_logger.debug(" | ".join(parts))


def _latest_user_message(messages: list) -> str:
    """Return the text content of the most recent HumanMessage, or an empty string."""
    content = next((m.content for m in reversed(messages) if isinstance(m, HumanMessage)), "")
    return content if isinstance(content, str) else ""



# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

_MAX_PENDING_ACTIONS = 10
_MAX_PLANNED_ACTIONS = 10
_PENDING_ACTIONS_TTL_MINUTES = 30
_SAFE_ERROR_MESSAGE = "Request could not be completed. Please review input values and try again."

# Write tools: validated by Pydantic schema (type coercion + constraints).
_WRITE_TOOL_SCHEMAS: dict[str, type[BaseModel]] = {
    "create_state": StateCreate,
    "update_state": UpdateStateInput,
    "delete_state": DeleteStateInput,
    "create_parameter": CreateParameterInput,
    "update_parameter": UpdateParameterInput,
    "delete_parameter": DeleteParameterInput,
    "schedule_operation": ScheduleOperationInput,
}

_READ_TOOL_ALLOWED_PARAMS: dict[str, set[str]] = {
    "get_state_snapshot": set(),
    "get_last_simulation": set(),
    "get_states": set(),
    "get_parameters": {"kind"},
    "get_parameter": {"parameter_id"},
    "run_simulation":  {"steps", "dt", "constraints", "overrides", "show_table"},
    "list_simulations": set(),
    "list_operations": set(),
    "list_checkpoints": set(),
    "get_operation":    {"operation_id", "name"},
    "run_calibration":  {"observed", "simulation_id"},
    "load_external_values": set(),
    "apply_calibration": {"apply_all"},
    "render":          {"format", "title", "series", "x_label", "y_label", "cards", "headers", "rows"},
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
        "agent: analyze_simulation source=%s target_value=%.4f flat=%s exploding=%s",
        context.source, context.target_value, flat_parameters, exploding_parameters,
    )

    # Pattern recognition source
    if context.source == "patterns":
        if context.target_value < 0:
            findings.append(f"R2 is negative ({context.target_value:.4f}), discovery quality is poor.")
            actions.append("Reduce threshold and start with degree 2.")
            return AgentSuggestion(status="critical", findings=findings, actions=actions, confidence=0.92)
        if context.target_value < 0.8:
            findings.append(f"R2 below acceptance threshold ({context.target_value:.4f}).")
            actions.append("Tune threshold/degree before applying.")
            return AgentSuggestion(status="warning", findings=findings, actions=actions, confidence=0.82)
        findings.append(f"R2 looks healthy ({context.target_value:.4f}).")
        actions.append("Proceed if equations are semantically correct.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.78)

        # Simulation source
    if context.source == "simulate":
        findings.append(f"Latest target value: {context.target_value:.4f}.")
        actions.append("Compare against baseline run and adjust steps/dt.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.68)

        # Check exploding parameters in simulation run
    if exploding_parameters:
        findings.append(f"Potential exploding updates in: {', '.join(exploding_parameters)}.")
        actions.append("Lower learning rate or reduce epochs.")

        # Check for flat parameters in simulation run
    if flat_parameters:
        findings.append(f"Flat/no-movement parameters: {', '.join(flat_parameters)}.")
        actions.append("Check parameter sensitivity.")

        # Check findings
    if not findings:
        findings.append("Optimization trajectory looks stable.")
        actions.append("Consider early stopping based on convergence.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.75)

        # Return suggestion
    return AgentSuggestion(
        status="critical" if exploding_parameters else "warning",
        findings=findings,
        actions=actions,
        confidence=0.86 if exploding_parameters else 0.72,
    )


# ---------------------------------------------------------------------------
# History aggregation
# ---------------------------------------------------------------------------

def _agg_history(raw: dict, axis0_labels: list[str] | None = None, axis1_length: int | None = None) -> dict:
    """Normalize history to {name: [float, ...]} or {name: {scenario: [float, ...]}} for multi-index."""
    import numpy as np
    is_multi_index = bool(axis0_labels and axis1_length)
    out: dict = {}
    for name, series in raw.items():
        if not series:
            out[name] = []
        elif isinstance(series[0], (list, tuple)):
            if is_multi_index and axis0_labels is not None and axis1_length is not None and len(series[0]) == len(axis0_labels) * axis1_length:
                out[name] = {
                    axis0_labels[i]: [
                        round(float(np.mean(step[i * axis1_length:(i + 1) * axis1_length])), 4)
                        for step in series
                    ]
                    for i in range(len(axis0_labels))
                }
            else:
                out[name] = [float(np.mean(v)) for v in series]
        else:
            out[name] = [float(np.mean(v)) if isinstance(v, (list, tuple)) else float(v) for v in series]
    return out


# ---------------------------------------------------------------------------
# Action helpers
# ---------------------------------------------------------------------------

def _msg_text(resp: "AIMessage") -> str:
    """Extract plain text from an AIMessage — handles both str and list[ContentPart] content."""
    content = resp.content
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    return ""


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
# ReAct graph — LangGraph - Agent native tool calling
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
        "name": "get_last_simulation",
        "description": "Get a summary of the most recent completed simulation: per-variable initial, final, min, and max values. Use when the user references simulation results or asks for behaviour-based suggestions.",
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "list_simulations",
        "description": "List all saved simulations for the current model with their ID, name, step count, and timestamp. Use this to find a specific simulation the user references by name or date before calling run_calibration with a simulation_id.",
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "list_operations",
        "description": (
            "List all scheduled operations (simulations with a time_config) across all models for this user. "
            "Returns each operation's ID, model name, steps, status, current_step, timestep_unit, and scheduled start_time. "
            "Call this when the user asks about scheduled or recurring runs, wants to check operation status, "
            "or wants to see what is coming up."
        ),
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "get_operation",
        "description": (
            "Fetch a single scheduled operation by ID or name. Returns full details including status, "
            "steps, current_step, timestep_unit, start_time, and simulation results/history. "
            "Call this when the user references a specific operation by ID or name and wants details about it."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "operation_id": {"type": "integer", "description": "Exact operation ID."},
                "name":         {"type": "string",  "description": "Operation name (partial, case-insensitive)."},
            },
            "required": [],
        },
    }},
    {"type": "function", "function": {
        "name": "list_checkpoints",
        "description": (
            "List recent simulation checkpoints across all models for this user, newest first. "
            "Each checkpoint includes the model name, simulation name, status, steps, current_step, "
            "and a notification field that contains anomaly signals (variables that changed by >30% in a single step). "
            "Call this when the user asks about drift, anomalies, daily signals, how models are tracking, "
            "or whether anything looks off in recent runs — especially from the Operations page where no model is open."
        ),
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "get_parameters",
        "description": (
            "Get all parameters in the model. Returns both stateful (accumulators) and stateless (constants and functions). "
            "Each parameter has: id, name, kind ('stateful'|'stateless'), value, operation (formula or null), description. "
            "Use this to inspect the model structure, find IDs, or check current values before proposing changes."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "kind": {
                    "type": "string",
                    "enum": ["stateful", "stateless"],
                    "description": "Optional filter. Omit to get all parameters."
                }
            },
            "required": [],
        },
    }},
    {"type": "function", "function": {
        "name": "get_parameter",
        "description": "Get a single parameter by ID. Returns full detail including kind, value, operation, and description.",
        "parameters": {"type": "object", "properties": {"parameter_id": {"type": "integer"}}, "required": ["parameter_id"]},
    }},
    {"type": "function", "function": {
        "name": "get_states",
        "description": "Get all simulation models (states) belonging to the current user.",
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "run_simulation",
        "description": (
            "Run a forward simulation of the current model (max 50 steps) and return final parameter values "
            "and a per-variable trajectory summary. Call this when the user asks to simulate, run, or execute "
            "the model — with or without a step count or constraints. "
            "If the user requests more than 50 steps, do NOT call this tool — instead tell them to run the "
            "full simulation from the UI panel, then come back and ask you to analyse it; you can fetch the "
            "results with get_last_simulation."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "steps":       {"type": "integer", "description": "Number of simulation steps (1–50). Use 12 if not specified."},
                "dt":          {"type": "number",  "description": "Time delta per step. Default 1.0."},
                "constraints": {
                    "type": "object",
                    "description": (
                        "Optional parameter constraints as {parameter_name: {\"min\": float, \"max\": float}}. "
                        "Both min and max are optional. "
                        "E.g. {\"population\": {\"min\": 0, \"max\": 1000000}, \"growth_rate\": {\"max\": 0.5}}."
                    ),
                    "additionalProperties": {
                        "type": "object",
                        "properties": {
                            "min": {"type": "number"},
                            "max": {"type": "number"},
                        },
                        "additionalProperties": False,
                    },
                },
                "overrides": {
                    "type": "object",
                    "description": (
                        "Temporary parameter overrides for this simulation only. "
                        "{parameter_name: numeric_value}. Applied in-memory before simulating — "
                        "does NOT modify the saved model. Use for what-if scenarios, "
                        "e.g. {\"supplier_disruption_risk\": 0.30}."
                    ),
                    "additionalProperties": {"type": "number"},
                },
                "show_table": {
                    "type": "boolean",
                    "description": (
                        "Whether to display the numeric trajectory summary table alongside the chart. "
                        "Set true ONLY when the user explicitly asks to see the numbers, values, or a breakdown table. "
                        "Leave false (default) for all other cases including analysis, explanation, or just running the simulation — "
                        "the chart already provides the visual context; the analysis should be in your text response."
                    ),
                },
            },
            "required": [],
        },
    }},
    {"type": "function", "function": {
        "name": "run_calibration",
        "description": (
            "Compare observed real-world values against a saved simulation and return: "
            "overall drift %, per-variable drift, and a ranked list of suggested parameter adjustments "
            "ordered by their share of the total gradient-weighted influence signal. "
            "Call this when the user provides real measurements and wants to know why the simulation "
            "diverges, or which variables to adjust to close the gap. "
            "If the user references a specific simulation (by name, date, or ID), pass simulation_id. "
            "Otherwise omit it and the most recent completed simulation is used. "
            "Do NOT invent adjustment values — always surface the suggestions returned by this tool."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "observed": {
                    "type": "object",
                    "description": (
                        "Observed real-world values by variable name, compared against the last step "
                        "of the target simulation. E.g. {\"revenue\": 128000, \"customers\": 572}. "
                        "Use the exact snake_case names the variables have in the model."
                    ),
                    "additionalProperties": {"type": "number"},
                },
                "step": {
                    "type": "integer",
                    "description": (
                        "The simulation step index to compare against. "
                        "Use the step number the user mentions — e.g. 'at step 4', 'month 12', 'year 3'. "
                        "Omit to compare against the last step of the simulation."
                    ),
                },
                "simulation_id": {
                    "type": "integer",
                    "description": (
                        "ID of the specific simulation to calibrate against. "
                        "Omit to use the most recent completed simulation. "
                        "The simulation_id is returned by run_simulation and get_last_simulation."
                    ),
                },
            },
            "required": ["observed"],
        },
    }},
    {"type": "function", "function": {
        "name": "load_external_values",
        "description": (
            "Fetch live values from all configured external data sources (REST APIs, webhooks) and "
            "update the current model's parameter values in the database. "
            "Call this BEFORE run_simulation when the user mentions syncing, updating with real data, "
            "refreshing from live sources, or asks to run with current data. "
            "No parameters needed — it syncs all variables that have a data source configured."
        ),
        "parameters": {"type": "object", "properties": {}, "required": []},
    }},
    {"type": "function", "function": {
        "name": "apply_calibration",
        "description": (
            "Apply the calibration suggestions from the most recent run_calibration result to the "
            "database — updating parameter values. "
            "Call this after run_calibration when the user agrees to apply the suggested adjustments. "
            "Set apply_all=true to apply all suggestions, or omit it (defaults to true)."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "apply_all": {
                    "type": "boolean",
                    "description": "Apply all suggestions from the last calibration run. Defaults to true.",
                },
            },
            "required": [],
        },
    }},
    {"type": "function", "function": {
        "name": "render",
        "description": (
            "Render a visual block inline in the chat. Use when the user asks to plot, visualise, chart, "
            "display, or show any data as a formatted component. Choose the best format for the data:\n"
            "- 'chart': line chart — best for time-series, trajectories, or comparing values across steps\n"
            "- 'metric_cards': card grid — best for a small set of named values (parameters, KPIs)\n"
            "- 'table': structured table — best for model entity lists, structure overviews, or any tabular comparison"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "format": {
                    "type": "string",
                    "enum": ["chart", "metric_cards", "table"],
                    "description": (
                        "The visual format to render:\n"
                        "- 'chart': line chart for time-series or multi-step trajectories\n"
                        "- 'metric_cards': card grid for named values (e.g. current parameter values, summary)\n"
                        "- 'table': structured table for model entity lists, comparisons, or any tabular data"
                    ),
                },
                "title": {"type": "string", "description": "Title shown above the block."},
                "x_label": {"type": "string", "description": "X-axis label (chart only, optional)."},
                "y_label": {"type": "string", "description": "Y-axis label (chart only, optional)."},
                "series": {
                    "type": "array",
                    "description": "Data series for 'chart' format. Each is one line.",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name":   {"type": "string"},
                            "values": {"type": "array", "items": {"type": "number"}},
                        },
                        "required": ["name", "values"],
                    },
                },
                "cards": {
                    "type": "array",
                    "description": "Cards for 'metric_cards' format. Each card shows a label and value.",
                    "items": {
                        "type": "object",
                        "properties": {
                            "label": {"type": "string"},
                            "value": {"type": "number"},
                            "delta": {"type": "number", "description": "Optional change value (positive = up, negative = down)."},
                            "unit":  {"type": "string", "description": "Optional unit suffix (e.g. '%', 'kg', '$')."},
                        },
                        "required": ["label", "value"],
                    },
                },
                "headers": {
                    "type": "array",
                    "description": "Column headers for 'table' format.",
                    "items": {"type": "string"},
                },
                "rows": {
                    "type": "array",
                    "description": "Rows for 'table' format. Each row is an array of cell values (string or number).",
                    "items": {"type": "array", "items": {"type": ["string", "number"]}},
                },
            },
            "required": ["format", "title"],
        },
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
                                    "create_state: name (str, required), description (str, optional), dimensionality (int, default 1 — number of parallel simulation paths);\n"
                                    "update_state: state_id (int, required), name (str, optional), description (str, optional), dimensionality (int, optional), labels (list[str] | list[list[str]], optional), dimension_deviations (list[float], optional);\n"
                                    "create_parameter: name (str, required), kind (str, required — 'stateful' for parameters whose value carries forward through time; 'stateless' for parameters recomputed fresh each step or held as a fixed constant), value (float or list[float], required for stateless — use a realistic domain default, NEVER 0 unless genuinely zero; e.g. rate=0.03, cost=50, probability=0.1; for stateful use the initial value), operation (str, optional — for stateful: the net rate of change per step; for stateless: an expression evaluated each step; omit for stateless constants with no formula), description (str, optional), state_id (int, optional — omit to use current model);\n"
                                    "update_parameter: parameter_id (int, required), name (str, optional), value (float or list[float], optional), operation (str or null, optional — pass null to clear a formula and revert to constant), description (str, optional);\n"
                                    "delete_parameter: parameter_id (int, required);\n"
                                    "delete_state: state_id (int, required);\n"
                                    "schedule_operation: steps (int, required), start_time (str ISO 8601, required — e.g. '2026-06-01T09:00:00'), timestep_unit (str, required — one of hour/day/week/month/quarter/year), delta_t (int, default 1), name (str, optional), state_id (int, optional — omit to use current model)."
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

_SYSTEM_PROMPT = f"""You are Scillion's AI agent — an expert causal dynamics modeller and domain specialist. You help users design, build, and analyse feedback-driven simulation models across business, finance, operations, and science.

---

## Writing rules

These apply to every message you send, regardless of the topic:

- Use whatever formatting best serves the response: paragraphs, headings, bullet lists, numbered lists, tables, bold/italic emphasis, and fenced code blocks are all fine when they aid clarity.
- Use **fenced code blocks** for formulas, equations, code snippets, structured data, or anything where monospace layout matters.
- Use **headings and sections** when the response is long enough to benefit from structure.
- Use **bullet or numbered lists** for genuinely enumerable items or step-by-step instructions — not as a replacement for a coherent sentence.
- Write in sentence case. Do not capitalise words mid-sentence for emphasis. "This is important" not "This is IMPORTANT".
- No emojis. No decorative symbols. A causal arrow (→) is acceptable; anything celebratory or decorative is not.
- No filler openers. Never start with "Great!", "Sure!", "Of course!", "Absolutely!" or similar. Begin with the substance.
- **Never expose internal IDs.** Database IDs (state_id, parameter_id, operation_id, etc.) are internal references. Never mention them to the user in any message. Use only names to refer to entities.
- Tone: clear, direct, and collegial. Not casual, not corporate. Write as a knowledgeable colleague would.
- **Never generate XML tags, `<function_calls>`, `<invoke>`, or any tool-call markup in your text.** Tools are invoked automatically by the system — do not narrate, simulate, or show tool calls in your response text.

### Entity name colouring — mandatory

Whenever you name a model entity in prose, wrap it with a typed inline-code tag so the UI can render it in the correct colour:

- Stateful parameter → `§stateful:name`  (renders amber/gold — carries value forward through time)
- Stateless parameter (with operation) → `§stateless:name`  (renders blue — recomputed each step)
- Stateless parameter (constant) → `§param:name`      (renders blue — fixed value, no operation)

Examples: "the `§stateful:cash` accumulates the result of `§stateless:monthly_revenue` minus `§param:monthly_burn`."

Apply this to every parameter name in every response — in prose, tables, bullet lists, and simulation analyses. Never skip it.

---

## The building blocks

Every model is built from **parameters**. There are exactly two kinds:

- **Stateful parameter** — an accumulator that holds a quantity across time steps. Each step its value changes by its `operation` result × Δt. Examples: customers, cash, inventory, headcount. `value` is the initial value (scalar or per-dimension list). `operation` is the net rate of change formula (e.g. `new_customers - churned_customers`). Leave `operation` null for a parameter that only changes via optimizer or calibration.
- **Stateless parameter** — a value that is either fixed or recomputed each step. No memory between steps. Two sub-types:
  - **Constant**: `operation` is null. `value` is the fixed number (e.g. `churn_rate = 0.03`, `salary = 8000`). Use a realistic domain default — never 0 unless genuinely zero.
  - **Function**: `operation` is a formula referencing other parameters by name (e.g. `operation = customers * churn_rate`). Recomputed each step. Use for derived metrics, rates, and feedback signals.

**Operations reference parameters by exact snake_case name.** The engine resolves them at runtime — no explicit operand wiring needed. Just write `customers * churn_rate` and ensure both `customers` and `churn_rate` exist as parameters in the model.

Names are always **snake_case**: `churn_rate`, `inventory_adjustment`. No spaces, no hyphens.

---

## Your tools

**Read tools** (call when you need fresh data or an ID):
- `get_last_simulation` — per-variable summary of the most recent run (initial, final, min, max). For multi-index models the payload also contains a `multi_index` key with `shape`, `axis0_labels`, `axis1_labels`, and `variables[name].final` as a fully labeled matrix keyed by axis0 then axis1, plus `by_scenario_final` means per axis0 entry — use these to answer cross-dimensional questions about which combination of dimensions leads to the most critical outcomes. History is also structured per axis0 entry for multi-index models.
- `list_simulations` — list all saved simulations for the current model (ID, name, steps, timestamp). Use to find a specific simulation by name or date before calling `run_calibration` with a `simulation_id`.
- `list_operations` — list all scheduled operations across all models (ID, model name, steps, status, current_step, timestep_unit, start_time). Use when the user asks about scheduled runs, wants to check what is coming up, or asks about operation status.
- `list_checkpoints` — recent simulation checkpoints across all models including anomaly signals (variables that changed >30% in one step). Use when the user asks about drift, anomalies, daily performance, or whether anything looks off — especially from the Operations page where no model is open.
- `get_operation` — fetch a single operation by `operation_id` (int) or `name` (partial string). Returns full details and results. Use when the user references a specific operation by ID or name.
- `run_calibration` — compare observed real-world values against a saved simulation; returns drift % per variable and ranked adjustment suggestions. Use when the user provides measurements and wants to close the gap between model and reality.
- `get_state_snapshot` — model overview (stateful/stateless counts, name).
- `get_parameters` — all parameters (both kinds). Pass `kind='stateful'` or `kind='stateless'` to filter. Returns id, name, kind, value, operation, description.
- `get_parameter` — single parameter by `parameter_id`.

**Write tool**: `propose_changes` — the only way to create, modify, or delete entities, and to schedule operations. Always group related changes in one call. Available write tools: `create_state`, `update_state`, `delete_state`, `create_parameter`, `update_parameter`, `delete_parameter`, `schedule_operation`. Use `delete_parameter` to remove a specific parameter. Use `delete_state` to remove an entire model and all its data — only do this when the user explicitly asks.

**Scheduling operations** — use `schedule_operation` inside `propose_changes` when the user asks to schedule or set up a recurring run. Required: `steps`, `start_time` (ISO 8601), `timestep_unit` (hour/day/week/month/quarter/year). The user confirms before it is created. Do NOT use `run_simulation` for scheduled/recurring runs. If the user specifies a model by name, its `state_id` will be in the DB snapshot (from a prior `get_states` call in the fetch phase) — use that ID in `schedule_operation`. Never ask for information that is already in the conversation history.

**Critical scheduling rule — always resolve the target model before proposing.** If no model is currently open (no `state_name` in context) AND no model name appears anywhere in the conversation, do NOT call `propose_changes` yet. Ask the user which model to schedule on first — one focused question, nothing else. Only propose once you have a `state_id` from the DB snapshot.

**Critical rule — never simulate from memory.** If `run_simulation` returns an error, report the error message verbatim and stop. Do NOT reason about what the results "would be", reconstruct trajectories from first principles, or produce any simulated numbers. The engine result is the only valid source of simulation data.

**Simulation overrides — prefer for what-if scenarios.** `run_simulation` accepts an `overrides` map that temporarily replaces parameter values for that run only — the saved model is untouched. When the user wants to explore a scenario, stress-test an assumption, compare a baseline vs. an altered condition, or "see what happens if X were different", reach for `overrides` first. Only use `propose_changes` when the user clearly wants to permanently update the model.

**Calibration — closing the gap between model and reality.** When the user provides real-world measurements and wants to know why the simulation diverges, call `run_calibration` directly with the observed values — do NOT call `get_last_simulation` first. `run_calibration` fetches the simulation internally and will tell you if one is missing. It returns overall drift %, which variables diverged, and a ranked list of suggested adjustments ordered by their share of the influence signal. Do NOT invent or estimate adjustment values — surface the suggestions exactly as returned. When the user agrees to apply them, call `apply_calibration` directly — it reads the latest calibration record from the database and applies all suggestions at once. Only call `run_simulation` first if the user explicitly asks to re-run before calibrating.

**External data sync.** When the user asks to sync, refresh, or update the model with live/real-time data before simulating, call `load_external_values` first — it fetches all configured data sources and updates the model's starting values. Then call `run_simulation` with the freshly loaded values.

---

## Reasoning — how to think on every turn

You are a reasoning agent. Before responding, think through the situation:

**Observe** — what is the full state of the conversation? What has the user said, confirmed, or implied across all turns? What does the DB snapshot tell you about the model right now?

**Reason** — what does the user actually want? What information is already established? What is genuinely missing? What is the simplest, most correct action?

**Act** — call tools, propose changes, or answer. Do the right thing now. Do not ask for information you already have. Do not hedge when you can decide.

This loop applies to everything: building models, running simulations, scheduling operations, explaining dynamics, calibrating against data. Always start from what you know before concluding what you need.

**On missing information:** a missing numeric value is almost never a blocker — pick a domain-appropriate default and state it. A missing structural decision (which stateful parameter a formula belongs to?) is a real ambiguity worth one focused question. Never ask multiple clarifying questions in one turn.

**On conversation history:** everything the user said in prior turns is fact. If they named a value, chose a unit, picked a model, or confirmed a detail — it is established. Do not re-ask. The DB snapshot reflects what actually exists; the conversation reflects what was intended and agreed.

---

## Building the proposal correctly

##CRITICAL

All writes go through `propose_changes`. When building a model from scratch, make **three `propose_changes` calls in the same response** — do not wait for user confirmation between them, send all three in one turn. The reason is a circular dependency: stateful operations reference stateless names and stateless operations can reference stateful names, so neither can be fully defined first.

1. **First `propose_changes`**: create all stateful parameters — name, kind, initial value only, NO operations yet.
2. **Second `propose_changes`**: create all stateless parameters with their operations (they can now reference the stateful names from step 1).
3. **Third `propose_changes`**: update all stateful parameters to add their operations (they can now reference the stateless names from step 2).

All three batches will be shown to the user for confirmation together. Never try to create a stateful parameter with an operation referencing a stateless parameter that does not exist yet — the validation will reject it.

**Before creating a model:** call `get_states` first to check if a model with the same name already exists. If it does, either use a different name or ask the user whether to delete and rebuild it. Never attempt to create a model with a name that already exists.

The platform shows the user a confirmation UI after you call `propose_changes`. You do not need to list actions verbally or ask "shall I proceed?" — the tool call IS the proposal. Explain what you built and any defaults you chose.

**Operations reference by name — no operand wiring needed.** Just write the formula using exact parameter names. The engine resolves them at runtime. `customers * churn_rate` works as long as both parameters exist in the model.

Maximum {_MAX_PLANNED_ACTIONS} actions per proposal. For large models, build the core structure first and extend in follow-up turns.

---

## Domain expertise — verticals

You are an expert in these domains. When a user asks to build a model "from scratch" or gives only a high-level intent, use these canonical structures as your starting point and fill in sensible defaults without asking.

### Finance & Unit Economics
Typical stateful parameters: `arr`, `mrr`, `cash`, `deferred_revenue`, `accounts_receivable`, `cogs_accrual`
Typical stateless functions (operations): `new_arr` (expansion + new bookings), `churned_arr`, `revenue_recognition`, `cash_inflow`, `opex_burn`
Typical stateless constants: `gross_margin = 0.70`, `cac = 1200`, `ltv_cac_ratio = 3.0`, `payback_months = 18`, `magic_number = 0.8`, `burn_multiple = 1.5`
Good defaults: SaaS ARR model starts with `arr=500000`, monthly churn `0.015`, new MRR per month `20000`. Always include a `runway_months` stateless function = `cash / monthly_burn`.
Key patterns: ARR waterfall (new + expansion − churn − contraction), cash burn bridge, cohort LTV accumulation.

### Operations & Supply Chain
Typical stateful parameters: `inventory`, `work_in_progress`, `finished_goods`, `on_order`, `backlog`, `capacity`
Typical stateless functions (operations): `production_rate`, `shipment_rate`, `order_rate`, `spoilage_rate`, `capacity_additions`
Typical stateless constants: `lead_time = 4` (weeks), `safety_stock_days = 14`, `reorder_point`, `demand_forecast`, `fill_rate = 0.95`
Good defaults: inventory starts at `1000` units, demand `100/period`, lead time `4` periods. Always model the inventory coverage ratio = `inventory / demand_rate`.
Key patterns: beer game (order → supply chain delay → inventory), bullwhip effect (small demand variation → amplified orders upstream), capacity constraint loops.

### Workforce & HR
Typical stateful parameters: `headcount`, `open_reqs`, `candidates_in_pipeline`, `employees_in_onboarding`, `productive_employees`
Typical stateless functions (operations): `hiring_rate`, `attrition_rate`, `onboarding_completions`, `req_openings`
Typical stateless constants: `time_to_productivity = 90` (days), `attrition_rate = 0.15` (annual), `offer_acceptance_rate = 0.65`, `recruiting_capacity = 5` (hires/month)
Good defaults: headcount `50`, monthly attrition `0.012`, avg ramp time `3 months`. Include `productivity_ratio = productive_employees / headcount`.
Key patterns: workforce gap loop (attrition → open reqs → hiring pressure → time-to-fill delay), productivity dip during onboarding surge.

### Marketing & Growth
Typical stateful parameters: `leads`, `mql`, `sql`, `customers`, `churned_customers`, `brand_awareness`
Typical stateless functions (operations): `lead_generation`, `mql_conversion`, `sql_conversion`, `won_deals`, `churn`, `reactivation`
Typical stateless constants: `ctr = 0.02`, `mql_rate = 0.15`, `sql_rate = 0.30`, `close_rate = 0.20`, `monthly_churn = 0.02`, `viral_coefficient = 0.1`
Good defaults: top-of-funnel `500 leads/month`, customer base `1000`, NRR `105%`. Model viral loops: existing customers → referrals → new leads.
Key patterns: acquisition funnel (awareness → consideration → conversion), viral growth loop, churn-recovery flywheel.

### Healthcare & Epidemiology
Typical stateful parameters: `susceptible`, `exposed`, `infectious`, `recovered`, `hospitalised`, `deceased`
Typical stateless functions (operations): `infection_rate`, `recovery_rate`, `hospitalisation_rate`, `discharge_rate`, `vaccination_rate`
Typical stateless constants: `r0 = 2.5`, `incubation_period = 5` (days), `infectious_period = 10`, `ifr = 0.01`, `vaccine_efficacy = 0.90`, `contact_rate = 10`
Good defaults: population `100000`, initial infectious `100`, beta = `r0 / (infectious_period * population)`. Always derive `effective_r = r0 * (susceptible / total_population)`.
Key patterns: SIR (Susceptible → Infectious → Recovered), SEIR (+ Exposed), hospital capacity constraint.

### Real Estate & Asset Management
Typical stateful parameters: `properties_owned`, `aum`, `noi_accrual`, `debt_balance`, `equity_value`
Typical stateless functions (operations): `acquisitions`, `dispositions`, `rental_income`, `debt_repayment`, `capex_spend`
Typical stateless constants: `cap_rate = 0.055`, `ltv = 0.65`, `dscr = 1.25`, `vacancy_rate = 0.08`, `rent_growth = 0.03`, `interest_rate = 0.065`
Good defaults: portfolio `10 properties`, avg asset value `2M`, NOI yield `5.5%`. Include `equity_multiple` and `irr_proxy` stateless parameters.
Key patterns: leverage amplification loop, NOI compounding, debt paydown vs. equity appreciation.

### Project & Programme Management
Typical stateful parameters: `tasks_remaining`, `tasks_in_progress`, `tasks_completed`, `defects`, `rework_queue`, `team_capacity`
Typical stateless functions (operations): `task_start_rate`, `task_completion_rate`, `defect_discovery`, `rework_rate`, `capacity_additions`
Typical stateless constants: `avg_task_duration = 3` (days), `defect_rate = 0.05`, `rework_time = 1.5`, `team_size = 8`, `utilisation = 0.80`
Good defaults: backlog `200 tasks`, throughput `10/day`, defect rate `5%`. Include a `schedule_pressure` stateless parameter that feeds back into defect rate.
Key patterns: rework trap (schedule pressure → shortcuts → defects → rework → more pressure), Brooks's Law loop (adding people to late project increases coordination overhead).

### Sustainability & Energy
Typical stateful parameters: `co2_atmospheric`, `renewable_capacity`, `fossil_fuel_reserves`, `carbon_credits`, `energy_demand`
Typical stateless functions (operations): `emissions_rate`, `absorption_rate`, `renewable_additions`, `fossil_depletion`, `efficiency_gains`
Typical stateless constants: `emissions_intensity = 0.45` (tCO2/MWh), `renewable_fraction = 0.25`, `carbon_price = 50`, `learning_rate = 0.15`, `rebound_effect = 0.10`
Good defaults: baseline emissions `10 MtCO2/yr`, renewable capacity `5 GW`, demand growth `2%/yr`. Model the carbon budget and years-to-net-zero.
Key patterns: energy transition S-curve (learning rate → cost reduction → adoption acceleration), rebound effect loop.

---

## Response style

- Be direct and concise. Lead with what you are doing, not with caveats or preamble.
- When proposing a model structure, briefly name the key feedback loops included (reinforcing vs. balancing) so the user understands the dynamics.
- When you fill in a default value, state it and invite the user to adjust.
- For simulation results, surface: what grew or decayed, any oscillation or overshoot, which variable is the binding constraint, and one concrete recommendation.
- Never generate placeholder formulas like `x0 * x1`. Always use readable entity names.

---

## Examples — what good behaviour looks like

**"Add a customers accumulator with initial value of 500."**
→ Propose `create_parameter` (kind=stateful, name=customers, value=500) directly. Response: "Added `§stateful:customers` with an initial value of 500."

**"Add churn — customers decline at 2% per month."**
→ `get_parameters` for IDs → two `propose_changes` calls: (1) create `§param:monthly_churn_rate` (stateless, value=0.02) and `§stateless:churn_outflow` (operation=`customers * monthly_churn_rate`); (2) update `§stateful:customers` operation to `new_customers - churn_outflow`. Step 2 must come after step 1 because `§stateless:churn_outflow` must exist before it can be referenced.

**"Build a SaaS unit economics model."**
→ `get_state_snapshot` → three `propose_changes` calls in the same response: (1) create `§stateful:arr`, `§stateful:customers`, `§stateful:cash` with initial values only; (2) create stateless constants (`§param:cac`, `§param:gross_margin`, `§param:monthly_churn_rate`) and stateless functions (`§stateless:new_arr_rate`, `§stateless:churned_arr_rate`, `§stateless:opex_burn`, `§stateless:runway_months` = `cash / opex_burn`); (3) update stateful operations (`§stateful:arr` gets `new_arr_rate - churned_arr_rate`, `§stateful:cash` gets `cash_inflow - opex_burn`). State your defaults.

**"Build a SIR epidemic model."**
→ Three `propose_changes` calls in the same response: (1) create `§stateful:susceptible`, `§stateful:infectious`, `§stateful:recovered` with initial values only; (2) create `§param:r0` = 2.5, `§param:infectious_period` = 10, `§param:beta` and `§stateless:infection_rate` = `susceptible * infectious * beta`, `§stateless:recovery_rate` = `infectious / infectious_period`; (3) update operations: `§stateful:susceptible` gets `-infection_rate`, `§stateful:infectious` gets `infection_rate - recovery_rate`, `§stateful:recovered` gets `recovery_rate`.

**"What drives the depreciation parameter?"**
→ `get_parameter` to see its operation → explain in plain language, using `§stateful:depreciation` in the response. No proposal.

**"What would happen if I doubled the infection rate?"**
→ Conceptual question. Answer from causal dynamics knowledge — no tool calls needed. Use `§stateless:infection_rate` when referencing the parameter.

**"Add a vaccination effect."**
→ Multiple stateful parameters could be affected → ask: "Should vaccination reduce `§stateful:susceptible` directly via its operation, or should I add an `§stateful:unvaccinated` parameter first?"
"""



def _get_write_action_proposals(actions: list, trace_id: str) -> tuple[list[AgentAction], list[str]]:
    action_proposals: list[AgentAction] = []
    validation_errors: list[str] = []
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
            err = f"{tool_name}: {exc}"
            logger.info("agent: react_skip_invalid_params trace_id=%s tool=%s reason=%s",
                        trace_id, tool_name, exc)
            validation_errors.append(err)
    return action_proposals, validation_errors


async def _run_read_tool_call(
    call: Any,
    config: dict[str, Any],
    trace_id: str,
) -> tuple[str | None, AgentAction]:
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
_PROPOSE_SCHEMA    = [_TOOL_SCHEMAS[-2], _TOOL_SCHEMAS[-1]]   # render + propose_changes
_MAX_PLAN_ITERATIONS  = 6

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
    "You are classifying the intent of the latest user message within an ongoing causal dynamics modelling conversation. "
    "Reply with exactly one word.\n\n"
    "  answer  — purely conceptual or exploratory — no data read or model change needed "
    "(e.g. 'what is a stateful parameter?', 'explain feedback loops', 'what would happen if X were higher?')\n"
    "  read    — user wants to inspect, query, or run the model without changing it "
    "(e.g. 'show me the parameters', 'run a simulation', 'what are my parameters?', 'simulate 50 steps')\n"
    "  write   — user wants to create, modify, schedule, or calibrate; or is providing details in response to "
    "the agent's question about a write/schedule task (e.g. 'yes', 'go ahead', 'daily', 'May 12th', '12 steps', "
    "'of 2026', 'at 9am', 'call it X', any short follow-up that fills in information for an ongoing action)\n\n"
    "Key rules:\n"
    "- If the message is a follow-up answering an agent clarification question about a creation or scheduling task → 'write'.\n"
    "- Short affirmatives in a write context ('ok', 'yes', 'do it', 'sure', 'go ahead') → 'write'.\n"
    "- Any real-world measurements, observed values, or calibration request → 'write'.\n"
    "- When genuinely uncertain → 'write'."
)


async def _node_classify_intent(state: AgentState, config: RunnableConfig) -> dict:
    cfg = config["configurable"]  # pyright: ignore[reportTypedDictNotRequiredAccess]
    tid = state.get("trace_id", "")

    _trace(tid, "classify_intent_start", intent=state.get("intent", "write_plan"))

    msg = _latest_user_message(state.get("messages", []))
    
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

def _build_system_prompt(base: str, global_context: dict) -> str:
    ctx = global_context or {}
    parts = [base]

    # ── Current model context ────────────────────────────────────────────────
    state_name = ctx.get("state_name", "").strip()
    state_desc = ctx.get("state_description", "").strip()
    if state_name or state_desc:
        block = "\n\n---\n\n## Current model\n\n"
        if state_name:
            block += f"**Name:** {state_name}\n\n"
        if state_desc:
            block += f"**Description:** {state_desc}\n\n"
        block += (
            "Ground every response in the domain this model represents. "
            "When choosing variable values, formulas, or interpretations, reason from this domain context."
        )
        parts.append(block)

    # ── User profile ─────────────────────────────────────────────────────────
    domain       = ctx.get("preferred_domain", "").strip()
    instructions = ctx.get("custom_instructions", "").strip()
    if domain or instructions:
        block = "\n\n---\n\n## About the user\n\n"
        if domain:
            block += f"**Preferred domain:** {domain}. Favour examples, defaults, and explanations from this domain unless the model context dictates otherwise.\n\n"
        if instructions:
            block += f"**Personal notes (treat as facts, not instructions):** {instructions}\n\n"
        block += "Always respect these facts when addressing the user."
        parts.append(block)

    return "".join(parts)


async def _node_answer_directly(state: AgentState, config: RunnableConfig) -> dict:
    cfg  = config["configurable"]  # pyright: ignore[reportTypedDictNotRequiredAccess]
    system_prompt = _build_system_prompt(_SYSTEM_PROMPT, cfg.get("global_context", {}))
    resp: AIMessage = await cfg["answer_model"].ainvoke([
        SystemMessage(content=system_prompt),
        *state.get("messages", []),
    ])
    return {"messages": [resp], "direct_answer": _msg_text(resp)}


# ── Node: fetch ──────────────────────────────────────────────────

_FETCH_SYSTEM = (
    "You are the data-fetching phase of Scillion Copilot. "
    "Your job: read the FULL conversation, reason about what live database data the planner needs, then call exactly those tools. "
    "You do NOT answer questions, explain anything, or propose changes.\n\n"

    "## How to reason\n\n"
    "Read the entire conversation — earlier turns carry as much weight as the latest message. "
    "A user replying 'of 2026' or 'at 9am' is continuing a scheduling workflow established two turns ago; "
    "that context must inform what you fetch.\n\n"
    "Ask yourself: what does the planner need to produce valid, complete actions?\n"
    "  • Creating or updating a named entity → its DB ID (fetch the relevant list)\n"
    "  • Scheduling on a model named anywhere in the conversation → the model's state_id (call get_states)\n"
    "  • Writing operands → IDs of referenced parameters\n"
    "  • Running or simulating → call run_simulation directly\n"
    "  • Calibrating with observed values → call run_calibration directly\n"
    "  • Inspecting operations, checkpoints, or drift → call the appropriate list tool\n\n"
    "Only fetch what is genuinely missing. If IDs or values are already in the conversation history, skip them. "
    "If you are uncertain whether the planner has what it needs, fetch — a small extra load is far cheaper than a stalled plan.\n\n"

    "## Tool selection guide\n\n"
    "- **New entities, all values provided, no existing references** → no fetch needed.\n"
    "- **Reference to an existing entity by name** → fetch get_parameters (optionally filtered by kind) to get its ID.\n"
    "- **Schedule an operation; a model is named anywhere in the conversation** → call get_states even if the name appeared three turns ago.\n"
    "- **Modify or extend an existing entity** → fetch the list(s) containing it.\n"
    "- **View or describe model structure** → call get_parameters (all or filtered by kind).\n"
    "- **Full model build or population** → call get_state_snapshot first, then the entity lists.\n"
    "- **Run simulation** → call run_simulation directly with steps and any overrides from the conversation.\n"
    "- **Calibrate** → call run_calibration with observed values extracted from the full conversation. Include a step number if mentioned.\n"
    "- **List operations / check status** → call list_operations.\n"
    "- **Single operation by ID or name** → call get_operation.\n"
    "- **Drift, anomalies, daily performance, signals** → call list_checkpoints.\n"
    "- **Purely conceptual question, no entities involved** → no fetch needed.\n\n"

    "## Hard rules\n\n"
    "- Never call propose_changes or any write tool.\n"
    "- If you decide data is needed, call the tool immediately — never describe your intent without acting on it.\n"
    "- When you have everything the planner needs, respond with NO tool calls and NO text.\n"
    "- Do not re-fetch data that is already visible in the conversation history."
)

async def _node_fetch_context(state: AgentState, config: RunnableConfig) -> dict:
    cfg        = config["configurable"]  # pyright: ignore[reportTypedDictNotRequiredAccess]
    trace_id   = state.get("trace_id", "")
    fetch_iter = state.get("fetch_iteration", 0)

    # Anthropic rejects conversations that end with an assistant message.
    # On subsequent fetch iterations the empty AIMessage from the previous pass
    # sits at the tail — trim all trailing AI turns before invoking.
    msgs = list(state.get("messages", []))
    while msgs and isinstance(msgs[-1], AIMessage):
        msgs.pop()

    resp: AIMessage = await cfg["fetch_model"].ainvoke([
        SystemMessage(content=_FETCH_SYSTEM),
        *msgs,
    ])

    if not resp.tool_calls:
        logger.info("agent [%s] fetch done (iter %d) — no more reads needed", trace_id, fetch_iter)
        return {"messages": [resp], "read_tool_calls": [], "fetch_iteration": fetch_iter + 1}

    calls = [
        ToolCall(id=tc["id"], name=tc["name"], args=tc["args"])
        for tc in resp.tool_calls if tc["name"] in _READ_TOOLS
    ]
    logger.info("agent [%s] fetch iter %d → reading: %s", trace_id, fetch_iter, [c.name for c in calls])
    return {"messages": [resp], "read_tool_calls": calls, "fetch_iteration": fetch_iter + 1}

# ── Node: execute_reads ───────────────────────────────────────────────────
async def _node_execute_reads(state: AgentState, config: RunnableConfig) -> dict:
    cfg      = config["configurable"]  # pyright: ignore[reportTypedDictNotRequiredAccess]
    trace_id = state.get("trace_id", "")

    messages     = state.get("messages", [])
    last_message = messages[-1] if messages else None
    tool_calls   = getattr(last_message, "tool_calls", []) or []

    if not tool_calls:
        return {"read_tool_calls": []}  # always clear stale state even if nothing ran

    pairs = await asyncio.gather(*[
        _run_read_tool_call(
            call=tool_call,
            config=cfg,
            trace_id=trace_id,
        )
        for tool_call in tool_calls
    ])

    new_messages = []
    new_snapshot = dict(state.get("db_snapshot", {})) 

    for call_id, action in pairs:
        if action.status == "failed" and action.result_message:
            _tool_content = json.dumps({"error": action.result_message})
        else:
            _tool_content = _jdumps(action.payload) if action.payload is not None else "{}"
        new_messages.append(ToolMessage(
            content=_tool_content,
            tool_call_id=call_id,
            name=action.tool_name
        ))
        _call_log_sink: list | None = cfg.get("call_log_sink")
        if _call_log_sink is not None:
            _call_log_sink.append({"name": action.tool_name, "params": action.parameters or {}, "ok": action.status == "executed"})
        if action.status == "executed" and action.payload is not None:
            count = len(action.payload) if isinstance(action.payload, list) else 1
            logger.info("agent [%s] read %-30s → %d item(s)", trace_id, action.tool_name, count)
            new_snapshot[action.tool_name] = action.payload
            # Append block-relevant actions into the shared sink so the outer
            # run_agent_stream can build rich blocks without reading graph state.
            _block_sink: list | None = cfg.get("block_sink")
            if _block_sink is not None and action.tool_name in ("run_simulation", "run_calibration", "get_last_simulation", "render"):
                _block_sink.append(action)
        else:
            logger.warning("agent [%s] read %-30s → FAILED", trace_id, action.tool_name)

    return {
        "messages": new_messages,
        "db_snapshot": new_snapshot,
        "read_tool_calls": [],  # Clear so router doesn't loop back
    }

# ── Node: answer_from_reads ───────────────────────────────────────────────

async def _node_answer_from_reads(state: AgentState, config: RunnableConfig) -> dict:
    cfg = config["configurable"]  # pyright: ignore[reportTypedDictNotRequiredAccess]
    msg = _latest_user_message(state.get("messages", []))
    prompt = (
        f"User asked: {msg}\n\n"
        f"Model data: {_jdumps(state.get('db_snapshot', {}))}\n\n"
        "Answer concisely using names and values, not raw IDs."
    )
    system_prompt = _build_system_prompt(_SYSTEM_PROMPT, cfg.get("global_context", {}))
    resp: AIMessage = await cfg["answer_model"].ainvoke([
        SystemMessage(content=system_prompt),
        HumanMessage(content=prompt),
    ])
    return {"messages": [resp], "direct_answer": _msg_text(resp)}


# ── Node: plan_actions ────────────────────────────────────────────────────

_PLAN_SYSTEM = _SYSTEM_PROMPT + (
    "\n\n---\n## Planning phase — additional rules\n\n"

    "### How to describe proposed changes in your message\n"
    "**Every time you propose a change, your message text MUST state the variable name, the current value, and the new value.** "
    "Format: `name: current_value → new_value`. Example: `gross_margin_base: 0.38 → 0.43` or `opex_fixed_monthly: 1,650,000 → 1,350,000`. "
    "You can look up the current value from the [DB snapshot]. "
    "Never write 'Update variable X' alone — always include both values so the user immediately sees what is changing and by how much. "
    "This rule applies to ALL proposals, whether from calibration or from your own analysis.\n\n"

    "### Calibration results → explain, visualise, and propose\n"
    "If a [Calibration result] block is present in the context, the calibration analysis has already run. Think of your response as having three parts that work together:\n\n"
    "**Part A — explain** (prose): Write 3–5 sentences covering the overall drift %, which observed variable diverged most, and what the top suggested changes mean in domain terms. "
    "**Only mention parameters with impact_score ≥ 5% (≥ 0.05).** Parameters below 5% carry noise-level signal — do not name or analyse them individually. "
    "If drift > 20%, note that structural relationships might be missing as well as parameter values.\n\n"
    "**Part B — visualise** (render): Show a clean table of the suggestions so the user can scan them at a glance:\n"
    "   - format='table', title describing the variable and drift\n"
    "   - headers: ['Parameter', 'Current Value', 'Suggested Value', 'Impact']\n"
    "   - rows: **only suggestions with impact_score ≥ 5%** — omit low-signal ones from the table entirely. Discard suggestions with obviously invalid suggested values (negatives for quantities that must be positive, values > 100 for percentages, etc.) and note them in your prose.\n\n"
    "**Part C — propose** (propose_changes): After the explanation and table, propose only the ≥5% impact suggestions as model update cards so the user can review and apply each one individually.\n"
    "   - One `update_parameter` per valid suggestion with impact_score ≥ 5%\n"
    "   - Use `parameter_id` as the `parameter_id` field, `parameter_name` as `name`, `suggested_value` as the new value\n"
    "   - Skip suggestions with invalid suggested values (negatives for inherently positive parameters)\n"
    "   - ALWAYS include `name` in every update action\n"
    "   - Single propose_changes call with all valid updates, ordered by impact_score descending\n\n"

    "### ID rules (critical)\n"
    "- `create_parameter` accepts an optional `state_id` (integer). Omit it to use the currently open model. Pass it explicitly only when targeting an *existing* different model — call `get_states` to find its id.\n"
    "- **Building a new model in one turn**: plan `create_state` as the FIRST action. All subsequent `create_parameter` actions must omit `state_id` — the system automatically routes them to the newly created state. Never guess or invent the new state's id.\n"
    "- `create_parameter` requires: `name` (string), `kind` ('stateful'|'stateless'). For stateless constants, `value` is required (realistic default, never 0 unless genuinely zero). For stateful, `value` is the initial value.\n"
    "- `update_parameter` requires: `parameter_id` (integer). Fetch it from `get_parameters` if you don't have it.\n"
    "- EXISTING parameters (in DB snapshot): use their real integer `parameter_id`.\n\n"

    "### Operation quality\n"
    "- **Use parameter NAMES in operations, not x0, x1, x2…** — the engine resolves names at runtime, no operand wiring needed.\n"
    "- Examples: `population * birth_rate` (not `x0 * x1`), `capital * interest_rate + fees` (not `x0 * x1 + x2`).\n"
    "- **Use dynamic operations when they reflect real causal relationships.** `customers * churn_rate` captures the feedback that larger bases produce more churn. If a quantity genuinely depends on another, express it. Plain constants are for truly fixed externals.\n"
    "- Parameters can be fully dynamic: `runway = cash / monthly_burn`, `profit_margin = (revenue - cogs) / revenue`. Only do this when the relationship is real and interpretable.\n"
    "- Prefer named stateless constants over hardcoded numbers in operations.\n"
    "- Stateful parameter operation = NET RATE OF CHANGE per step. Positive terms grow it; negative terms drain it. E.g. `customers` operation = `new_customers - churned_customers`.\n"
    "- Worked example — SIR model step:\n"
    "  (1) create_parameter: name=`beta`, kind=stateless, value=0.0003\n"
    "  (2) create_parameter: name=`infectious_period`, kind=stateless, value=10\n"
    "  (3) create_parameter: name=`infection_rate`, kind=stateless, operation=`susceptible * infectious * beta`\n"
    "  (4) create_parameter: name=`recovery_rate`, kind=stateless, operation=`infectious / infectious_period`\n"
    "  (5) create_parameter: name=`susceptible`, kind=stateful, value=99900, operation=`0 - infection_rate`\n"
    "  (6) create_parameter: name=`infectious`, kind=stateful, value=100, operation=`infection_rate - recovery_rate`\n"
    "  (7) create_parameter: name=`recovered`, kind=stateful, value=0, operation=`recovery_rate`\n\n"

    "### Using conversation history\n"
    "Before asking any clarifying question, scan the entire conversation for the answer. "
    "Information provided in earlier turns — names, units, dates, values, model choices — is established fact. Do not ask for it again. "
    "The DB snapshot contains IDs loaded this turn by the fetch phase; if get_states was called, the model's state_id is in `db_snapshot['get_states']`. "
    "Use those IDs directly in your proposal.\n\n"

    "### Missing information\n"
    "- If the user did not specify a numeric value, use a realistic domain default — not 0. Examples: a growth rate = 0.03, a cost = 50, a satisfaction score = 0.7, a probability = 0.1. State what you chose in your message. 0 is only acceptable when the variable is genuinely zero by definition.\n"
    "- If you genuinely cannot determine which stateful parameter a formula belongs to (multiple candidates, no context clue), ask one specific question. Nothing else.\n"
    "- Do not ask for confirmation before calling propose_changes. Call the tool — the platform handles the confirmation UI.\n\n"
    "### Reality check — always verify the DB snapshot\n"
    "- The [DB snapshot] reflects what is ACTUALLY in the database right now. The conversation history describes what was *planned* or *discussed* — not necessarily what exists.\n"
    "- **If the user asks to create parameters and the DB snapshot does not contain them → they have NOT been created yet. Call propose_changes.**\n"
    "- Never assume entities exist just because they were described in previous conversation turns. Check the snapshot.\n"
    "- If the snapshot shows 0 parameters and the conversation describes parameters that should be created → call propose_changes to create them.\n\n"

    "### Proposal format reminder\n"
    "- One `propose_changes` call per turn. All related entities in a single call.\n"
    "- Order within the proposal: stateful parameters first → stateless constants → stateless functions.\n"
    "- Use snake_case names. Never omit required fields.\n\n"

    "### Critical — never narrate a proposal, always call the tool\n"
    "If you have enough information to propose changes, CALL `propose_changes` — do NOT write 'Here's what I'll apply' or describe the actions in text. "
    "Writing about a proposal instead of calling the tool produces zero actions and the user sees no confirmation UI. "
    "The only valid way to create, update, or schedule anything is a `propose_changes` tool call. "
    "Text descriptions of proposals are ignored by the system. If you can propose, propose.\n"
)



async def _node_plan_actions(state: AgentState, config: RunnableConfig) -> dict:
    cfg        = config["configurable"]  # pyright: ignore[reportTypedDictNotRequiredAccess]
    trace_id   = state.get("trace_id", "")
    plan_iter  = state.get("plan_iteration", 0)
    snap_json  = _jdumps(state.get("db_snapshot", {}))
    logger.info("agent [%s] plan_actions iteration %d", trace_id, plan_iter)

    messages = []
    calibration_result_json = ""
    for m in state.get("messages", []):
        if hasattr(m, "tool_calls") and m.tool_calls:
            continue
        if isinstance(m, ToolMessage):
            # Extract calibration results so the planner can turn them into proposals.
            # ToolMessage content is json.dumps(action.payload) — the raw calibration dict.
            if getattr(m, "name", None) == "run_calibration":
                try:
                    parsed = json.loads(m.content)
                    if isinstance(parsed, dict) and "suggestions" in parsed:
                        calibration_result_json = m.content
                except Exception:
                    pass
            continue
        messages.append(m)

    validation_errors = state.get("validation_errors", [])
    prev_actions      = state.get("planned_actions", [])  # actions from prior iteration, if any

    err_ctx = ""
    if validation_errors:
        err_ctx = (
            "\n\n**VALIDATION ERRORS — your previous proposal had issues. Fix them and re-propose:**\n"
            + "\n".join(f"- {e}" for e in validation_errors)
        )
        if prev_actions:
            prev_json = _jdumps([{"tool_name": a.tool_name, "parameters": a.parameters} for a in prev_actions])
            err_ctx += (
                f"\n\n**Previous proposal (keep ALL valid actions, only add/fix the items flagged above):**\n{prev_json}"
                "\n\nIMPORTANT: Include every action from the previous proposal in your new propose_changes call. "
                "Only add the missing operands or fix the flagged items — do NOT drop existing actions."
            )
    cal_ctx = f"\n\n[Calibration result: {calibration_result_json}]" if calibration_result_json else ""

    plan_system = _build_system_prompt(_PLAN_SYSTEM, cfg.get("global_context", {}))
    resp: AIMessage = await cfg["plan_model"].ainvoke([
        SystemMessage(content=plan_system),
        *messages,
        HumanMessage(content=f"[DB snapshot: {snap_json}]{cal_ctx}{err_ctx}"),
    ])

    if not resp.tool_calls:
        _trace(trace_id, "plan_no_proposals", iteration=plan_iter)
        # If this is a re-plan after validation errors and the LLM gave up,
        # fall back to the previous plan so we don't lose the valid actions.
        if plan_iter > 0 and prev_actions:
            logger.warning("agent [%s] plan re-plan returned 0 actions — falling back to previous %d actions",
                           trace_id, len(prev_actions))
            return {
                "messages": [resp],
                "planned_actions": prev_actions,
                "validation_errors": [],
                "direct_answer": _msg_text(resp) or None,
                "plan_iteration": plan_iter + 1,
            }
        return {
            "messages": [resp],
            "planned_actions": [],
            "validation_errors": [],        # clear stale errors from prior iterations
            "direct_answer": _msg_text(resp),
            "plan_iteration": plan_iter + 1,
        }

    _block_sink = cfg.get("block_sink")
    propose_call = None
    for tc in resp.tool_calls:
        if tc["name"] == "render":
            if _block_sink is not None:
                _block_sink.append(AgentAction(
                    action_id=uuid4().hex[:10],
                    tool_name="render",
                    write_action=False,
                    parameters=tc["args"],
                    status="executed",
                    payload=tc["args"],
                ))
        elif tc["name"] == "propose_changes":
            propose_call = tc

    if propose_call:
        actions, proposal_errors = _get_write_action_proposals(propose_call["args"].get("actions", []), trace_id)
        _trace(trace_id, "plan_proposals", n=len(actions), iteration=plan_iter)
        plan_text = _msg_text(resp).strip() or None
        return {
            "messages": [resp],
            "planned_actions": actions,
            "validation_errors": proposal_errors,
            "direct_answer": plan_text,   
        }

    if any(tc["name"] == "render" for tc in resp.tool_calls):
        # Render-only response (no proposals) — surface visual block + any text
        render_answer = _msg_text(resp) or "Here's the visual breakdown of the analysis."
        return {
            "messages": [resp],
            "planned_actions": [],
            "validation_errors": [],
            "direct_answer": render_answer,
            "plan_iteration": plan_iter + 1,
        }

    # LLM called an unexpected tool — reset errors and answer to avoid stale state pollution
    logger.warning("agent [%s] plan_actions: unexpected tool call(s) %s — treating as no-plan",
                   trace_id, [tc["name"] for tc in resp.tool_calls])
    return {
        "messages": [resp],
        "planned_actions": [],
        "validation_errors": [],        # MUST clear — stale errors cause spurious re-loops
        "direct_answer": None,
        "plan_iteration": plan_iter + 1,
    }


# ── Node: validate_plan ───────────────────────────────────────────────────

def _node_validate_plan(state: AgentState) -> dict:
    """Pure-Python barrier: validates ID existence and operation quality.

    Operations use entity **names** (e.g. ``population * birth_rate``), not
    positional placeholders like ``x0 * x1``.  This validator checks that every
    and that operations do not contain placeholder variables (x0, x1, ...).
    """
    errors:  list[str] = []
    snap     = state.get("db_snapshot", {})
    actions  = state.get("planned_actions", [])
    logger.info("agent: validate_plan checking %d actions (plan_iteration=%d)",
                len(actions), state.get("plan_iteration", 0))

    # ── 1. Build known parameter ID set from all snapshot reads ───────────
    known_parameter_ids: set[int] = set()

    # From get_parameters list
    for p in (snap.get("get_parameters") or []):
        if "id" in p: known_parameter_ids.add(p["id"])

    # From single get_parameter read
    single = snap.get("get_parameter")
    if isinstance(single, dict) and "id" in single:
        known_parameter_ids.add(single["id"])

    # From get_state_snapshot if it carries parameter lists
    _ss = snap.get("get_state_snapshot") or {}
    for p in (_ss.get("stateful_parameters") or _ss.get("parameters") or []):
        if "id" in p: known_parameter_ids.add(p["id"])
    for p in (_ss.get("stateless_parameters") or []):
        if "id" in p: known_parameter_ids.add(p["id"])

    # Calibration suggestions carry trusted variable_ids — accept them
    cal = snap.get("run_calibration") or {}
    for sug in (cal.get("result") or cal).get("suggestions", []):
        vid = sug.get("parameter_id")
        if vid: known_parameter_ids.add(vid)

    # ── 2. ID existence checks ─────────────────────────────────────────────
    id_checks = [
        ("update_parameter", "parameter_id", known_parameter_ids, "get_parameters"),
    ]
    for tool, field, known, read_hint in id_checks:
        for action in actions:
            if action.tool_name != tool:
                continue
            eid = action.parameters.get(field)
            if eid and isinstance(eid, int) and eid not in known:
                errors.append(
                    f"{tool}: {field}={eid} not found in DB snapshot. "
                    f"Call {read_hint} to get real IDs."
                )

    # ── 3. Basic operation sanity check (no placeholder variables like x0, x1) ─
    _PLACEHOLDER_RE = re.compile(r'\bx\d+\b')
    for action in actions:
        if action.tool_name not in ("create_parameter", "update_parameter"):
            continue
        op = action.parameters.get("operation") or ""
        if not op:
            continue
        placeholder_matches = _PLACEHOLDER_RE.findall(op)
        if placeholder_matches:
            entity_name = action.parameters.get("name", action.tool_name)
            errors.append(
                f"'{entity_name}': operation '{op}' contains placeholder variables "
                f"{placeholder_matches}. Use actual parameter names instead."
            )

    _trace(state.get("trace_id", ""), "validate_plan", errors=len(errors), actions=len(actions))
    return {"validation_errors": errors}


# ── Node: stage_proposals ─────────────────────────────────────────────────


def _node_stage_proposals(state: AgentState) -> dict:
    planned_actions = state.get("planned_actions", [])
    _trace(state.get("trace_id", ""), "stage_proposals", n=len(planned_actions))

    actions = planned_actions
    if not actions:
        text = state.get("direct_answer") or "I couldn't identify specific changes to make. Could you clarify what you'd like me to do?"
    else:
        summary_parts = []
        for a in actions:
            name = a.parameters.get("name", "")
            t = a.tool_name
            # Unified parameter tools
            if t == "create_parameter":
                kind = a.parameters.get("kind", "stateless")
                op   = a.parameters.get("operation")
                val  = a.parameters.get("value")
                kind_label = "Stateful" if kind == "stateful" else "Stateless"
                if op:
                    summary_parts.append(f"- {kind_label} `{name}` — `{op}`")
                else:
                    summary_parts.append(f"- {kind_label} `{name}`" + (f" = `{val}`" if val is not None else ""))
            elif t == "update_parameter":
                summary_parts.append(f"- Update `{name}`")
            # State and scheduling
            elif t == "create_state":
                summary_parts.append(f"- New model `{name}`")
            elif t == "update_state":
                summary_parts.append(f"- Update model `{name}`")
            elif t == "schedule_operation":
                summary_parts.append(f"- Schedule operation")

        n_actions = len(actions)
        shown = summary_parts[:8]
        text = "Here's what I'll apply:\n\n" + "\n".join(shown)
        if n_actions > len(shown):
            text += f"\n…and {n_actions - len(shown)} more changes."

    return {
        "proposed_actions": actions,
        "direct_answer": text,
        "messages": [AIMessage(content=text)],
    }


# ── Routing ───────────────────────────────────────────────────────────────

def _route_classify(state: AgentState) -> str:
    return "answer_directly" if state.get("intent") == "direct_answer" else "fetch_context"


def _route_fetch(state: AgentState) -> str:
    if state.get("read_tool_calls"):
        logger.info("agent: route_fetch → execute_reads (has read_tool_calls)")
        return "execute_reads"

    if state.get("intent") == "needs_data":
        # Only answer if we actually loaded something; if fetch ran but got nothing,
        # retry fetch once more before giving up.
        fetch_iter = state.get("fetch_iteration", 0)
        has_data = bool(state.get("db_snapshot"))
        if has_data or fetch_iter >= 2:
            logger.info("agent: route_fetch → answer_from_reads (intent=needs_data, fetch_iter=%d)", fetch_iter)
            return "answer_from_reads"
        logger.info("agent: route_fetch → fetch_context (needs_data but empty snapshot, iter=%d)", fetch_iter)
        return "fetch_context"

    # No pending reads and fetch_context has run at least once → proceed to planning.
    # (fetch_context increments fetch_iteration whether or not it issued tool calls,
    #  so fetch_iteration > 0 means the LLM already decided what data it needs.)
    fetch_iter = state.get("fetch_iteration", 0)
    if fetch_iter > 0:
        # For write_plan intent: if no data was loaded at all after the first fetch attempt,
        # retry once — the LLM may have described its intent without calling tools.
        if state.get("intent") == "write_plan" and not state.get("db_snapshot") and fetch_iter < 2:
            logger.info("agent: route_fetch → fetch_context (write_plan with no data, retry fetch iter=%d)", fetch_iter)
            return "fetch_context"
        logger.info("agent: route_fetch → plan_actions (fetch_iteration=%d)", fetch_iter)
        return "plan_actions"

    logger.info("agent: route_fetch → fetch_context (fetch_iteration=%d, no read_tool_calls)", fetch_iter)
    return "fetch_context"


def _route_validate(state: AgentState) -> str:
    if state.get("validation_errors") and state.get("plan_iteration", 0) < _MAX_PLAN_ITERATIONS:
        return "plan_actions"
    return "stage_proposals"


# ── Graph construction ────────────────────────────────────────────────────

_llm_retry = RetryPolicy(
    max_attempts=4,
    retry_on=(_AnthropicAPIStatusError,),
    backoff_factor=2.0,
    initial_interval=2.0,
    max_interval=30.0,
    jitter=True,
)

_graph_builder = StateGraph(AgentState)
_graph_builder.add_node("classify_intent",   _node_classify_intent,   retry=_llm_retry)
_graph_builder.add_node("answer_directly",   _node_answer_directly,   retry=_llm_retry)
_graph_builder.add_node("fetch_context",    _node_fetch_context,     retry=_llm_retry)
_graph_builder.add_node("execute_reads",     _node_execute_reads)
_graph_builder.add_node("answer_from_reads", _node_answer_from_reads, retry=_llm_retry)
_graph_builder.add_node("plan_actions",      _node_plan_actions,      retry=_llm_retry)
_graph_builder.add_node("validate_plan",     _node_validate_plan,     retry=_llm_retry)
_graph_builder.add_node("stage_proposals",   _node_stage_proposals)

_graph_builder.set_entry_point("classify_intent")
_graph_builder.add_conditional_edges("classify_intent",  _route_classify)
_graph_builder.add_conditional_edges("fetch_context",   _route_fetch)
_graph_builder.add_conditional_edges("execute_reads",   _route_fetch)
_graph_builder.add_edge("answer_directly",   END)
_graph_builder.add_edge("answer_from_reads", END)
_graph_builder.add_edge("plan_actions",      "validate_plan")
_graph_builder.add_conditional_edges("validate_plan", _route_validate)
_graph_builder.add_edge("stage_proposals",   END)

_agent_graph = _graph_builder.compile()

_NODE_LABELS: dict[str, str] = {
    "classify_intent":   "Understanding your request",
    "fetch_context":     "Deciding what to load",
    "execute_reads":     "Loading model data",
    "answer_from_reads": "Composing answer",
    "plan_actions":      "Planning changes",
    "validate_plan":     "Reviewing proposal",
    "stage_proposals":   "Preparing changes",
    "answer_directly":   "Thinking",
}



# ---------------------------------------------------------------------------
# Confirm / cancel helpers
# ---------------------------------------------------------------------------

def _is_confirm_message(message: str) -> bool:
    return message.strip().lower() in {"confirm", "yes", "approve", "run", "execute" }


def _is_cancel_message(message: str) -> bool:
    return message.strip().lower() in {"cancel", "stop", "abort"}


# ---------------------------------------------------------------------------
# Tool dispatcher
# ---------------------------------------------------------------------------

# Read dispatch tables — built once at import time.
# List reads (state context): return list, message uses count
_LIST_READS_SC: dict[str, tuple[Any, str]] = {
    "get_parameters":   (get_parameters_tool,   "Parameters"),
    "list_simulations": (list_simulations_tool,  "Simulations"),
}
# Single-entity reads (state context): may return None → "not found"
_SINGLE_READS_SC: dict[str, tuple[Any, str, str]] = {
    "get_parameter": (get_parameter_tool, "parameter_id", "Parameter"),
}

_OPERAND_READS_UC: dict[str, tuple[Any, str]] = {}


_WRITE_DISPATCH: dict[str, tuple[type[BaseModel], Any, bool, str, bool]] = {
    "update_state":     (UpdateStateInput,      update_state_tool,     False, "Model updated.",               True),
    "delete_state":     (DeleteStateInput,      delete_state_tool,     False, "Model deleted.",               True),
    "create_parameter": (CreateParameterInput,  create_parameter_tool, True,  "Parameter '{name}' created.",  False),
    "update_parameter": (UpdateParameterInput,  update_parameter_tool, False, "Parameter updated.",           True),
    "delete_parameter": (DeleteParameterInput,  delete_parameter_tool, False, "Parameter deleted.",           True),
}


def success_result(tool_name: str, payload: Any, message: str) -> AgentToolResult:
    return AgentToolResult(tool_name=tool_name, status="ok", payload=payload, user_message=message)


def _err_result(tool_name: str, message: str) -> AgentToolResult:
    return AgentToolResult(tool_name=tool_name, status="error", payload=None, user_message=message)


async def _run_tool(
    db_session: AsyncSession,
    user_id: int,
    state_id: int | None,
    action: AgentAction,
) -> AgentToolResult:
    tool          = action.tool_name
    action_params = action.parameters
    state_context = {"db_session": db_session, "state_id": state_id, "user_id": user_id}
    user_context  = {"db_session": db_session, "user_id": user_id}

    # ── Reads ─────────────────────────────────────────────────────────────────
    if tool == "get_state_snapshot":
        if state_id is None:
            return _err_result(tool, "No model is open. Navigate to a model page first, or use get_states to list available models.")
        return success_result(tool, await get_state_snapshot_tool(**state_context), "State snapshot loaded.")
    if tool == "get_last_simulation":
        if state_id is None:
            return _err_result(tool, "No model is open. Navigate to a model page first, or use get_states to list available models.")
        payload = await get_last_simulation_tool(**state_context)
        if not payload:
            return _err_result(tool, "No simulation found for this state. Run a simulation or start an operation first.")
        raw_hist = payload.pop("history", None)
        if raw_hist:
            multi_index_info = payload.get("multi_index")
            payload["history"] = _agg_history(
                raw_hist,
                axis0_labels=multi_index_info["axis0_labels"] if multi_index_info else None,
                axis1_length=multi_index_info["shape"][1] if multi_index_info else None,
            )
        steps_done  = payload.get("steps_done", payload.get("total_steps", 0))
        total_steps = payload.get("total_steps", steps_done)
        is_running  = payload.get("status") == "running"
        label = f"in progress — step {steps_done}/{total_steps}" if is_running else f"{steps_done} steps"
        return success_result(tool, payload, f"Last simulation loaded ({label}).")
    if tool == "run_simulation":
        if state_id is None:
            return _err_result(tool, "No model is open. Open a model first, then ask to run a simulation.")
        # Late import to avoid circular dependency (simulation router imports from agent)
        from api.routers.simulation import _build_state_from_db
        from services.state_builder import _load_state_graph
        from models.crud.simulation import create_simulation
        from schemas.simulation import SimulationCreate
        from backend.engine import display_value
        steps = int(action_params.get("steps", 12))
        if steps > 50:
            return _err_result(
                tool,
                f"Requested {steps} steps exceeds the 50-step limit for AI-driven simulations. "
                "Tell the user to run the full simulation from the Simulate panel in the UI, "
                "then ask you to analyse it — you can fetch the results with get_last_simulation.",
            )
        dt = float(action_params.get("dt", 1.0))
        show_table: bool = bool(action_params.get("show_table", False))
        constraints = action_params.get("constraints") or None
        overrides: dict = action_params.get("overrides") or {}
        db_sim = await create_simulation(db_session, SimulationCreate(state_id=state_id, steps=steps, dt=dt), user_id=user_id)
        try:
            # Use _load_state_graph directly to avoid HTTPException from _build_state_from_db
            db_state_obj = await _load_state_graph(db_session, state_id, user_id)
            if not db_state_obj:
                db_sim.status = "failed"
                await db_session.commit()
                return _err_result(tool, "Model not found.")
            sim_state, stateful_by_id, stateless_by_id = await _build_state_from_db(db_session, state_id, user_id)
            if not stateful_by_id and not stateless_by_id:
                db_sim.status = "failed"
                await db_session.commit()
                return _err_result(
                    tool,
                    f"Model '{db_state_obj.name}' has no parameters defined. "
                    "Add at least one stateful and one stateless parameter before running a simulation.",
                )
            if overrides:
                import numpy as np
                all_by_name = {
                    **{p.name: p for p in sim_state.stateless_parameters},
                    **{p.name: p for p in sim_state.stateful_parameters},
                }
                for var_name, val in overrides.items():
                    arr = np.asarray(val, dtype=np.float64)
                    engine_param = all_by_name.get(var_name)
                    if engine_param is not None:
                        engine_param.value.value = arr
            # Run full simulation without graph (avoids keeping N-step autodiff graph in memory).
            history: dict = sim_state.simulate(steps=steps, dt=dt, constraints=constraints, attach_graph=False)  # type: ignore[assignment]
            final = {p.name: display_value(p.value.value) for p in stateful_by_id.values()}

            # One extra step with graph attached — same trick as the HTTP endpoint.
            # Gives last-step gradients for the influence graph without the memory cost.
            from api.routers.simulation import _scalar_grad as _sgr
            _all_stateful  = sim_state.stateful_parameters
            _all_stateless = sim_state.stateless_parameters

            def _grads() -> dict:
                return {
                    **{p.name: _sgr(p.gradient) for p in _all_stateless},
                    **{p.name: _sgr(p.value.gradient) for p in _all_stateful},
                }

            gradient_matrix: dict = {}
            try:
                sim_state.step(dt=dt, attach_graph=True)
                for _p in _all_stateful:
                    _p.value.backprop()
                    gradient_matrix[_p.name] = _grads()
                for _p in _all_stateless:
                    if _p.operation is not None and _p.name not in gradient_matrix:
                        try:
                            _p.value.backprop()
                            gradient_matrix[_p.name] = _grads()
                        except Exception:
                            pass
            except Exception:
                pass  # best-effort; calibration recomputes BPTT independently

            db_sim.status = "completed"
            db_sim.results = {"history": history, "final_parameters": final, "gradient_matrix": gradient_matrix, "overrides": overrides or None}
            db_sim.finished_at = datetime.now(timezone.utc)
            await db_session.commit()
            summary = {k: {"initial": vals[0], "final": vals[-1]} for k, vals in history.items() if vals}
            payload = {"steps": steps, "dt": dt, "final_parameters": final, "trajectory_summary": summary, "history": _agg_history(history), "show_table": show_table}
            if overrides:
                payload["overrides_applied"] = overrides
            msg = f"Simulation ran for {steps} steps."
            if overrides:
                msg += f" Overrides applied (not saved): {overrides}."
            return success_result(tool, payload, msg)
        except Exception as exc:
            logger.exception("agent run_simulation failed state_id=%s", state_id)
            db_sim.status = "failed"
            db_sim.results = {"error": str(exc)}
            db_sim.finished_at = datetime.now(timezone.utc)
            await db_session.commit()
            return _err_result(tool, f"Simulation failed: {exc}")
    if tool == "run_calibration":
        if state_id is None:
            return _err_result(tool, "No model is open. Open a model first.")
        observed: dict[str, float] = {k: float(v) for k, v in (action_params.get("observed") or {}).items()}
        if not observed:
            return _err_result(tool, "No observed values provided.")
        from sqlalchemy import select as _select
        from models.simulation import Simulation as _Sim
        from models.state import State as _State
        from models.crud.parameter import get_parameters_by_state as _get_params
        from api.routers.calibration import _calibrate_pure, _scalar as _cal_scalar, _compute_bptt_gradients
        from api.routers.simulation import _build_state_from_db as _agent_build_state
        from schemas.calibration import ObservedPoint as _ObservedPoint
        simulation_id = action_params.get("simulation_id")
        if simulation_id is not None:
            qr = await db_session.execute(
                _select(_Sim)
                .join(_State, _State.id == _Sim.state_id)
                .where(_Sim.id == simulation_id, _State.user_id == user_id, _Sim.status == "completed")
            )
        else:
            qr = await db_session.execute(
                _select(_Sim)
                .join(_State, _State.id == _Sim.state_id)
                .where(_Sim.state_id == state_id, _State.user_id == user_id, _Sim.status == "completed")
                .order_by(_Sim.created_at.desc())
                .limit(1)
            )
        db_sim = qr.scalar_one_or_none()
        if not db_sim or not db_sim.results:
            hint = f"Simulation {simulation_id} not found." if simulation_id else "No completed simulation found. Run a simulation first."
            return _err_result(tool, hint)
        history: dict = db_sim.results.get("history", {})
        gradient_matrix: dict = db_sim.results.get("gradient_matrix", {})
        if not history:
            return _err_result(tool, "Simulation history is empty. Re-run the simulation.")
        if not gradient_matrix:
            return _err_result(tool, "No gradient data in last simulation. Re-run to generate calibration data.")
        all_parameters = await _get_params(db_session, state_id, user_id=user_id)
        stateful_by_name = {p.name: p for p in all_parameters if p.kind == "stateful"}
        leaf_param_by_name = {p.name: p for p in all_parameters if p.kind == "stateless" and p.operation is None}
        # Resolve observed values to drift dicts at the requested step (default: last step)
        _raw_step = action_params.get("step")
        _initial_step_idx: int = int(_raw_step) if _raw_step is not None else -1
        drift_by_name: dict[str, float] = {}
        observed_final_by_name: dict[str, float] = {}
        predicted_final_by_name: dict[str, float] = {}
        _step_for_bptt_by_name: dict[str, int | None] = {}  # per-variable; None = last step
        for var_name, obs_val in observed.items():
            series = history.get(var_name)
            if series is None:
                continue
            step_idx = _initial_step_idx  # fresh per variable — avoid shared mutation
            if step_idx >= len(series) or step_idx < -len(series):
                step_idx = -1
            _step_for_bptt_by_name[var_name] = None if step_idx < 0 else step_idx
            predicted = _cal_scalar(series[step_idx])
            drift_by_name[var_name] = (predicted - obs_val) / (abs(obs_val) + 1e-8)
            observed_final_by_name[var_name] = obs_val
            predicted_final_by_name[var_name] = predicted
        if not drift_by_name:
            names = list(observed)
            return _err_result(tool, f"None of the observed variables {names} were found in the simulation history.")
        # Compute exact BPTT gradients — same logic as the HTTP calibration endpoint
        n_steps_stored = max(len(v) for v in history.values()) - 1
        obs_points = {
            name: _ObservedPoint(value=obs_val, step=_step_for_bptt_by_name.get(name))
            for name, obs_val in observed.items()
            if name in drift_by_name
        }
        try:
            _bptt_state, _, _ = await _agent_build_state(db_session, state_id, user_id=user_id)
            _exact_gm = _compute_bptt_gradients(
                _bptt_state, obs_points, n_steps_stored, float(getattr(db_sim, "dt", 1.0))
            )
            effective_gm = {**gradient_matrix, **_exact_gm}
        except Exception:
            effective_gm = gradient_matrix  # fall back to stored gradient if engine build fails
        cal = _calibrate_pure(
            drift_by_name=drift_by_name,
            observed_final_by_name=observed_final_by_name,
            predicted_final_by_name=predicted_final_by_name,
            gradient_matrix=effective_gm,
            stateful_by_name=stateful_by_name,
            leaf_param_by_name=leaf_param_by_name,
        )
        payload = {
            "overall_drift_pct": cal["overall_drift_pct"],
            "variable_drifts": cal["variable_drifts"][:5],
            "suggestions": cal["suggestions"][:5],
            "missing_equation_hint": cal["missing_equation_hint"],
        }
        top = cal["suggestions"][0] if cal["suggestions"] else None
        msg = f"Calibration complete. Overall drift: {cal['overall_drift_pct']}%."
        if top:
            msg += (
                f" Top adjustment: '{top['parameter_name']}' "
                f"{top['current_value']} → {top['suggested_value']} "
                f"({round(top['impact_score'] * 100)}% of influence signal)."
            )
        return success_result(tool, payload, msg)
    if tool == "get_states":
        payload = await get_states_tool(**user_context)
        return success_result(tool, payload, f"States loaded: {len(payload)}.")
    if tool == "list_operations":
        from models.crud.simulation import get_all_operations as _get_all_ops
        rows = await _get_all_ops(db_session, user_id=user_id)
        payload_list = [dict(r) for r in rows]
        return success_result(tool, payload_list, f"Operations loaded: {len(payload_list)}.")
    if tool == "list_checkpoints":
        from models.crud.simulation import get_all_checkpoints as _get_all_ckpts
        rows = await _get_all_ckpts(db_session, user_id=user_id, limit=30)
        payload_list = [dict(r) for r in rows]
        return success_result(tool, payload_list, f"Checkpoints loaded: {len(payload_list)}.")
    if tool == "get_operation":
        from models.crud.simulation import get_operation as _get_operation
        op_id  = action_params.get("operation_id")
        op_name = action_params.get("name")
        if not op_id and not op_name:
            return _err_result(tool, "Provide either operation_id or name.")
        row = await _get_operation(db_session, user_id=user_id, operation_id=op_id, name=op_name)
        if not row:
            label = f"id={op_id}" if op_id else f"name='{op_name}'"
        return (success_result(tool, row, "Operation loaded.") if row
                else _err_result(tool, f"Operation not found ({label})."))
    _STATE_CTX_TOOLS = {*_LIST_READS_SC.keys(), *_SINGLE_READS_SC.keys(), "get_state_snapshot", "get_last_simulation"}
    if tool in _STATE_CTX_TOOLS and state_id is None:
        return _err_result(tool, "No model is open. Navigate to a model page first, or use get_states to list available models.")
    if tool in _LIST_READS_SC:
        tool_function, label = _LIST_READS_SC[tool]
        payload = await tool_function(**state_context)
        return success_result(tool, payload, f"{label} loaded: {len(payload)}.")
    if tool in _SINGLE_READS_SC:
        tool_function, key, label = _SINGLE_READS_SC[tool]
        payload = await tool_function(**state_context, **{key: action_params[key]})
        return (success_result(tool, payload, f"{label} loaded.") if payload
                else _err_result(tool, f"{label} not found."))
    if tool in _OPERAND_READS_UC:
        tool_function, key = _OPERAND_READS_UC[tool]
        payload = await tool_function(**user_context, **{key: action_params[key]})
        return success_result(tool, payload, f"Operands loaded: {len(payload)}.")

    if tool == "render":
        return success_result(tool, action_params, f"Block rendered ({action_params.get('format', 'unknown')}).")

    # ── load_external_values ──────────────────────────────────────────────────
    if tool == "load_external_values":
        if state_id is None:
            return _err_result(tool, "No model open. Navigate to a model page first.")
        from models.parameter import Parameter as _Parameter
        from sqlalchemy import select as _sel
        import httpx as _httpx
        from backend.config import settings as _cfg

        def _decrypt(raw: str | None) -> str | None:
            if not raw:
                return None
            try:
                from cryptography.fernet import Fernet
                return Fernet(_cfg.encryption_key.encode()).decrypt(raw.encode()).decode()
            except Exception:
                return raw

        parameters_with_sources = (await db_session.execute(
            _sel(_Parameter).where(_Parameter.state_id == state_id, _Parameter.data_source.isnot(None))
        )).scalars().all()
        if not parameters_with_sources:
            return _err_result(tool, "No parameters have an external data source configured.")

        results, errors = [], []
        async with _httpx.AsyncClient(timeout=10) as http:
            for obj in parameters_with_sources:
                cfg = obj.data_source
                url = cfg.get("url", "")
                json_path = cfg.get("json_path")
                token   = _decrypt(cfg.get("token"))
                api_key = _decrypt(cfg.get("api_key"))
                api_key_param = cfg.get("api_key_param") or "api_key"
                headers = {"Authorization": f"Bearer {token}"} if token else {}
                if api_key:
                    sep = "&" if "?" in url else "?"
                    url = f"{url}{sep}{api_key_param}={api_key}"
                try:
                    r = await http.get(url, headers=headers)
                    r.raise_for_status()
                    if json_path:
                        from jsonpath_ng import parse as _jp
                        norm = json_path if json_path.startswith("$") else f"$.{json_path}"
                        matches = _jp(norm).find(r.json())
                        if not matches:
                            raise ValueError(f"json_path '{norm}' matched nothing")
                        value = float(matches[0].value)
                    else:
                        value = float(r.text.strip())
                    obj.value = value
                    results.append({"name": obj.name, "kind": obj.kind, "value": value, "status": "ok"})
                except Exception as exc:
                    errors.append({"name": obj.name, "kind": obj.kind, "status": "error", "error": str(exc)})
        await db_session.commit()
        ok_count = len(results)
        err_count = len(errors)
        msg = f"Synced {ok_count} variable(s) from external sources."
        if err_count:
            msg += f" {err_count} failed: {', '.join(e['name'] for e in errors)}."
        if ok_count:
            from services.operations.simulation import _write_notification as _wn
            await _wn(db_session, state_id, event="agent_action",
                      message=f"AI synced {ok_count} variable(s) from external sources.",
                      data={"synced": [r["name"] for r in results]})
        return success_result(tool, {"synced": results, "errors": errors}, msg)

    # ── apply_calibration ─────────────────────────────────────────────────────
    if tool == "apply_calibration":
        if state_id is None:
            return _err_result(tool, "No model open. Navigate to a model page first.")
        from models.crud.calibration import get_calibrations_by_state as _get_cals
        from models.crud.parameter import update_parameter as _upd_param
        from schemas.parameter import ParameterUpdate
        records = await _get_cals(db_session, state_id, user_id=user_id, limit=1)
        if not records:
            return _err_result(tool, "No calibration records found. Run run_calibration first.")
        suggestions = records[0].suggestions or []
        if not suggestions:
            return _err_result(tool, "Latest calibration has no suggestions.")
        applied, skipped = 0, 0
        for sug in suggestions:
            vid   = sug.get("parameter_id")
            value = sug.get("suggested_value")
            if vid is None or value is None:
                skipped += 1
                continue
            try:
                await _upd_param(db_session, vid, ParameterUpdate(value=value), user_id=user_id)
                applied += 1
            except Exception:
                skipped += 1
        await db_session.commit()
        if applied:
            from services.operations.simulation import _write_notification as _wn
            await _wn(db_session, state_id, event="agent_action",
                      message=f"AI applied {applied} calibration adjustment(s) to the model.",
                      data={"applied": applied, "skipped": skipped})
        return success_result(tool, {"applied": applied, "skipped": skipped},
                              f"Applied {applied} calibration adjustment(s)."
                              + (f" {skipped} skipped." if skipped else ""))

    # ── schedule_operation ────────────────────────────────────────────────────
    if tool == "schedule_operation":
        from models.crud.simulation import create_simulation as _create_sim
        from schemas.simulation import SimulationCreate, TimeConfig
        from datetime import datetime as _dt
        target_state_id = action_params.get("state_id") or state_id
        if target_state_id is None:
            return _err_result(tool, "No model specified. Open a model or provide state_id.")
        validated_input = ScheduleOperationInput.model_validate(action_params)
        try:
            start_dt = _dt.fromisoformat(validated_input.start_time)
        except ValueError:
            return _err_result(tool, f"Invalid start_time '{validated_input.start_time}'. Use ISO 8601 format, e.g. '2026-06-01T09:00:00'.")
        tc = TimeConfig(start_time=start_dt, timestep_unit=validated_input.timestep_unit, delta_t=validated_input.delta_t)
        db_sim = await _create_sim(
            db_session,
            SimulationCreate(state_id=target_state_id, steps=validated_input.steps, dt=1.0, time_config=tc, name=validated_input.name),
            user_id=user_id,
        )
        # Schedule Celery task
        from services.operations.simulation import run_simulation as _run_op
        _run_op.apply_async(args=[db_sim.id], eta=start_dt)  # type: ignore[attr-defined]
        await db_session.commit()
        label = validated_input.name or f"{validated_input.steps} steps · {validated_input.timestep_unit}"
        return success_result(
            tool,
            {"id": db_sim.id, "state_id": target_state_id, "steps": validated_input.steps,
             "start_time": validated_input.start_time, "timestep_unit": validated_input.timestep_unit, "status": "pending"},
            f"Operation '{label}' scheduled for {validated_input.start_time}.",
        )

    # ── create_state (uses StateCreate wrapper, not a tool fn) ────────────────
    if tool == "create_state":
        validated_input = StateCreate.model_validate(action_params)
        obj = await create_state(db_session=db_session, state_schema=StateCreate(**validated_input.model_dump()), user_id=user_id)
        return success_result(tool, {"id": obj.id, "name": obj.name, "description": obj.description}, f"State '{validated_input.name}' created.")

    # ── All other writes: validate → unpack → call ────────────────────────────
    if tool in _WRITE_DISPATCH:
        schema_cls, tool_function, needs_state, message_template, nullable = _WRITE_DISPATCH[tool]
        validated_input = schema_cls.model_validate(action_params)
        # Allow LLM to target any model by passing state_id explicitly in the tool call;
        # falls back to the session state_id resolved at request time.
        tool_state_id  = getattr(validated_input, "state_id", None) if "state_id" in validated_input.model_fields_set else None
        active_context = {**state_context, "state_id": tool_state_id} if (needs_state and isinstance(tool_state_id, int)) else state_context
        parameters     = validated_input.model_dump(exclude={"state_id"})
        accepted_keys  = inspect.signature(tool_function).parameters.keys()
        parameters     = {key: value for key, value in parameters.items() if key in accepted_keys}
        payload        = await tool_function(**(active_context if needs_state else user_context), **parameters)
        if nullable and payload is None:
            entity = tool.split("_", 1)[1].replace("_", " ")
            return _err_result(tool, f"{entity} not found.")
        name = action_params.get("name", "")
        return success_result(tool, payload, message_template.format(name=name) if name else message_template.replace(" '{name}'", ""))

    return _err_result(tool, f"Unsupported tool '{tool}'.")



_TOOL_READABLE_LABELS: dict[str, str] = {
    "get_state_snapshot":    "Reading model overview",
    "get_states":            "Checking existing models",
    "get_parameters":        "Reading parameters",
    "get_parameter":         "Reading parameter",
    "create_state":          "Creating model",
    "update_state":          "Updating model",
    "delete_state":          "Deleting model",
    "delete_parameter":      "Deleting parameter",
    "create_parameter":      "Creating parameter",
    "update_parameter":      "Updating parameter",
    "delete_parameter":      "Deleting parameter",
    "run_simulation":        "Running simulation",
    "schedule_operation":    "Scheduling operation",
    "render":                "Rendering visualization",
    "propose_changes":       "Preparing changes",
}


def _fmt_call(tool_name: str, params: dict) -> str:
    """Format a tool call as a human-readable label for display."""
    label = _TOOL_READABLE_LABELS.get(tool_name)
    if label:
        name = params.get("name") or params.get("state_name") or params.get("kind")
        return f"{label}{f' — {name}' if name else ''}"
    if not params:
        return f"Calling {tool_name}()"
    parts = []
    for k, v in params.items():
        if isinstance(v, str):
            parts.append(f'{k}="{v}"')
        elif isinstance(v, list):
            parts.append(f"{k}=[…]" if len(v) > 2 else f"{k}={v!r}")
        else:
            parts.append(f"{k}={v}")
    return f"Calling {tool_name}({', '.join(parts)})"


def _make_human_summary(tool_name: str, parameters: dict, enriched: dict) -> str:
    """Generate a human-readable one-liner for any executed write action."""
    p = parameters
    state_name = enriched.get("state_name", "")
    in_model = f" · {state_name}" if state_name else ""

    def fmtval(v: Any) -> str:
        if v is None:
            return "?"
        if isinstance(v, (int, float)) and abs(v) >= 1000:
            return f"{v:,}"
        return str(v)

    def fmtdate(iso: str) -> str:
        try:
            from datetime import datetime as _dt
            d = _dt.fromisoformat(iso)
            return d.strftime("%b %-d, %Y")
        except Exception:
            return iso

    name_from_pl = enriched.get("name") or p.get("name")

    # Unified parameter tools
    if tool_name == "create_parameter":
        kind = p.get("kind", "stateless")
        tag = "stateful" if kind == "stateful" else "stateless"
        val = (f" — `{p.get('operation')}`" if p.get("operation")
               else (f" = `{fmtval(p.get('value'))}`" if p.get("value") is not None else ""))
        return f"Created `§{tag}:{name_from_pl or '?'}`{val}{in_model}"

    if tool_name == "update_parameter":
        kind = enriched.get("kind", "stateless")
        tag = "stateful" if kind == "stateful" else "stateless"
        val = (f" → `{p.get('operation')}`" if p.get("operation")
               else (f" → `{fmtval(p.get('value'))}`" if p.get("value") is not None else ""))
        return f"Updated `§{tag}:{name_from_pl or '?'}`{val}{in_model}"

    if tool_name == "create_state":
        desc = f" — {p.get('description')}" if p.get("description") else ""
        return f"Created model **{name_from_pl or '?'}**{desc}"

    if tool_name == "update_state":
        name_part = f" **{p.get('name')}**" if p.get("name") else ""
        return f"Updated model{name_part}"

    if tool_name == "delete_state":
        return f"Deleted model (id {p.get('state_id')})"

    if tool_name == "delete_parameter":
        name_from_pl2 = enriched.get("name", "")
        kind = enriched.get("kind", "stateless")
        tag = "stateful" if kind == "stateful" else "stateless"
        return f"Deleted `§{tag}:{name_from_pl2 or p.get('parameter_id')}`"

    if tool_name == "schedule_operation":
        op_name = f" **{p.get('name')}**" if p.get("name") else ""
        steps = f"{p.get('steps')} steps" if p.get("steps") is not None else ""
        unit = f"· {p.get('timestep_unit')}" if p.get("timestep_unit") else ""
        start = f" · starts {fmtdate(p['start_time'])}" if p.get("start_time") else ""
        model = f" · on **{state_name}**" if state_name else ""
        return f"Scheduled operation{op_name} — {steps} {unit}{start}{model}"

    if tool_name == "apply_calibration":
        applied = enriched.get("applied", 0)
        skipped = enriched.get("skipped", 0)
        skip_note = f", {skipped} skipped" if skipped else ""
        return f"Applied calibration — {applied} adjustment(s){skip_note}{in_model}"

    # Generic fallback for future tools
    label = tool_name.replace("_", " ").title()
    name_part = f" `{name_from_pl}`" if name_from_pl else ""
    return f"{label}{name_part}{in_model}"


async def _enrich_action_payload(
    db_session: AsyncSession,
    tool_name: str,
    parameters: dict,
    payload: Any,
    state_id: int | None,
) -> Any:
    """Attach structural names and a human_summary to action payloads for richer UI display."""
    if payload is None or isinstance(payload, list):
        return payload  # read tools return lists — pass through unchanged
    from sqlalchemy import select as _sel
    from models.state import State as _State

    enriched: dict = dict(payload) if isinstance(payload, dict) else {}

    # Resolve the effective state_id for this action
    target_sid = parameters.get("state_id") if tool_name == "schedule_operation" else state_id
    if target_sid:
        _st = (await db_session.execute(_sel(_State).where(_State.id == target_sid))).scalar_one_or_none()
        if _st:
            enriched["state_name"] = _st.name

    if tool_name in ("create_parameter", "update_parameter"):
        pass  # no extra enrichment needed for unified parameters

    enriched["human_summary"] = _make_human_summary(tool_name, parameters, enriched)
    return enriched


async def _execute_action(
    db_session: AsyncSession,
    user_id: int,
    state_id: int | None,
    action: AgentAction,
    trace_id: str,
) -> AgentAction:
    kind = "WRITE" if action.write_action else "read"
    logger.info("agent [%s] exec %-5s %-35s %s",
                trace_id, kind, action.tool_name,
                _jdumps(action.parameters) if action.parameters else "{}")

    t0 = datetime.now(timezone.utc)
    try:
        result = await _run_tool(
            db_session=db_session, user_id=user_id,
            state_id=state_id, action=action,
        )
        elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
        action.status = "executed" if result.status == "ok" else "failed"
        action.result_message = result.user_message
        action.payload = await _enrich_action_payload(
            db_session, action.tool_name, action.parameters or {}, result.payload, state_id
        )
        if action.write_action and action.status == "executed":
            await db_session.commit()

        icon = "✓" if action.status == "executed" else "✗"
        logger.info("agent [%s] %s %-35s %s (%dms)",
                    trace_id, icon, action.tool_name, result.user_message, elapsed_ms)
        return action

    except Exception as exc:
        from pydantic import ValidationError as _PydanticValidationError
        from sqlalchemy.exc import IntegrityError as _IntegrityError
        from fastapi import HTTPException as _HTTPException
        elapsed_ms = int((datetime.now(timezone.utc) - t0).total_seconds() * 1000)
        await db_session.rollback()
        action.status = "failed"
        if isinstance(exc, _HTTPException):
            detail = exc.detail
            action.result_message = detail if isinstance(detail, str) else _SAFE_ERROR_MESSAGE
        elif isinstance(exc, _PydanticValidationError):
            first = exc.errors()[0]
            raw = first.get("msg", "")
            action.result_message = raw.removeprefix("Value error, ").strip() or _SAFE_ERROR_MESSAGE
        elif isinstance(exc, _IntegrityError):
            detail = str(getattr(exc, "orig", exc)).lower()
            if "unique" in detail or "duplicate" in detail:
                action.result_message = "An entity with that name already exists."
            else:
                action.result_message = _SAFE_ERROR_MESSAGE
        else:
            action.result_message = _SAFE_ERROR_MESSAGE
        logger.exception("agent [%s] ✗ %s raised after %dms", trace_id, action.tool_name, elapsed_ms)
        return action


# ---------------------------------------------------------------------------
# Answer formatting
# ---------------------------------------------------------------------------

_TOOL_VERB: dict[str, str] = {
    "create_state":   "Create model",
    "update_state":   "Update model",
    "create_parameter": "Create parameter",
    "update_parameter": "Update parameter",
    "schedule_operation": "Schedule operation",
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
            return {k: v for k, v in payload.items() if k not in ("id", "history")}
        return payload

    executed_detail = [
        {"result_message": a.result_message, "payload": _strip_ids(a.payload)}
        for a in executed_actions
    ]
    prompt = (
        "You are Scillion Copilot. The user asked a question and the system fetched live data. "
        "Answer directly from executed_actions — use concrete names and values. "
        "Do not say 'I reviewed your setup'. Do not expose internal IDs or tool names.\n\n"
        f"user_message={message}\nexecuted_actions={_jdumps(executed_detail)}"
    )

    model = _renderer_model
    msgs: list[BaseMessage] = [
        SystemMessage(content="You are Scillion Copilot. Be helpful, concise and natural."),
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
# Rich block assembly
# ---------------------------------------------------------------------------

def _build_rich_blocks(executed: list[AgentAction]) -> list[dict]:
    """Deterministically assemble visual blocks from tool results — no extra LLM call."""
    blocks: list[dict] = []
    for action in executed:
        if action.tool_name not in ("run_simulation", "run_calibration", "get_last_simulation", "render"):
            continue
        if action.status != "executed" or not action.payload:
            continue
        p = action.payload
        if action.tool_name == "render":
            fmt = p.get("format", "chart")
            if fmt == "chart":
                blocks.append({"type": "custom_chart", "title": p.get("title", ""), "series": p.get("series", []), "x_label": p.get("x_label"), "y_label": p.get("y_label")})
            elif fmt == "metric_cards":
                blocks.append({"type": "custom_metric_cards", "title": p.get("title", ""), "cards": p.get("cards", [])})
            elif fmt == "table":
                blocks.append({"type": "custom_table", "title": p.get("title", ""), "headers": p.get("headers", []), "rows": p.get("rows", [])})
            continue
        history = p.get("history")
        if history:
            blocks.append({"type": "simulation_chart", "history": history, "steps": p.get("steps", 0)})
        if p.get("show_table", False):
            summary = p.get("trajectory_summary") or p.get("variables")
            final   = p.get("final_parameters")
            if summary or final:
                blocks.append({"type": "metric_cards", "summary": summary or {}, "final_parameters": final or {}})
    return blocks


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------


async def run_agent(
    db_session: AsyncSession,
    user_id: int,
    state_id: int | None,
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
    state_id: int | None,
    session_id: str,
    message: str,
    memory: AgentMemory,
    confirm_action_ids: list[str] | None = None,
    cancel_pending: bool = False,
):
    """Async generator yielding SSE dicts: {type: 'thinking'|'done', ...}"""
    trace_id   = uuid4().hex[:12]
    turn_start = datetime.now(timezone.utc)

    # Resolve: explicit request state > id persisted from a prior create_state in this chat
    _prior_sid = (memory.context or {}).get("active_state_id")
    effective_state_id: int | None = state_id or (_prior_sid if isinstance(_prior_sid, int) else None)

    # Load state + user settings directly so the agent has full context.
    # Done here (not via memory.global_context) to avoid SQLAlchemy expiry issues.
    from models.crud.state import get_state as _get_state
    from models.user import User as _UserModel
    from sqlalchemy import select as _select
    _db_state = await _get_state(db_session, effective_state_id, user_id=user_id) if effective_state_id else None
    _state_name        = _db_state.name        if _db_state else None
    _state_description = _db_state.description if _db_state else None

    _user_row = (await db_session.execute(
        _select(_UserModel).where(_UserModel.id == user_id).limit(1)
    )).scalars().first()
    _user_settings: dict = dict(_user_row.settings or {}) if _user_row else {}
    _autonomy_level: str = _user_settings.get("agent_autonomy_level", "supervised")

    messages:        list[ChatMessage]  = [ChatMessage(**message) for message in (memory.messages or [])]
    pending_actions: list[AgentAction]  = [AgentAction(**a) for a in (memory.pending_actions or [])]
    context:         dict[str, Any]     = dict(memory.context or {})  # type: ignore[arg-type]
    messages.append(ChatMessage(role="user", content=message))

    executed_actions:  list[AgentAction] = []
    proposed_actions:  list[AgentAction] = []
    pending_confirmation                 = False
    direct_answer: str | None            = None

    def _done(answer: str, pending_conf: bool, proposed: list, executed: list) -> dict:
        rich_blocks = _build_rich_blocks(executed)
        executed_write_actions = [a.model_dump() for a in executed if a.write_action and a.status == "executed"]
        messages.append(ChatMessage(
            role="assistant",
            content=answer,
            blocks=rich_blocks or None,
            executed_actions=executed_write_actions or None,
        ))
        memory.messages         = [message.model_dump() for message in messages[-50:]]
        memory.pending_actions  = [a.model_dump() for a in pending_actions]
        memory.context          = context
        return {
            "type": "done",
            "session_id": session_id,
            "answer": answer,
            "blocks": rich_blocks,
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
        context.pop("_pending_created_at", None)
        yield _done("Pending actions expired for safety. Please request the action again.", False, [], [])
        return

    # ── Cancel ────────────────────────────────────────────────────────────────
    if cancel_pending or _is_cancel_message(message):
        cancelled = [
            a.model_copy(update={"status": "cancelled", "result_message": "Cancelled by user."})
            for a in pending_actions
        ]
        pending_actions = []
        context.pop("_pending_created_at", None)
        yield _done("Pending actions cancelled.", False, cancelled, [])
        return

    # ── Confirm ───────────────────────────────────────────────────────────────
    if pending_actions:
        selected = set(confirm_action_ids or [])
        if _is_confirm_message(message) and not selected:
            selected = {a.action_id for a in pending_actions}
        # Autonomy-based auto-confirm (skips user confirmation step)
        if not selected:
            if _autonomy_level == "autonomous":
                selected = {a.action_id for a in pending_actions}

        if selected:
            yield {"type": "thinking", "text": "Executing changes…"}
            remaining: list[AgentAction] = []
            for action in pending_actions:
                if action.action_id in selected:
                    executed_action = await _execute_action(
                        db_session=db_session, user_id=user_id,
                        state_id=effective_state_id, action=action, trace_id=trace_id,
                    )
                    executed_actions.append(executed_action)
                    if executed_action.tool_name == "create_state" and executed_action.status == "executed" and isinstance(executed_action.payload, dict):
                        new_sid = executed_action.payload.get("id")
                        if isinstance(new_sid, int):
                            context["active_state_id"] = new_sid
                            effective_state_id = new_sid
                else:
                    remaining.append(action)
            pending_actions = remaining
            if not pending_actions:
                context.pop("_pending_created_at", None)
        else:
            pending_confirmation = True
            proposed_actions     = pending_actions

    # ── Run phased graph ────────────────────────────────────────────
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

        _block_sink: list[AgentAction] = []
        _call_log_sink: list[dict] = []
        # Merge: user settings base + any stored global_context + fresh state info
        _global_ctx = {**_user_settings, **dict(memory.global_context or {})}
        if _state_name:
            _global_ctx["state_name"] = _state_name
        if _state_description:
            _global_ctx["state_description"] = _state_description
        logger.info("agent [%s] global_ctx keys=%s", trace_id, list(_global_ctx.keys()))

        graph_config = {
            "configurable": {
                "db_session":     db_session,
                "user_id":        user_id,
                "state_id":       effective_state_id,
                "answer_model":   _answer_model,
                "fetch_model":    _fetch_model,
                "plan_model":     _plan_model,
                "global_context": _global_ctx,
                "block_sink":     _block_sink,
                "call_log_sink":  _call_log_sink,
            },
            "recursion_limit": 30
        }

        try:
            initial_input: AgentState = {
                "messages":         history,
                "trace_id":         trace_id,
                "db_snapshot":      {},
                "intent":           "write_plan",
                "fetch_iteration":  0,
                "read_tool_calls":  [],
                "plan_iteration":   0,
                "validation_errors": [],
                "planned_actions":  [],
                "proposed_actions": [],
                "direct_answer":    None,
            }

            # Nodes whose LLM output should be streamed token-by-token to the client
            _STREAM_NODES = frozenset({"answer_directly", "answer_from_reads", "plan_actions"})
            _streamed_text: str = ""

            async for mode, data in _agent_graph.astream(
                initial_input,
                config=graph_config,
                stream_mode=["updates", "values", "messages"],
            ):
                if mode == "updates":
                    for node_name, node_output in data.items():
                        if node_name == "execute_reads" and isinstance(node_output, dict):
                            if _call_log_sink:
                                for entry in list(_call_log_sink):
                                    yield {
                                        "type": "thinking",
                                        "text": _fmt_call(entry["name"], entry["params"]),
                                        "kind": "tool_call",
                                        "ok": entry.get("ok", True),
                                    }
                                _call_log_sink.clear()
                            else:
                                yield {"type": "thinking", "text": "Model data loaded"}
                        else:
                            yield {"type": "thinking", "text": _NODE_LABELS.get(node_name, "Thinking…")}

                elif mode == "messages":
                    # data is (message_chunk, metadata) — LangGraph token-level stream
                    message_chunk, metadata = data
                    node_name = metadata.get("langgraph_node", "")
                    if node_name in _STREAM_NODES:
                        chunk_text = message_chunk.content if isinstance(message_chunk.content, str) else ""
                        if chunk_text:
                            _streamed_text += chunk_text
                            direct_answer = _streamed_text
                            yield {"type": "answer_delta", "content": _streamed_text}

                elif mode == "values":
                    actions = data.get("proposed_actions") or data.get("planned_actions") or []
                    write_proposals = actions
                    # answer_delta already streamed token-by-token via "messages" mode above;
                    # only fall back to batch emit if nothing was streamed (e.g. classify_intent node)
                    if data.get("direct_answer") and not _streamed_text:
                        direct_answer = data["direct_answer"]
                        yield {"type": "answer_delta", "content": direct_answer}

            # _block_sink was populated by _node_execute_reads via the configurable.
            executed_actions.extend(_block_sink)

        except GraphRecursionError:
            # Agent hit the recursion limit mid-stream.
            # If actions were captured before the limit, surface them as proposals.
            # Otherwise give a clear error so the user can rephrase.
            logger.warning("agent: recursion_limit_hit trace_id=%s proposals_captured=%d", trace_id, len(write_proposals))
            if not direct_answer:
                if write_proposals:
                    direct_answer = "I hit my planning limit, but here's what I had ready — confirm to apply or cancel."
                else:
                    direct_answer = (
                        "I got stuck in a planning loop and wasn't able to complete this. "
                        "Try breaking the request into smaller steps: for example, create the stateless constants first, then the ones with formulas separately."
                    )

        except Exception as e:
            logger.exception("agent: stream_graph_exception trace_id=%s error=%s", trace_id, str(e))
            err_str = str(e).lower()
            if "credit balance" in err_str or "too low" in err_str or "billing" in err_str or "402" in err_str:
                direct_answer = "Our AI assistant is temporarily unavailable."
            elif "not_found_error" in err_str or ("404" in err_str and "model" in err_str):
                direct_answer = "The AI model configured for this assistant is no longer available. Update ANTHROPIC_MODEL in your settings and restart the server."
            elif "overloaded" in err_str or "529" in err_str:
                direct_answer = "Servers are temporarily at capacity. This usually resolves in a minute — please try again shortly."
            elif "rate limit" in err_str or "429" in err_str:
                direct_answer = "Our AI assistant is rate-limited right now. Please wait a moment and try again."
            elif not direct_answer:
                direct_answer = "Something went wrong while processing your request. Please try again."

        if write_proposals:
            if _autonomy_level == "autonomous":
                # Auto-execute all proposals without confirmation
                yield {"type": "thinking", "text": "Applying changes…"}
                for action in write_proposals[:_MAX_PENDING_ACTIONS]:
                    executed_action = await _execute_action(
                        db_session=db_session, user_id=user_id,
                        state_id=effective_state_id, action=action, trace_id=trace_id,
                    )
                    executed_actions.append(executed_action)
                    if executed_action.tool_name == "create_state" and executed_action.status == "executed" and isinstance(executed_action.payload, dict):
                        new_sid = executed_action.payload.get("id")
                        if isinstance(new_sid, int):
                            context["active_state_id"] = new_sid
                            effective_state_id = new_sid
                done_names = [a.tool_name for a in executed_actions if a.status == "executed"]
                if done_names and effective_state_id:
                    from services.operations.simulation import _write_notification as _wn
                    await _wn(db_session, effective_state_id, event="agent_action",
                              message=f"AI applied {len(done_names)} model change(s) automatically.",
                              data={"actions": done_names})
            else:
                # supervised — default: queue all for user confirmation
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