from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from fastapi import HTTPException
import logging

from services.data.data import assert_entity_name_unique
from models.auxiliary_variable import AuxiliaryVariable
from models.state import State
from models.stock import Stock
from models.flow import Flow, FlowOperand, FlowTarget
from models.crud.operations_parsing.operations import parse_operation
from schemas.flow import (
    FlowCreate,
    FlowUpdate,
    FlowOperandCreate,
    OperandUpdate,
)

logger = logging.getLogger(__name__)


async def create_flow(db_session: AsyncSession, flow_schema: FlowCreate, user_id: int, skip_operation_validation: bool = False):
    logger.info(f"[CREATE_FLOW_CRUD] Starting with schema: state_id={flow_schema.state_id}, stock_ids={flow_schema.stock_ids}, name={flow_schema.name}, operation={flow_schema.operation}")

    if not skip_operation_validation:
        try:
            logger.info(f"[CREATE_FLOW_CRUD] Parsing operation: '{flow_schema.operation}'")
            parse_operation(flow_schema.operation)
            logger.info(f"[CREATE_FLOW_CRUD] Operation parsing succeeded")
        except ValueError as exc:
            logger.error(f"[CREATE_FLOW_CRUD] Operation parsing failed for '{flow_schema.operation}': {exc}")
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    state_result = await db_session.execute(
        select(State).where(State.id == flow_schema.state_id, State.user_id == user_id)
    )
    db_state = state_result.scalar_one_or_none()
    if not db_state:
        logger.error(f"[CREATE_FLOW_CRUD] State not found: state_id={flow_schema.state_id}, user_id={user_id}")
        raise HTTPException(status_code=404, detail="State not found")

    await assert_entity_name_unique(db_session, flow_schema.name, state_id=flow_schema.state_id, entity_label="flow")

    # Validate all stocks in a single query
    logger.info(f"[CREATE_FLOW_CRUD] Validating {len(flow_schema.stock_ids)} stocks")
    stocks = await db_session.execute(
        select(Stock).where(Stock.id.in_(flow_schema.stock_ids))
    )
    stocks_db = {s.id: s for s in stocks.scalars().all()}
    for stock_id in flow_schema.stock_ids:
        if stock_id not in stocks_db:
            logger.error(f"[CREATE_FLOW_CRUD] Stock not found: stock_id={stock_id}")
            raise HTTPException(status_code=404, detail=f"Stock {stock_id} not found")
        if stocks_db[stock_id].state_id != flow_schema.state_id:
            logger.error(f"[CREATE_FLOW_CRUD] Stock belongs to different state: stock_id={stock_id}")
            raise HTTPException(
                status_code=400,
                detail=f"Flow stock {stock_id} must belong to the same state as the flow",
            )

    # Create flow without stock_ids (handled separately)
    flow_data = flow_schema.model_dump(exclude={"stock_ids"})
    db_object = Flow(**flow_data)
    db_session.add(db_object)
    await db_session.flush()

    # Create FlowTarget entries for each stock
    for stock_id in flow_schema.stock_ids:
        target = FlowTarget(flow_id=db_object.id, stock_id=stock_id)
        db_session.add(target)

    await db_session.flush()

    # Refetch with targets relationship loaded
    result = await db_session.execute(
        select(Flow)
        .where(Flow.id == db_object.id)
        .options(selectinload(Flow.targets))
    )
    fetched = result.scalar_one_or_none()
    logger.info(f"[CREATE_FLOW_CRUD] Successfully created flow: id={fetched.id}, stock_ids={fetched.stock_ids}")
    return fetched


async def get_flow(db_session: AsyncSession, flow_id: int, user_id: int):
    result = await db_session.execute(
        select(Flow)
        .join(State, Flow.state_id == State.id)
        .where(Flow.id == flow_id, State.user_id == user_id)
        .options(selectinload(Flow.targets))
    )
    return result.scalar_one_or_none()


async def get_flows_by_state(db_session: AsyncSession, state_id: int, user_id: int):
    result = await db_session.execute(
        select(Flow)
        .join(State, Flow.state_id == State.id)
        .where(Flow.state_id == state_id, State.user_id == user_id)
        .options(selectinload(Flow.targets))
    )
    return result.scalars().all()


async def update_flow(db_session: AsyncSession, flow_id: int, flow_schema: FlowUpdate, user_id: int):
    flow_db = await get_flow(db_session, flow_id, user_id=user_id)
    if flow_db:
        flow_object = flow_schema.model_dump(exclude_unset=True)
        if "name" in flow_object and flow_object["name"] != flow_db.name:
            await assert_entity_name_unique(db_session, flow_object["name"], state_id=flow_db.state_id, exclude_id=flow_id, entity_label="flow")
        if "operation" in flow_object:
            try:
                parse_operation(flow_object["operation"])
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc

        # Handle stock_ids update
        if "stock_ids" in flow_object:
            stock_ids = flow_object.pop("stock_ids")
            # Validate all stocks in a single query
            stocks = await db_session.execute(
                select(Stock).where(Stock.id.in_(stock_ids))
            )
            stocks_db = {s.id: s for s in stocks.scalars().all()}
            for stock_id in stock_ids:
                if stock_id not in stocks_db:
                    raise HTTPException(status_code=404, detail=f"Stock {stock_id} not found")
                if stocks_db[stock_id].state_id != flow_db.state_id:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Flow stock {stock_id} must belong to the same state as the flow",
                    )
            # Delete existing targets
            targets_result = await db_session.execute(
                select(FlowTarget).where(FlowTarget.flow_id == flow_id)
            )
            for target in targets_result.scalars().all():
                await db_session.delete(target)
            # Create new targets
            for stock_id in stock_ids:
                target = FlowTarget(flow_id=flow_id, stock_id=stock_id)
                db_session.add(target)

        for key, value in flow_object.items():
            setattr(flow_db, key, value)
        await db_session.flush()

    # Refetch with targets relationship loaded
    result = await db_session.execute(
        select(Flow)
        .where(Flow.id == flow_id)
        .options(selectinload(Flow.targets))
    )
    return result.scalar_one_or_none()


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
