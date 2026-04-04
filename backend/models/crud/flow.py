from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException

from models.auxiliary_variable import AuxiliaryVariable
from models.state import State
from models.stock import Stock
from models.flow import Flow, FlowOperand
from models.crud.operations_parsing.operations import parse_operation
from schemas.flow import (
    FlowCreate,
    FlowUpdate,
    FlowOperandCreate,
    OperandUpdate,
)


async def create_flow(db_session: AsyncSession, flow_schema: FlowCreate, user_id: int, skip_operation_validation: bool = False):
    if not skip_operation_validation:
        try:
            parse_operation(flow_schema.operation)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    state_result = await db_session.execute(
        select(State).where(State.id == flow_schema.state_id, State.user_id == user_id)
    )
    db_state = state_result.scalar_one_or_none()
    if not db_state:
        raise HTTPException(status_code=404, detail="State not found")

    stock_db = await db_session.execute(select(Stock).where(Stock.id == flow_schema.stock_id))
    stock = stock_db.scalar_one_or_none()
    if not stock:
        raise HTTPException(status_code=404, detail="Stock not found")
    if stock.state_id != flow_schema.state_id:
        raise HTTPException(
            status_code=400,
            detail="Flow stock must belong to the same state as the flow",
        )

    db_object = Flow(**flow_schema.model_dump())
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object


async def get_flow(db_session: AsyncSession, flow_id: int, user_id: int):
    result = await db_session.execute(
        select(Flow)
        .join(State, Flow.state_id == State.id)
        .where(Flow.id == flow_id, State.user_id == user_id)
    )
    return result.scalar_one_or_none()


async def get_flows_by_state(db_session: AsyncSession, state_id: int, user_id: int):
    result = await db_session.execute(
        select(Flow)
        .join(State, Flow.state_id == State.id)
        .where(Flow.state_id == state_id, State.user_id == user_id)
    )
    return result.scalars().all()


async def update_flow(db_session: AsyncSession, flow_id: int, flow_schema: FlowUpdate, user_id: int):
    flow_db = await get_flow(db_session, flow_id, user_id=user_id)
    if flow_db:
        flow_object = flow_schema.model_dump(exclude_unset=True)
        if "operation" in flow_object:
            try:
                parse_operation(flow_object["operation"])
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        if "stock_id" in flow_object:
            stock_result = await db_session.execute(
                select(Stock).where(Stock.id == flow_object["stock_id"])
            )
            db_stock = stock_result.scalar_one_or_none()
            if not db_stock:
                raise HTTPException(status_code=404, detail="Stock not found")
            if db_stock.state_id != flow_db.state_id:
                raise HTTPException(
                    status_code=400,
                    detail="Flow stock must belong to the same state as the flow",
                )
        for key, value in flow_object.items():
            setattr(flow_db, key, value)
        await db_session.flush()
        await db_session.refresh(flow_db)
    return flow_db


async def delete_flow(db_session: AsyncSession, flow_id: int, user_id: int):
    db_object = await get_flow(db_session, flow_id, user_id=user_id)
    if db_object:
        await db_session.delete(db_object)
        return True
    return False


