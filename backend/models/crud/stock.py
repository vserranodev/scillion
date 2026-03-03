from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from backend.models.stock import Stock
from backend.schemas.stock import StockCreate, StockUpdate

async def create_stock(db_session: AsyncSession, stock_schema: StockCreate):
    db_object = Stock(**stock_schema.model_dump())
    db_session.add(db_object)
    await db_session.commit()
    await db_session.refresh(db_object)
    return db_object

async def get_stock(db_session: AsyncSession, stock_id: int):
    result = await db_session.execute(select(Stock).where(Stock.id == stock_id))
    return result.scalar_one_or_none()

async def get_all_stocks_from_state(db_session: AsyncSession, state_id: int):
    result = await db_session.execute(select(Stock).where(Stock.state_id == state_id))
    return result.scalars().all()

async def update_stock(db_session: AsyncSession, stock_id: int, stock_schema: StockUpdate):
    db_object = await get_stock(db_session, stock_id)
    if db_object:
        object_data = stock_schema.model_dump(exclude_unset=True)
        for key, value in object_data.items():
            setattr(db_object, key, value)
        await db_session.commit()
        await db_session.refresh(db_object)
    return db_object

async def delete_stock(db_session: AsyncSession, stock_id: int):
    db_object = await get_stock(db_session, stock_id)
    if db_object:
        await db_session.delete(db_object)
        await db_session.commit()
        return True
    return False