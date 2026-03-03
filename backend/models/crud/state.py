from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models.state import State
from backend.schemas.state import StateCreate, StateUpdate


async def create_state(db_session: AsyncSession, state_schema: StateCreate):
    db_object = State(**state_schema.model_dump())
    db_session.add(db_object)
    await db_session.commit()
    await db_session.refresh(db_object)
    return db_object


async def get_state(db_session: AsyncSession, state_id: int):
    result = await db_session.execute(select(State).where(State.id == state_id))
    return result.scalar_one_or_none()


async def get_states(db_session: AsyncSession):
    result = await db_session.execute(select(State))
    return result.scalars().all()


async def update_state(db_session: AsyncSession, state_id: int, state_schema: StateUpdate):
    db_object = await get_state(db_session, state_id)
    if db_object:
        object_data = state_schema.model_dump(exclude_unset=True)
        for key, value in object_data.items():
            setattr(db_object, key, value)
        await db_session.commit()
        await db_session.refresh(db_object)
    return db_object


async def delete_state(db_session: AsyncSession, state_id: int):
    db_object = await get_state(db_session, state_id)
    if db_object:
        await db_session.delete(db_object)
        await db_session.commit()
        return True
    return False