async def create_flow_operand(db_session: AsyncSession, operand_schema: FlowOperandCreate, user_id: int):
    flow_db_query = await db_session.execute(
        select(Flow)
        .join(State, Flow.state_id == State.id)
        .where(Flow.id == operand_schema.flow_id, State.user_id == user_id)
    )
    flow_db = flow_db_query.scalar_one_or_none()
    if not flow_db:
        raise HTTPException(status_code=404, detail="Flow not found")

    if operand_schema.operand_auxiliary_variable_id is not None:
        aux_variable_db_query = await db_session.execute(
            select(AuxiliaryVariable).where(
                AuxiliaryVariable.id == operand_schema.operand_auxiliary_variable_id
            )
        )
        aux_variable_db = aux_variable_db_query.scalar_one_or_none()
        if not aux_variable_db:
            raise HTTPException(status_code=404, detail="Auxiliary variable not found")
        if aux_variable_db.state_id != flow_db.state_id:
            raise HTTPException(
                status_code=400,
                detail="Flow operand auxiliary variable must belong to the same state as the flow",
            )

    if operand_schema.operand_stock_id is not None:
        stock_db_query = await db_session.execute(
            select(Stock).where(Stock.id == operand_schema.operand_stock_id)
        )
        stock_db = stock_db_query.scalar_one_or_none()
        if not stock_db:
            raise HTTPException(status_code=404, detail="Stock not found")
        if stock_db.state_id != flow_db.state_id:
            raise HTTPException(
                status_code=400,
                detail="Flow operand stock must belong to the same state as the flow",
            )

    db_object = FlowOperand(**operand_schema.model_dump())
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object


async def get_flow_operand(db_session: AsyncSession, operand_id: int, user_id: int):
    result = await db_session.execute(
        select(FlowOperand)
        .join(Flow, FlowOperand.flow_id == Flow.id)
        .join(State, Flow.state_id == State.id)
        .where(FlowOperand.id == operand_id, State.user_id == user_id)
    )
    return result.scalar_one_or_none()


async def get_operands_by_flow(db_session: AsyncSession, flow_id: int, user_id: int):
    result = await db_session.execute(
        select(FlowOperand)
        .join(Flow, FlowOperand.flow_id == Flow.id)
        .join(State, Flow.state_id == State.id)
        .where(FlowOperand.flow_id == flow_id, State.user_id == user_id)
        .order_by(FlowOperand.position)
    )
    return result.scalars().all()


async def update_flow_operand(
    db_session: AsyncSession,
    operand_id: int,
    operand_schema: OperandUpdate,
    user_id: int, 
):
    db_object = await get_flow_operand(db_session, operand_id, user_id=user_id)
    if db_object:
        flow_result = await db_session.execute(
            select(Flow)
            .join(State, Flow.state_id == State.id)
            .where(Flow.id == db_object.flow_id, State.user_id == user_id)
        )
        db_flow = flow_result.scalar_one_or_none()
        if not db_flow:
            raise HTTPException(status_code=404, detail="Flow not found")

        object_data = operand_schema.model_dump(exclude_unset=True)

        if "operand_auxiliary_variable_id" in object_data and object_data["operand_auxiliary_variable_id"] is not None:
            variable_result = await db_session.execute(
                select(AuxiliaryVariable).where(
                    AuxiliaryVariable.id == object_data["operand_auxiliary_variable_id"]
                )
            )
            db_variable = variable_result.scalar_one_or_none()
            if not db_variable:
                raise HTTPException(status_code=404, detail="Auxiliary variable not found")
            if db_variable.state_id != db_flow.state_id:
                raise HTTPException(
                    status_code=400,
                    detail="Flow operand auxiliary variable must belong to the same state as the flow",
                )

        if "operand_stock_id" in object_data and object_data["operand_stock_id"] is not None:
            stock_result = await db_session.execute(
                select(Stock).where(Stock.id == object_data["operand_stock_id"])
            )
            db_stock = stock_result.scalar_one_or_none()
            if not db_stock:
                raise HTTPException(status_code=404, detail="Stock not found")
            if db_stock.state_id != db_flow.state_id:
                raise HTTPException(
                    status_code=400,
                    detail="Flow operand stock must belong to the same state as the flow",
                )

        for key, value in object_data.items():
            setattr(db_object, key, value)
        await db_session.flush()
        await db_session.refresh(db_object)
    return db_object


async def delete_flow_operand(db_session: AsyncSession, operand_id: int, user_id: int):
    db_object = await get_flow_operand(db_session, operand_id, user_id=user_id)
    if db_object:
        await db_session.delete(db_object)
        return True
    return False
