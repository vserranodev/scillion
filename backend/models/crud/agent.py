from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from models.agent import AgentMemory, Chat
from models.crud.auxiliary_variable import (
    create_auxiliary_variable,
    create_auxiliary_variable_operand,
    get_auxiliary_variable,
    get_auxiliary_variables_by_state,
    get_operands_by_auxiliary_variable,
    update_auxiliary_variable,
    update_auxiliary_variable_operand,
)
from models.crud.flow import (
    create_flow,
    create_flow_operand,
    get_flow,
    get_flows_by_state,
    get_operands_by_flow,
    update_flow,
    update_flow_operand,
)
from models.crud.state import get_state, get_states, update_state
from models.crud.simulation import get_simulations_by_state
from models.simulation import Simulation
from models.state import State
from models.crud.stock import create_stock, get_all_stocks_from_state, get_stock, update_stock
from schemas.auxiliary_variable import (
    AuxiliaryVariableCreate,
    AuxiliaryVariableOperandCreate,
    AuxiliaryVariableUpdate,
)
from schemas.flow import FlowCreate, FlowOperandCreate, OperandUpdate, FlowUpdate
from schemas.state import StateUpdate
from schemas.stock import StockCreate, StockUpdate

stock_keys = ("id", "name", "initial_value")
aux_variables_keys = ("id", "name", "value", "operation")
flow_keys = ("id", "name", "stock_id", "operation")
aux_variables_operand_keys = ("id", "auxiliary_variable_id", "position", "operand_stock_id", "operand_auxiliary_variable_id")
flow_operand_keys = ("id", "flow_id", "position", "operand_stock_id", "operand_auxiliary_variable_id")


def _state_not_found_error() -> HTTPException:
    return HTTPException(status_code=404, detail="State not found")


async def _commit_execution(db_session: AsyncSession, obj, keys: tuple) -> dict | None:
    if obj is None:
        return None

    await db_session.flush()
    return {k: getattr(obj, k) for k in keys}


async def get_state_snapshot_tool(db_session: AsyncSession, state_id: int, user_id: int) -> dict:
    db_state = await get_state(db_session, state_id=state_id, user_id=user_id)
    if db_state is None:
        raise _state_not_found_error()
    stocks = await get_all_stocks_from_state(db_session, state_id=state_id, user_id=user_id)
    aux_vars = await get_auxiliary_variables_by_state(db_session, state_id=state_id, user_id=user_id)
    flows = await get_flows_by_state(db_session, state_id=state_id, user_id=user_id)
    return {
        "state": {"id": db_state.id, "name": db_state.name, "description": db_state.description, "dimensionality": db_state.dimensionality, "labels": db_state.labels},
        "counts": {"stocks": len(stocks), "aux_variables": len(aux_vars), "flows": len(flows)},
        "stocks": [{"id": s.id, "name": s.name, "initial_value": s.initial_value, "initial_values": s.initial_values} for s in stocks],
        "auxiliary_variables": [{"id": v.id, "name": v.name, "value": v.value, "values": v.values, "operation": v.operation} for v in aux_vars],
        "flows": [{"id": f.id, "name": f.name, "operation": f.operation} for f in flows],
    }


def _flat(v: object) -> float:
    """Unwrap a potentially nested list/array down to a scalar float."""
    while isinstance(v, (list, tuple)):
        v = v[0]
    return float(v)  # type: ignore[arg-type]


