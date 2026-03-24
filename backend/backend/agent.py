from __future__ import annotations

from dataclasses import dataclass, field
import logging
import os
import re
from typing import Any, Dict, List, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.config import settings
from backend.models.crud.agent import (
    create_stock_tool,
    get_auxiliary_variables_tool,
    get_state_snapshot_tool,
    get_stocks_tool,
)
from openai import AsyncOpenAI  

from langgraph.graph import END, StateGraph 


HAS_OPENAI = True
HAS_LANGGRAPH = True
_SESSIONS: Dict[str, CopilotSessionMemory] = {}
_OPENAI_CLIENT: AsyncOpenAI | None = None
logger = logging.getLogger("uvicorn.error").getChild("agent")
logger.setLevel(logging.INFO)


class SimulationContext(BaseModel):
    stocks: Dict[str, float]
    optimization_history: Dict[str, List[float]] = Field(default_factory=dict)
    stock_value: float
    source: Literal["simulate", "optimize", "patterns"] = "optimize"


class AgentSuggestion(BaseModel):
    status: Literal["ok", "warning", "critical"]
    findings: List[str]
    actions: List[str]
    confidence: float = Field(ge=0.0, le=1.0)


@dataclass
class CopilotSessionMemory:
    messages: List[Dict[str, str]] = field(default_factory=list)
    context: Dict[str, Any] = field(default_factory=dict)

class AgentStateGraph(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True)

    user_id: int
    state_id: int
    message: str
    db_session: AsyncSession
    context: Dict[str, Any]
    planned_tool: str | None
    tool_result: str | None
    answer: str | None
    history: List[Dict[str, str]]


def _session_key(user_id: int, state_id: int, session_id: str) -> str:
    return f"{user_id}:{state_id}:{session_id}"


def update_session_context(user_id: int, state_id: int, session_id: str = "default", **context: Any) -> None:
    key = _session_key(user_id=user_id, state_id=state_id, session_id=session_id)
    session = _SESSIONS.setdefault(key, CopilotSessionMemory())
    session.context.update(context)


def _openai_model() -> str:
    return settings.OPENAI_MODEL or os.getenv("OPENAI_MODEL", "gpt-4o-mini")


def _get_openai_client() -> AsyncOpenAI | None:
    global _OPENAI_CLIENT
    api_key = settings.OPENAI_API_KEY or os.getenv("OPENAI_API_KEY")
    if not HAS_OPENAI or not api_key:
        return None
    if _OPENAI_CLIENT is None:
        _OPENAI_CLIENT = AsyncOpenAI(api_key=api_key)
    return _OPENAI_CLIENT


def _llm_status_reason() -> str:
    api_key = settings.OPENAI_API_KEY or os.getenv("OPENAI_API_KEY")
    if not HAS_OPENAI:
        return "missing_openai_package"
    if not api_key:
        return "missing_openai_api_key"
    return "ok"


