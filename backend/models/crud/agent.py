from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models.auxiliary_variable import AuxiliaryVariable as auxiliary_variable_model
from backend.models.flow import Flow as flow_model
from backend.models.state import State as state_model
from backend.models.stock import Stock as stock_model


async def get_state_snapshot_tool(db_session: AsyncSession, state_id: int, user_id: int) -> str:
    state_result = await db_session.execute(
        select(state_model).where(state_model.id == state_id, state_model.user_id == user_id)
    )
    db_state = state_result.scalar_one_or_none()
    if db_state is None:
        return "State not found."

    stocks_result = await db_session.execute(select(stock_model).where(stock_model.state_id == state_id))
    aux_result = await db_session.execute(
        select(auxiliary_variable_model).where(auxiliary_variable_model.state_id == state_id)
    )
    flows_result = await db_session.execute(select(flow_model).where(flow_model.state_id == state_id))
    return (
        f"State '{db_state.name}'. "
        f"Stocks={len(stocks_result.scalars().all())}, "
        f"Aux={len(aux_result.scalars().all())}, "
        f"Flows={len(flows_result.scalars().all())}."
    )


async def get_stocks_tool(db_session: AsyncSession, state_id: int, user_id: int) -> str:
    result = await db_session.execute(
        select(stock_model)
        .join(state_model, stock_model.state_id == state_model.id)
        .where(stock_model.state_id == state_id, state_model.user_id == user_id)
    )
    stocks = result.scalars().all()
    if not stocks:
        return "get_stocks: []"
    payload = [
        {"id": stock.id, "name": stock.name, "initial_value": stock.initial_value}
        for stock in stocks
    ]
    return f"get_stocks: {payload}"


async def get_auxiliary_variables_tool(db_session: AsyncSession, state_id: int, user_id: int) -> str:
    result = await db_session.execute(
        select(auxiliary_variable_model)
        .join(state_model, auxiliary_variable_model.state_id == state_model.id)
        .where(auxiliary_variable_model.state_id == state_id, state_model.user_id == user_id)
    )
    aux_vars = result.scalars().all()
    if not aux_vars:
        return "get_aux_variables: []"
    payload = [
        {"id": aux.id, "name": aux.name, "value": aux.value, "operation": aux.operation}
        for aux in aux_vars
    ]
    return f"get_aux_variables: {payload}"


async def create_stock_tool(
    db_session: AsyncSession,
    state_id: int,
    user_id: int,
    name: str,
    value: float,
) -> str:
    state_result = await db_session.execute(
        select(state_model).where(state_model.id == state_id, state_model.user_id == user_id)
    )
    db_state = state_result.scalar_one_or_none()
    if db_state is None:
        return "Cannot create stock: state not found."

    new_stock = stock_model(state_id=state_id, name=name, initial_value=value)
    db_session.add(new_stock)
    await db_session.commit()
    await db_session.refresh(new_stock)
    return f"Created stock '{new_stock.name}' (id={new_stock.id}, value={new_stock.initial_value})."