async def get_last_simulation_tool(db_session: AsyncSession, state_id: int, user_id: int) -> dict | None:
    # Include running operation simulations — they accumulate step results while status stays "running".
    # Exclude steps=0 rows: those are lightweight notification checkpoints written by the operation
    # scheduler, not real simulation records (they have a "notification" key in results, no history).
    query_result = await db_session.execute(
        select(Simulation)
        .join(State, State.id == Simulation.state_id)
        .where(
            Simulation.state_id == state_id,
            State.user_id == user_id,
            Simulation.status.in_(["completed", "running"]),
            Simulation.steps > 0,
        )
        .order_by(Simulation.created_at.desc())
        .limit(1)
    )
    sim = query_result.scalar_one_or_none()
    if not sim or not sim.results:
        return None
    history: dict = sim.results.get("history", {})
    steps_done = sim.results.get("current_step") or sim.steps

    sim_labels = sim.results.get("labels")
    is_multi_index = isinstance(sim_labels, list) and bool(sim_labels) and isinstance(sim_labels[0], list)

    if is_multi_index:
        axis0_labels: list[str] = sim_labels[0]
        axis1_labels: list[str] = sim_labels[1]
        axis1_length = len(axis1_labels)
        axis0_length = len(axis0_labels)
        expected_length = axis0_length * axis1_length

        def _reshape_to_labeled_matrix(flat_values: list) -> dict[str, dict[str, float]]:
            return {
                axis0_labels[i]: {
                    axis1_labels[j]: round(float(flat_values[i * axis1_length + j]), 4)
                    for j in range(axis1_length)
                }
                for i in range(axis0_length)
            }

        def _scenario_means(flat_values: list) -> dict[str, float]:
            return {
                axis0_labels[i]: round(float(sum(flat_values[i * axis1_length:(i + 1) * axis1_length]) / axis1_length), 4)
                for i in range(axis0_length)
            }

        multi_index_variables: dict = {}
        for name, vals in history.items():
            if not vals or not isinstance(vals[-1], (list, tuple)):
                continue
            final_flat = vals[-1]
            if len(final_flat) != expected_length:
                continue
            initial_flat = vals[0] if isinstance(vals[0], (list, tuple)) and len(vals[0]) == expected_length else final_flat
            multi_index_variables[name] = {
                "final": _reshape_to_labeled_matrix(final_flat),
                "initial": _reshape_to_labeled_matrix(initial_flat),
                "by_scenario_final": _scenario_means(final_flat),
            }

        variables_section = {
            name: (
                {"by_scenario_final": multi_index_variables[name]["by_scenario_final"]}
                if name in multi_index_variables
                else {
                    "initial": _flat(vals[0]),
                    "final":   _flat(vals[-1]),
                    "min":     min(_flat(v) for v in vals),
                    "max":     max(_flat(v) for v in vals),
                }
            )
            for name, vals in history.items()
            if isinstance(vals, list) and vals
        }
    else:
        multi_index_variables = {}
        variables_section = {
            name: {
                "initial": _flat(vals[0]),
                "final":   _flat(vals[-1]),
                "min":     min(_flat(v) for v in vals),
                "max":     max(_flat(v) for v in vals),
            }
            for name, vals in history.items()
            if isinstance(vals, list) and vals
        }

    ret: dict = {
        "simulation_id": sim.id,
        "status": sim.status,
        "steps_done": steps_done,
        "total_steps": sim.steps,
        "dt": sim.dt,
        "ran_at": sim.created_at.isoformat() if sim.created_at else None,
        "variables": variables_section,
        "history": history,
        # Operation sims store latest stock values under "stocks"; one-shot under "final_stocks".
        "final_stocks": sim.results.get("stocks") or sim.results.get("final_stocks") or {},
    }
    if is_multi_index:
        ret["multi_index"] = {
            "shape": [axis0_length, axis1_length],
            "axis0_labels": axis0_labels,
            "axis1_labels": axis1_labels,
            "variables": multi_index_variables,
        }
    if sim.results.get("parameters"):
        ret["parameters"] = sim.results["parameters"]
    if sim.results.get("timestamps"):
        ret["timestamps"] = sim.results["timestamps"]
    if sim.results.get("overrides"):
        ret["overrides_applied"] = sim.results["overrides"]
    return ret


async def list_simulations_tool(db_session: AsyncSession, state_id: int, user_id: int) -> list[dict]:
    sims = await get_simulations_by_state(db_session, state_id=state_id, user_id=user_id)
    return [
        {"id": s.id, "name": s.name, "steps": s.steps, "dt": s.dt, "status": s.status,
         "created_at": s.created_at.isoformat() if s.created_at else None}
        for s in sims
        if s.steps > 0  # exclude notification checkpoint rows
    ]


async def get_stocks_tool(db_session: AsyncSession, state_id: int, user_id: int) -> list[dict]:
    stocks = await get_all_stocks_from_state(db_session, state_id=state_id, user_id=user_id)
    return [{"id": s.id, "name": s.name, "initial_value": s.initial_value, "initial_values": s.initial_values, "description": s.description} for s in stocks]