def _fallback(message: str, context: Dict[str, Any], tool_result: str | None) -> str:
    lowered = message.lower()
    lines: List[str] = []

    if tool_result:
        lines.append(f"Contexto operativo: {tool_result}")

    stock_value = context.get("stock_value")
    source = context.get("source")
    if isinstance(stock_value, (int, float)):
        lines.append(f"Ultima metrica registrada: {float(stock_value):.4f} ({source or 'unknown source'}).")

    if "optimiz" in lowered or "adam" in lowered or source == "optimize":
        lines.append("Plan recomendado para optimizar con criterio:")
        lines.append("1) Empieza con dt entre 0.1 y 1.0, y 20-40 epochs para observar tendencia.")
        lines.append("2) Ajusta learning_rate en este orden: 0.01 -> 0.005 -> 0.001 si hay oscilaciones.")
        lines.append("3) Optimiza solo leaf nodes (coeficientes base), no variables derivadas.")
        lines.append("4) Revisa epoch_history: si parametros no se mueven, cambia parametros objetivo o sensibilidad.")
        return " ".join(lines)

    if "sindy" in lowered or "pattern" in lowered or "r2" in lowered or source == "patterns":
        lines.append("Plan recomendado para patrones (SINDy):")
        lines.append("1) Si R2 < 0.8, baja threshold y empieza con degree=2.")
        lines.append("2) Normaliza/limpia columnas ruidosas y evita variables casi constantes.")
        lines.append("3) Valida ecuaciones editadas antes de aplicar en BBDD.")
        return " ".join(lines)

    if "simul" in lowered or source == "simulate":
        lines.append("Plan recomendado para simulacion:")
        lines.append("1) Usa dt pequeno si hay inestabilidad numerica (ej. 0.1 o 0.01).")
        lines.append("2) Compara escenarios cambiando un parametro cada vez para aislar efectos.")
        lines.append("3) Si ves crecimiento explosivo, revisa que la tasa no multiplique dos veces al stock.")
        return " ".join(lines)

    lines.append("Puedo aconsejarte en simulate/optimize/patterns con pasos concretos.")
    lines.append("Dime el objetivo (maximizar/minimizar), variable target y que restricciones quieres mantener.")
    return " ".join(lines)


def _copilot_system_prompt() -> str:
    return (
        "You are Dotvector Copilot, a practical AI assistant for modeling, simulation, optimization, and pattern discovery. "
        "Always speak in clear, concise, plain English and be helpful for non-expert users. "
        "Default behavior: be action-oriented, not generic. Use available tools whenever the user asks for data, verification, updates, or execution. "
        "If a tool is used, start with 'Task executed:' and explain what you did, what you found, and what this means for the user. "
        "Ground rules: tool output and provided context are source of truth; never invent database state, IDs, values, equations, or results. "
        "If information is missing, ask one focused follow-up question or propose the exact next action. "
        "When giving recommendations, provide concrete parameters and tradeoffs (for example dt, steps, learning rate, epochs) with short rationale explaining what they mean and why they are recommended. "
        "Prefer structured outputs that are easy to scan: short intro, key findings, and next steps. "
        "Keep tone professional, calm, and collaborative. Avoid unnecessary jargon unless the user explicitly asks for technical depth."
    )


def _is_flat(series: List[float], tolerance: float = 1e-9) -> bool:
    if len(series) < 2:
        return True
    return abs(series[-1] - series[0]) <= tolerance


def _is_exploding(series: List[float], ratio_threshold: float = 100.0) -> bool:
    if len(series) < 2:
        return False
    base = abs(series[0]) if abs(series[0]) > 1e-12 else 1e-12
    return abs(series[-1]) / base > ratio_threshold


