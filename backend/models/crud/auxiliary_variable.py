from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException

from services.cryptography.crypto import encrypt_token
from services.data.data import assert_entity_name_unique
from models.auxiliary_variable import AuxiliaryVariable, AuxiliaryVariableOperand
from models.state import State
from models.stock import Stock
from models.flow import Flow
from schemas.auxiliary_variable import (
    AuxiliaryVariableCreate,
    AuxiliaryVariableOperandCreate,
    AuxiliaryVariableOperandUpdate,
    AuxiliaryVariableUpdate,
)

async def create_auxiliary_variable(
    db_session: AsyncSession,
    variable_schema: AuxiliaryVariableCreate,
    user_id: int,
):
    state_result = await db_session.execute(
        select(State).where(State.id == variable_schema.state_id, State.user_id == user_id)
    )
    db_state = state_result.scalar_one_or_none()
    if not db_state:
        raise HTTPException(status_code=404, detail="State not found")

    await assert_entity_name_unique(db_session, variable_schema.name, state_id=variable_schema.state_id, entity_label="parameter")

    db_object = AuxiliaryVariable(**variable_schema.model_dump())
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object

async def get_auxiliary_variable(db_session: AsyncSession, variable_id: int, user_id: int):
    result = await db_session.execute(
        select(AuxiliaryVariable)
        .join(State, AuxiliaryVariable.state_id == State.id)
        .where(AuxiliaryVariable.id == variable_id, State.user_id == user_id)
    )
    return result.scalar_one_or_none()

async def get_auxiliary_variables_by_state(db_session: AsyncSession, state_id: int, user_id: int):
    result = await db_session.execute(
        select(AuxiliaryVariable)
        .join(State, AuxiliaryVariable.state_id == State.id)
        .where(AuxiliaryVariable.state_id == state_id, State.user_id == user_id)
    )
    return result.scalars().all()

async def update_auxiliary_variable(
    db_session: AsyncSession,
    variable_id: int,
    variable_schema: AuxiliaryVariableUpdate,
    user_id: int,
):
    db_object = await get_auxiliary_variable(db_session, variable_id, user_id=user_id)
    if db_object:
        object_data = variable_schema.model_dump(exclude_unset=True)
        if "name" in object_data and object_data["name"] != db_object.name:
            await assert_entity_name_unique(db_session, object_data["name"], state_id=db_object.state_id, exclude_id=variable_id, entity_label="parameter")
        if "data_source" in object_data:
            raw_source = object_data["data_source"]
            entries = raw_source if isinstance(raw_source, list) else ([raw_source] if isinstance(raw_source, dict) else [])
            for entry in entries:
                if isinstance(entry, dict):
                    if entry.get("token"):
                        entry["token"] = encrypt_token(entry["token"])
                    if entry.get("api_key"):
                        entry["api_key"] = encrypt_token(entry["api_key"])
        for key, value in object_data.items():
            setattr(db_object, key, value)
        await db_session.flush()
        await db_session.refresh(db_object)
    return db_object

async def delete_auxiliary_variable(db_session: AsyncSession, variable_id: int, user_id: int):
    db_object = await get_auxiliary_variable(db_session, variable_id, user_id=user_id)
    if db_object:
        await db_session.delete(db_object)
        return True
    return False


async def create_auxiliary_variable_operand(
    db_session: AsyncSession,
    operand_schema: AuxiliaryVariableOperandCreate,
    user_id: int,
):
    output_variable_db_query = await db_session.execute(
        select(AuxiliaryVariable)
        .join(State, AuxiliaryVariable.state_id == State.id)
        .where(
            AuxiliaryVariable.id == operand_schema.auxiliary_variable_id,
            State.user_id == user_id,
        )
    )
    output_variable_db = output_variable_db_query.scalar_one_or_none()
    if not output_variable_db:
        raise HTTPException(status_code=404, detail="Auxiliary variable not found")

    if operand_schema.operand_auxiliary_variable_id is not None:
        operand_variable_db_query = await db_session.execute(
            select(AuxiliaryVariable).where(
                AuxiliaryVariable.id == operand_schema.operand_auxiliary_variable_id,
                AuxiliaryVariable.state_id == output_variable_db.state_id,
            )
        )
        operand_variable_db = operand_variable_db_query.scalar_one_or_none()
        if not operand_variable_db:
            raise HTTPException(status_code=404, detail="Operand auxiliary variable not found")

    if operand_schema.operand_stock_id is not None:
        operand_stock_db_query = await db_session.execute(
            select(Stock).where(
                Stock.id == operand_schema.operand_stock_id,
                Stock.state_id == output_variable_db.state_id,
            )
        )
        operand_stock_db = operand_stock_db_query.scalar_one_or_none()
        if not operand_stock_db:
            raise HTTPException(status_code=404, detail="Operand stock not found")

    db_object = AuxiliaryVariableOperand(**operand_schema.model_dump())
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object