async def get_auxiliary_variables_tool(db_session: AsyncSession, state_id: int, user_id: int) -> list[dict]:
    aux_vars = await get_auxiliary_variables_by_state(db_session, state_id=state_id, user_id=user_id)
    return [{"id": a.id, "name": a.name, "value": a.value, "values": a.values, "operation": a.operation, "description": a.description} for a in aux_vars]


async def get_flows_tool(db_session: AsyncSession, state_id: int, user_id: int) -> list[dict]:
    flows = await get_flows_by_state(db_session, state_id=state_id, user_id=user_id)
    return [{"id": f.id, "name": f.name, "stock_id": f.stock_id, "operation": f.operation, "description": f.description} for f in flows]


async def create_stock_tool(db_session: AsyncSession, state_id: int, user_id: int, name: str, initial_value: float, deviation: float = 0.35, description: str | None = None) -> dict | None:
    obj = await create_stock(db_session=db_session, stock_schema=StockCreate(state_id=state_id, name=name, initial_value=initial_value, deviation=deviation, description=description), user_id=user_id)
    return await _commit_execution(db_session, obj, stock_keys)


async def update_stock_tool(
    db_session: AsyncSession, stock_id: int, user_id: int,
    name: str | None = None, initial_value: float | None = None, deviation: float | None = None,
    description: str | None = None, initial_values: list[float] | None = None,
) -> dict | None:
    update_fields = {k: v for k, v in {"name": name, "initial_value": initial_value, "deviation": deviation, "description": description, "initial_values": initial_values}.items() if v is not None}
    obj = await update_stock(db_session=db_session, stock_id=stock_id, stock_schema=StockUpdate(**update_fields), user_id=user_id)
    return await _commit_execution(db_session, obj, stock_keys)


async def create_auxiliary_variable_tool(
    db_session: AsyncSession, state_id: int, user_id: int,
    name: str, value: float, deviation: float = 0.35, operation: str | None = None, description: str | None = None,
) -> dict | None:
    obj = await create_auxiliary_variable(db_session=db_session, variable_schema=AuxiliaryVariableCreate(state_id=state_id, name=name, value=value, deviation=deviation, operation=operation, description=description), user_id=user_id)
    return await _commit_execution(db_session, obj, aux_variables_keys)


async def update_auxiliary_variable_tool(
    db_session: AsyncSession, variable_id: int, user_id: int,
    name: str | None = None, value: float | None = None, deviation: float | None = None,
    operation: str | None = None, description: str | None = None, values: list[float] | None = None,
) -> dict | None:
    update_fields = {k: v for k, v in {"name": name, "value": value, "deviation": deviation, "operation": operation, "description": description, "values": values}.items() if v is not None}
    obj = await update_auxiliary_variable(db_session=db_session, variable_id=variable_id, variable_schema=AuxiliaryVariableUpdate(**update_fields), user_id=user_id)
    return await _commit_execution(db_session, obj, aux_variables_keys)


async def create_flow_tool(
    db_session: AsyncSession, state_id: int, user_id: int,
    stock_id: int, name: str, operation: str, description: str | None = None,
) -> dict | None:
    obj = await create_flow(db_session=db_session, flow_schema=FlowCreate(state_id=state_id, stock_ids=[stock_id], name=name, operation=operation, description=description), user_id=user_id)
    return await _commit_execution(db_session, obj, flow_keys)


async def update_flow_tool(
    db_session: AsyncSession, flow_id: int, user_id: int,
    stock_id: int | None = None, name: str | None = None, operation: str | None = None, description: str | None = None,
) -> dict | None:
    update_fields = {k: v for k, v in {"stock_ids": [stock_id] if stock_id is not None else None, "name": name, "operation": operation, "description": description}.items() if v is not None}
    obj = await update_flow(db_session=db_session, flow_id=flow_id, flow_schema=FlowUpdate(**update_fields), user_id=user_id)
    return await _commit_execution(db_session, obj, flow_keys)


async def create_auxiliary_variable_operand_tool(
    db_session: AsyncSession, auxiliary_variable_id: int, user_id: int,
    position: int, operand_stock_id: int | None = None, operand_auxiliary_variable_id: int | None = None,
) -> dict | None:
    obj = await create_auxiliary_variable_operand(db_session=db_session, operand_schema=AuxiliaryVariableOperandCreate(auxiliary_variable_id=auxiliary_variable_id, position=position, operand_stock_id=operand_stock_id, operand_auxiliary_variable_id=operand_auxiliary_variable_id), user_id=user_id)
    return await _commit_execution(db_session, obj, aux_variables_operand_keys)


