from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from backend.models.state import State
from backend.schemas.state import StateCreate, StateUpdate

async def create_state(db_session: AsyncSession, state_schema: StateCreate, user_id: int):
    db_object = State(**state_schema.model_dump(), user_id=user_id)
    db_session.add(db_object)
    await db_session.flush()
    await db_session.refresh(db_object)
    return db_object

async def get_state(db_session: AsyncSession, state_id: int, user_id: int | None = None):
    statement = select(State).where(State.id == state_id)
    if user_id is not None:
        statement = statement.where(State.user_id == user_id)
    result = await db_session.execute(statement)
    return result.scalar_one_or_none()


async def get_states(db_session: AsyncSession, user_id: int | None = None):
    statement = select(State)
    if user_id is not None:
        statement = statement.where(State.user_id == user_id)
    result = await db_session.execute(statement)
    return result.scalars().all()


async def update_state(
    db_session: AsyncSession,
    state_id: int,
    state_schema: StateUpdate,
    user_id: int | None = None,
):
    db_object = await get_state(db_session, state_id, user_id=user_id)
    if db_object:
        object_data = state_schema.model_dump(exclude_unset=True)
        for key, value in object_data.items():
            setattr(db_object, key, value)
        await db_session.flush()
        await db_session.refresh(db_object)
    return db_object


async def delete_state(db_session: AsyncSession, state_id: int, user_id: int | None = None):
    db_object = await get_state(db_session, state_id, user_id=user_id)
    if db_object:
        await db_session.delete(db_object)
        return True
    return False