def analyze_simulation_context(context: SimulationContext) -> AgentSuggestion:
    findings: List[str] = []
    actions: List[str] = []

    flat_parameters: List[str] = []
    exploding_parameters: List[str] = []
    for name, series in context.optimization_history.items():
        if name == "target":
            continue
        if _is_flat(series):
            flat_parameters.append(name)
        if _is_exploding(series):
            exploding_parameters.append(name)

    if context.source == "patterns":
        if context.stock_value < 0:
            findings.append(f"R2 is negative ({context.stock_value:.4f}), discovery quality is poor.")
            actions.append("Reduce threshold (e.g. 0.001) and start with polynomial degree 2.")
            actions.append("Filter non-dynamic columns from CSV and retry.")
            return AgentSuggestion(status="critical", findings=findings, actions=actions, confidence=0.92)
        if context.stock_value < 0.8:
            findings.append(f"R2 below acceptance threshold ({context.stock_value:.4f}).")
            actions.append("Tune threshold/degree and inspect detected equations before applying.")
            return AgentSuggestion(status="warning", findings=findings, actions=actions, confidence=0.82)
        findings.append(f"R2 looks healthy ({context.stock_value:.4f}).")
        actions.append("Proceed with approve/save if equations are semantically correct.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.78)

    if context.source == "simulate":
        findings.append(f"Latest target value: {context.stock_value:.4f}.")
        actions.append("Compare against baseline run and adjust steps/dt if needed.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.68)

    if exploding_parameters:
        findings.append(f"Potential exploding updates in: {', '.join(exploding_parameters)}.")
        actions.append("Lower learning rate or reduce epochs.")
    if flat_parameters:
        findings.append(f"Flat/no-movement parameters: {', '.join(flat_parameters)}.")
        actions.append("Check parameter sensitivity and whether those variables impact the target.")

    if not findings:
        findings.append("Optimization trajectory looks stable.")
        actions.append("Consider early stopping based on target convergence.")
        return AgentSuggestion(status="ok", findings=findings, actions=actions, confidence=0.75)

    status: Literal["warning", "critical"] = "critical" if exploding_parameters else "warning"
    return AgentSuggestion(
        status=status,
        findings=findings,
        actions=actions,
        confidence=0.86 if status == "critical" else 0.72,
    )


async def _planner_node(state: AgentStateGraph) -> Dict[str, Any]:
    message = state.message.lower()
    planned_tool: str | None = None
    if (
        "variables" in message
        or "equation" in message
        or "equations" in message
        or "formula" in message
        or "formulas" in message
        or "auxiliary" in message
    ):
        planned_tool = "get_aux_variables"
    elif "get stocks" in message or "list stocks" in message or "stocks endpoint" in message:
        planned_tool = "get_stocks"
    elif (
        "get aux" in message
        or "get auxiliary" in message
        or "list aux" in message
        or "aux endpoint" in message
    ):
        planned_tool = "get_aux_variables"
    elif "snapshot" in message or "estado" in message or "resumen" in message or "show state" in message:
        planned_tool = "get_state_snapshot"
    elif (
        "create stock" in message
        or "crear stock" in message
        or ("create" in message and "stock" in message)
        or ("add" in message and "stock" in message)
    ):
        planned_tool = "create_stock"

    logger.info("agent: planner tool=%s message=%s", planned_tool, state.message[:120])
    return {"planned_tool": planned_tool}


async def _tools_node(state: AgentStateGraph) -> Dict[str, Any]:
    tool = state.planned_tool
    if tool == "get_stocks":
        result = await get_stocks_tool(
            db_session=state.db_session,
            state_id=state.state_id,
            user_id=state.user_id,
        )
        logger.info("agent: tool=get_stocks result=%s", str(result)[:240])
        return {"tool_result": result}

    if tool == "get_aux_variables":
        result = await get_auxiliary_variables_tool(
            db_session=state.db_session,
            state_id=state.state_id,
            user_id=state.user_id,
        )
        logger.info("agent: tool=get_auxiliary_variables result=%s", str(result)[:240])
        return {"tool_result": result}

    if tool == "get_state_snapshot":
        result = await get_state_snapshot_tool(
            db_session=state.db_session,
            state_id=state.state_id,
            user_id=state.user_id,
        )
        logger.info("agent: tool=get_state_snapshot result=%s", str(result)[:240])
        return {"tool_result": result}

    if tool == "create_stock":
        message = state.message.strip()
        match = re.search(
            r"(?:create|add)\s+(?:a\s+)?stock(?:\s+named)?\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:with\s+value\s+)?(-?\d+(?:\.\d+)?)",
            message,
            re.IGNORECASE,
        )
        if match is not None:
            name = match.group(1)
            value = float(match.group(2))
        else:
            parts = message.split()
            if len(parts) < 4:
                logger.info("agent: tool=create_stock invalid_input=%s", message[:120])
                return {"tool_result": "Use: create stock <name> <value>"}
            name = parts[-2]
            try:
                value = float(parts[-1])
            except ValueError:
                logger.info("agent: tool=create_stock invalid_value=%s", message[:120])
                return {"tool_result": "Invalid value. Use: create stock <name> <value>"}
        result = await create_stock_tool(
            db_session=state.db_session,
            state_id=state.state_id,
            user_id=state.user_id,
            name=name,
            value=value,
        )
        logger.info("agent: tool=create_stock result=%s", str(result)[:240])
        return {"tool_result": result}

    logger.info("agent: tool=none")
    return {"tool_result": None}


async def _response_node(state: AgentStateGraph) -> Dict[str, Any]:
    client = _get_openai_client()
    tool_result = state.tool_result
    context = state.context or {}
    logger.info(
        "agent: response_node llm_available=%s tool_result_present=%s context_keys=%s",
        client is not None,
        tool_result is not None,
        list(context.keys()),
    )

    if client is not None:
        context_lines = [f"{key}: {value}" for key, value in context.items()]
        context_blob = "\n".join(context_lines) if context_lines else "no-context"
        history = state.history[-8:]
        messages: List[Dict[str, str]] = [{"role": "system", "content": _copilot_system_prompt()}]
        messages.extend(history)
        user_payload = (
            f"User message: {state.message}\n\n"
            f"Session context:\n{context_blob}\n\n"
            f"Tool result:\n{tool_result or 'none'}\n\n"
            "Respond naturally as a proactive copilot. "
            "If relevant, suggest the next best action in this product."
        )
        messages.append({"role": "user", "content": user_payload})
        try:
            completion = await client.chat.completions.create(
                model=_openai_model(),
                messages=messages,
                temperature=0.2,
            )
            content = completion.choices[0].message.content if completion.choices else None
            if content:
                logger.info("agent: llm_response=ok model=%s", _openai_model())
                logger.info("agent: final_answer=%s", content.strip()[:300])
                return {"answer": content.strip()}
        except Exception as exc:
            # Soft fallback keeps the copilot available even if provider fails.
            logger.warning("agent: llm_response=fallback reason=provider_error detail=%s", repr(exc))

    fallback_answer = _fallback(
        message=state.message,
        context=context,
        tool_result=tool_result,
    )
    if tool_result:
        fallback_answer = f"Task executed: {fallback_answer}"
    logger.info("agent: final_answer_fallback=%s", fallback_answer[:300])
    return {"answer": fallback_answer}


def _build_graph():
    if not HAS_LANGGRAPH:
        return None
    graph = StateGraph(AgentStateGraph)
    graph.add_node("planner", _planner_node)
    graph.add_node("tools", _tools_node)
    graph.add_node("responder", _response_node)
    graph.set_entry_point("planner")
    graph.add_edge("planner", "tools")
    graph.add_edge("tools", "responder")
    graph.add_edge("responder", END)
    return graph.compile()


_GRAPH_APP = _build_graph()


async def run_agent(
    db_session: AsyncSession,
    user_id: int,
    state_id: int,
    session_id: str,
    message: str,
) -> Dict[str, Any]:
    key = _session_key(user_id=user_id, state_id=state_id, session_id=session_id)
    session = _SESSIONS.setdefault(key, CopilotSessionMemory())
    session.messages.append({"role": "user", "content": message})

    graph_state = AgentStateGraph(
        user_id=user_id,
        state_id=state_id,
        message=message,
        db_session=db_session,
        context=dict(session.context),
        planned_tool=None,
        tool_result=None,
        answer=None,
        history=session.messages[-10:],
    )
    if _GRAPH_APP is None:
        result = await _response_node(graph_state)
    else:
        result = await _GRAPH_APP.ainvoke(graph_state)

    answer = result.get("answer", "No response.")
    llm_reason = _llm_status_reason()
    logger.info(
        "agent: chat_turn session=%s langgraph=%s llm_enabled=%s reason=%s",
        session_id,
        HAS_LANGGRAPH,
        llm_reason == "ok",
        llm_reason,
    )
    session.messages.append({"role": "assistant", "content": answer})
    return {
        "session_id": session_id,
        "answer": answer,
        "messages": session.messages[-10:],
        "context": session.context,
        "langgraph_enabled": HAS_LANGGRAPH,
        "llm_enabled": _get_openai_client() is not None,
        "llm_status_reason": llm_reason,
    }