async def update_auxiliary_variable_operand_tool(
    db_session: AsyncSession, operand_id: int, user_id: int,
    position: int | None = None, operand_stock_id: int | None = None, operand_auxiliary_variable_id: int | None = None,
) -> dict | None:
    update_fields = {k: v for k, v in {"position": position, "operand_stock_id": operand_stock_id, "operand_auxiliary_variable_id": operand_auxiliary_variable_id}.items() if v is not None}
    obj = await update_auxiliary_variable_operand(db_session=db_session, operand_id=operand_id, operand_schema=OperandUpdate(**update_fields), user_id=user_id)
    return await _commit_execution(db_session, obj, aux_variables_operand_keys)


async def create_flow_operand_tool(
    db_session: AsyncSession, flow_id: int, user_id: int,
    position: int, operand_stock_id: int | None = None, operand_auxiliary_variable_id: int | None = None,
) -> dict | None:
    obj = await create_flow_operand(db_session=db_session, operand_schema=FlowOperandCreate(flow_id=flow_id, position=position, operand_stock_id=operand_stock_id, operand_auxiliary_variable_id=operand_auxiliary_variable_id), user_id=user_id)
    return await _commit_execution(db_session, obj, flow_operand_keys)


async def update_flow_operand_tool(
    db_session: AsyncSession, operand_id: int, user_id: int,
    position: int | None = None, operand_stock_id: int | None = None, operand_auxiliary_variable_id: int | None = None,
) -> dict | None:
    update_fields = {k: v for k, v in {"position": position, "operand_stock_id": operand_stock_id, "operand_auxiliary_variable_id": operand_auxiliary_variable_id}.items() if v is not None}
    obj = await update_flow_operand(db_session=db_session, operand_id=operand_id, operand_schema=OperandUpdate(**update_fields), user_id=user_id)
    return await _commit_execution(db_session, obj, flow_operand_keys)


async def get_states_tool(db_session: AsyncSession, user_id: int) -> list[dict]:
    states = await get_states(db_session, user_id=user_id)
    return [{"id": s.id, "name": s.name, "description": s.description, "dimensionality": s.dimensionality, "labels": s.labels} for s in states]


async def update_state_tool(
    db_session: AsyncSession, state_id: int, user_id: int,
    name: str | None = None, description: str | None = None,
    dimensionality: int | list[int] | None = None, labels: list[str] | None = None,
    dimension_deviations: list[float] | None = None,
) -> dict | None:
    update_fields = {k: v for k, v in {"name": name, "description": description, "dimensionality": dimensionality, "labels": labels, "dimension_deviations": dimension_deviations}.items() if v is not None}
    obj = await update_state(db_session=db_session, state_id=state_id, state_schema=StateUpdate(**update_fields), user_id=user_id)
    return await _commit_execution(db_session, obj, ("id", "name", "description", "dimensionality", "labels"))


async def get_stock_tool(db_session: AsyncSession, state_id: int, user_id: int, stock_id: int) -> dict | None:
    obj = await get_stock(db_session, stock_id=stock_id, user_id=user_id)
    if obj is None or obj.state_id != state_id:
        return None
    return {"id": obj.id, "name": obj.name, "initial_value": obj.initial_value, "description": obj.description}


async def get_flow_tool(db_session: AsyncSession, state_id: int, user_id: int, flow_id: int) -> dict | None:
    obj = await get_flow(db_session, flow_id=flow_id, user_id=user_id)
    if obj is None or obj.state_id != state_id:
        return None
    return {"id": obj.id, "name": obj.name, "stock_id": obj.stock_id, "operation": obj.operation, "description": obj.description}


async def get_auxiliary_variable_tool(db_session: AsyncSession, state_id: int, user_id: int, variable_id: int) -> dict | None:
    obj = await get_auxiliary_variable(db_session, variable_id=variable_id, user_id=user_id)
    if obj is None or obj.state_id != state_id:
        return None
    return {"id": obj.id, "name": obj.name, "value": obj.value, "operation": obj.operation, "description": obj.description}