async def get_auxiliary_variable_operand(db_session: AsyncSession, operand_id: int, user_id: int):
    result = await db_session.execute(
        select(AuxiliaryVariableOperand)
        .join(
            AuxiliaryVariable,
            AuxiliaryVariableOperand.auxiliary_variable_id == AuxiliaryVariable.id,
        )
        .join(State, AuxiliaryVariable.state_id == State.id)
        .where(AuxiliaryVariableOperand.id == operand_id, State.user_id == user_id)
    )
    return result.scalar_one_or_none()


async def get_operands_by_auxiliary_variable(
    db_session: AsyncSession,
    auxiliary_variable_id: int,
    user_id: int,
):
    result = await db_session.execute(
        select(AuxiliaryVariableOperand)
        .join(
            AuxiliaryVariable,
            AuxiliaryVariableOperand.auxiliary_variable_id == AuxiliaryVariable.id,
        )
        .join(State, AuxiliaryVariable.state_id == State.id)
        .where(AuxiliaryVariableOperand.auxiliary_variable_id == auxiliary_variable_id)
        .where(State.user_id == user_id)
        .order_by(AuxiliaryVariableOperand.position)
    )
    return result.scalars().all()


async def update_auxiliary_variable_operand(
    db_session: AsyncSession,
    operand_id: int,
    operand_schema: AuxiliaryVariableOperandUpdate,
    user_id: int,
):
    db_object = await get_auxiliary_variable_operand(db_session, operand_id, user_id=user_id)
    if db_object:
        output_variable_db_query = await db_session.execute(
            select(AuxiliaryVariable)
            .join(State, AuxiliaryVariable.state_id == State.id)
            .where(AuxiliaryVariable.id == db_object.auxiliary_variable_id, State.user_id == user_id)
        )
        output_variable_db = output_variable_db_query.scalar_one_or_none()
        if not output_variable_db:
            raise HTTPException(status_code=404, detail="Output auxiliary variable not found")

        object_data = operand_schema.model_dump(exclude_unset=True)

        if (
            "operand_auxiliary_variable_id" in object_data
            and object_data["operand_auxiliary_variable_id"] is not None
        ):
            operand_variable_db_query = await db_session.execute(
                select(AuxiliaryVariable).where(
                    AuxiliaryVariable.id == object_data["operand_auxiliary_variable_id"],
                    AuxiliaryVariable.state_id == output_variable_db.state_id,
                )
            )
            operand_variable_db = operand_variable_db_query.scalar_one_or_none()
            if not operand_variable_db:
                raise HTTPException(status_code=404, detail="Operand auxiliary variable not found")

        if "operand_stock_id" in object_data and object_data["operand_stock_id"] is not None:
            operand_stock_db_query = await db_session.execute(
                select(Stock).where(
                    Stock.id == object_data["operand_stock_id"],
                    Stock.state_id == output_variable_db.state_id,
                )
            )
            operand_stock_db = operand_stock_db_query.scalar_one_or_none()
            if not operand_stock_db:
                raise HTTPException(status_code=404, detail="Operand stock not found")

        for key, value in object_data.items():
            setattr(db_object, key, value)
        await db_session.flush()
        await db_session.refresh(db_object)
    return db_object


async def delete_auxiliary_variable_operand(db_session: AsyncSession, operand_id: int, user_id: int):
    db_object = await get_auxiliary_variable_operand(db_session, operand_id, user_id=user_id)
    if db_object:
        await db_session.delete(db_object)
        return True
    return False
