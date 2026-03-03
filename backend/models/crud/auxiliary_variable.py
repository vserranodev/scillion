from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException

from backend.models.auxiliary_variable import AuxiliaryVariable, AuxiliaryVariableOperand
from backend.models.stock import Stock
from backend.schemas.auxiliary_variable import (
    AuxiliaryVariableCreate,
    AuxiliaryVariableOperandCreate,
    AuxiliaryVariableOperandUpdate,
    AuxiliaryVariableUpdate,
)

async def create_auxiliary_variable(db_session: AsyncSession, variable_schema: AuxiliaryVariableCreate):
    db_object = AuxiliaryVariable(**variable_schema.model_dump())
    db_session.add(db_object)
    await db_session.commit()
    await db_session.refresh(db_object)
    return db_object

async def get_auxiliary_variable(db_session: AsyncSession, variable_id: int):
    result = await db_session.execute(
        select(AuxiliaryVariable).where(AuxiliaryVariable.id == variable_id)
    )
    return result.scalar_one_or_none()

async def get_auxiliary_variables_by_state(db_session: AsyncSession, state_id: int):
    result = await db_session.execute(
        select(AuxiliaryVariable).where(AuxiliaryVariable.state_id == state_id)
    )
    return result.scalars().all()

async def update_auxiliary_variable(db_session: AsyncSession, variable_id: int, variable_schema: AuxiliaryVariableUpdate):
    db_object = await get_auxiliary_variable(db_session, variable_id)
    if db_object:
        object_data = variable_schema.model_dump(exclude_unset=True)
        for key, value in object_data.items():
            setattr(db_object, key, value)
        await db_session.commit()
        await db_session.refresh(db_object)
    return db_object

async def delete_auxiliary_variable(db_session: AsyncSession, variable_id: int):
    db_object = await get_auxiliary_variable(db_session, variable_id)
    if db_object:
        await db_session.delete(db_object)
        await db_session.commit()
        return True
    return False


async def create_auxiliary_variable_operand(
    db_session: AsyncSession,
    operand_schema: AuxiliaryVariableOperandCreate,
):
    output_variable_db_query = await db_session.execute(
        select(AuxiliaryVariable).where(AuxiliaryVariable.id == operand_schema.auxiliary_variable_id)
    )
    output_variable_db = output_variable_db_query.scalar_one_or_none()
    if not output_variable_db:
        raise HTTPException(status_code=404, detail="Auxiliary variable not found")

    if operand_schema.operand_auxiliary_variable_id is not None:
        operand_variable_db_query = await db_session.execute(
            select(AuxiliaryVariable).where(
                AuxiliaryVariable.id == operand_schema.operand_auxiliary_variable_id
            )
        )
        operand_variable_db = operand_variable_db_query.scalar_one_or_none()
        if not operand_variable_db:
            raise HTTPException(status_code=404, detail="Operand auxiliary variable not found")
        if operand_variable_db.state_id != output_variable_db.state_id:
            raise HTTPException(
                status_code=400,
                detail="Auxiliary variable operand must belong to the same state as the output auxiliary variable",
            )

    if operand_schema.operand_stock_id is not None:
        operand_stock_db_query = await db_session.execute(
            select(Stock).where(Stock.id == operand_schema.operand_stock_id)
        )
        operand_stock_db = operand_stock_db_query.scalar_one_or_none()
        if not operand_stock_db:
            raise HTTPException(status_code=404, detail="Operand stock not found")
        if operand_stock_db.state_id != output_variable_db.state_id:
            raise HTTPException(
                status_code=400,
                detail="Auxiliary variable operand stock must belong to the same state as the output auxiliary variable",
            )

    db_object = AuxiliaryVariableOperand(**operand_schema.model_dump())
    db_session.add(db_object)
    await db_session.commit()
    await db_session.refresh(db_object)
    return db_object


async def get_auxiliary_variable_operand(db_session: AsyncSession, operand_id: int):
    result = await db_session.execute(
        select(AuxiliaryVariableOperand).where(AuxiliaryVariableOperand.id == operand_id)
    )
    return result.scalar_one_or_none()


async def get_operands_by_auxiliary_variable(db_session: AsyncSession, auxiliary_variable_id: int):
    result = await db_session.execute(
        select(AuxiliaryVariableOperand)
        .where(AuxiliaryVariableOperand.auxiliary_variable_id == auxiliary_variable_id)
        .order_by(AuxiliaryVariableOperand.position)
    )
    return result.scalars().all()


async def update_auxiliary_variable_operand(
    db_session: AsyncSession,
    operand_id: int,
    operand_schema: AuxiliaryVariableOperandUpdate,
):
    db_object = await get_auxiliary_variable_operand(db_session, operand_id)
    if db_object:
        output_variable_db_query = await db_session.execute(
            select(AuxiliaryVariable).where(AuxiliaryVariable.id == db_object.auxiliary_variable_id)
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
                    AuxiliaryVariable.id == object_data["operand_auxiliary_variable_id"]
                )
            )
            operand_variable_db = operand_variable_db_query.scalar_one_or_none()
            if not operand_variable_db:
                raise HTTPException(status_code=404, detail="Operand auxiliary variable not found")
            if operand_variable_db.state_id != output_variable_db.state_id:
                raise HTTPException(
                    status_code=400,
                    detail="Auxiliary variable operand must belong to the same state as the output auxiliary variable",
                )

        if "operand_stock_id" in object_data and object_data["operand_stock_id"] is not None:
            operand_stock_db_query = await db_session.execute(
                select(Stock).where(Stock.id == object_data["operand_stock_id"])
            )
            operand_stock_db = operand_stock_db_query.scalar_one_or_none()
            if not operand_stock_db:
                raise HTTPException(status_code=404, detail="Operand stock not found")
            if operand_stock_db.state_id != output_variable_db.state_id:
                raise HTTPException(
                    status_code=400,
                    detail="Auxiliary variable operand stock must belong to the same state as the output auxiliary variable",
                )

        for key, value in object_data.items():
            setattr(db_object, key, value)
        await db_session.commit()
        await db_session.refresh(db_object)
    return db_object


async def delete_auxiliary_variable_operand(db_session: AsyncSession, operand_id: int):
    db_object = await get_auxiliary_variable_operand(db_session, operand_id)
    if db_object:
        await db_session.delete(db_object)
        await db_session.commit()
        return True
    return False