async def get_operands_by_flow_tool(db_session: AsyncSession, user_id: int, flow_id: int) -> list[dict]:
    operands = await get_operands_by_flow(db_session, flow_id=flow_id, user_id=user_id)
    return [{"id": o.id, "flow_id": o.flow_id, "position": o.position, "operand_stock_id": o.operand_stock_id, "operand_auxiliary_variable_id": o.operand_auxiliary_variable_id} for o in operands]


async def get_operands_by_auxiliary_variable_tool(db_session: AsyncSession, user_id: int, auxiliary_variable_id: int) -> list[dict]:
    operands = await get_operands_by_auxiliary_variable(db_session, auxiliary_variable_id=auxiliary_variable_id, user_id=user_id)
    return [{"id": o.id, "auxiliary_variable_id": o.auxiliary_variable_id, "position": o.position, "operand_stock_id": o.operand_stock_id, "operand_auxiliary_variable_id": o.operand_auxiliary_variable_id} for o in operands]

async def get_memory_by_chat_id(
    db_session: AsyncSession,
    chat_id: int,
    user_id: int,
):
    """Fetch memory by chat_id only — session_id-agnostic, survives page reloads."""
    query = (
        select(AgentMemory)
        .where(
            AgentMemory.chat_id == chat_id,
            AgentMemory.user_id == user_id,
        )
        .order_by(AgentMemory.id.desc())
        .limit(1)
    )
    result = await db_session.execute(query)
    return result.scalars().first()


async def _get_memory_tool(
    db_session: AsyncSession,
    session_id: str,
    user_id: int,
    chat_id: int | None = None,
    state_id: int | None = None,
):
    query = select(AgentMemory).where(
        AgentMemory.session_id == session_id,
        AgentMemory.user_id == user_id,
    )

    if chat_id is not None:
        query = query.where(AgentMemory.chat_id == chat_id)
    elif state_id is not None:
        query = query.where(AgentMemory.state_id == state_id)

    query = query.order_by(AgentMemory.id.desc()).limit(1)
    result = await db_session.execute(query)
    return result.scalars().first()


async def get_memory_tool(
    db_session: AsyncSession,
    user_id: int,
    session_id: str,
    chat_id: int | None = None,
    state_id: int | None = None,
) -> AgentMemory:
    """
    Fetches/initializes memory. If chat_id is provided, fetches by chat_id
    (session-agnostic so memory survives page reloads).
    Also overlays the user's settings into memory.global_context.
    """
    if chat_id is not None:
        memory = await get_memory_by_chat_id(db_session, chat_id=chat_id, user_id=user_id)
    else:
        memory = await _get_memory_tool(db_session, session_id, user_id, chat_id, state_id)

    if not memory:
        # Guard against a stale state_id referencing a deleted state
        if state_id is not None:
            state_check = await db_session.execute(select(State).where(State.id == state_id).limit(1))
            if state_check.scalars().first() is None:
                state_id = None
        memory = AgentMemory(
            session_id=session_id,
            user_id=user_id,
            chat_id=chat_id,
            state_id=state_id,
            messages=[],
            context={},
            global_context={},
            pending_actions=[],
            metadata_context={},
        )
        db_session.add(memory)
        await db_session.flush()

    # Overlay the user's saved settings so every chat inherits them
    from models.user import User as UserModel  # local import to avoid circular deps
    user_result = await db_session.execute(
        select(UserModel).where(UserModel.id == user_id).limit(1)
    )
    user = user_result.scalars().first()
    if user and user.settings:
        memory.global_context = dict(user.settings)

    return memory


async def get_chat(
    db_session: AsyncSession,
    chat_id: int,
    user_id: int,
):
    query = select(Chat).where(Chat.id == chat_id, Chat.user_id == user_id)
    result = await db_session.execute(query)
    return result.scalar_one_or_none()


async def create_chat(
    db_session: AsyncSession,
    user_id: int,
    name: str = "Untitled chat",
    description: str | None = None,
    status: str = "active",
):
    chat = Chat(
        user_id=user_id,
        name=name,
        description=description,
        status=status,
        messages=[],
        chat_metadata={},
    )
    db_session.add(chat)
    await db_session.flush()
    return chat


async def list_chats(
    db_session: AsyncSession,
    user_id: int,
):
    query = select(Chat).where(Chat.user_id == user_id).order_by(Chat.updated_at.desc())
    result = await db_session.execute(query)
    return result.scalars().all()