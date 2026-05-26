from sqlalchemy import select, or_
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException

from services.cryptography.crypto import encrypt_token
from services.data.data import assert_entity_name_unique
from models.state import State
from models.stock import Stock
from models.auxiliary_variable import AuxiliaryVariable
from models.flow import Flow
from schemas.stock import StockCreate, StockUpdate

async def create_stock(db_session: AsyncSession, stock_schema: StockCreate, user_id: int):
    state_result = await db_session.execute(
        select(State).where(State.id == stock_schema.state_id, State.user_id == user_id)
    )
    db_state = state_result.scalar_one_or_none()
    if not db_state:
        raise HTTPException(status_code=404, detail="State not found")

    await assert_entity_name_unique(db_session, stock_schema.name, state_id=stock_schema.state_id, entity_label="stock")

    db_object = Stock(**stock_schema.model_dump())
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object

async def get_stock(db_session: AsyncSession, stock_id: int, user_id: int):
    result = await db_session.execute(
        select(Stock)
        .join(State, Stock.state_id == State.id)
        .where(Stock.id == stock_id, State.user_id == user_id)
    )
    return result.scalar_one_or_none()

async def get_all_stocks_from_state(db_session: AsyncSession, state_id: int, user_id: int):
    result = await db_session.execute(
        select(Stock)
        .join(State, Stock.state_id == State.id)
        .where(Stock.state_id == state_id, State.user_id == user_id)
    )
    return result.scalars().all()

async def update_stock(
    db_session: AsyncSession,
    stock_id: int,
    stock_schema: StockUpdate,
    user_id: int,
):
    db_object = await get_stock(db_session, stock_id, user_id=user_id)
    if db_object:
        object_data = stock_schema.model_dump(exclude_unset=True)
        if "name" in object_data and object_data["name"] != db_object.name:
            await assert_entity_name_unique(db_session, object_data["name"], state_id=db_object.state_id, exclude_id=stock_id, entity_label="stock")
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

async def delete_stock(db_session: AsyncSession, stock_id: int, user_id: int):
    db_object = await get_stock(db_session, stock_id, user_id=user_id)
    if db_object:
        await db_session.delete(db_object)
        return True
    return False