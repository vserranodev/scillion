from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.authentication import current_active_user
from backend.backend.database import get_db
from backend.models.crud.state import (
    create_state,
    delete_state,
    get_state,
    get_states,
    update_state,
)
from backend.models.user import User

from backend.schemas.state import StateCreate, StateRead, StateUpdate

router = APIRouter(prefix="/states", tags=["states"])


@router.post(
    "",
    response_model=StateRead,
    status_code=status.HTTP_201_CREATED,
    summary="create_state",
    operation_id="create_state",
)
async def create_state_endpoint(
    schema: StateCreate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await create_state(db_session, schema, user_id=current_user.id)
    await db_session.commit()
    return db_object


@router.get(
    "/{state_id}",
    response_model=StateRead,
    summary="get_state",
    operation_id="get_state",
)
async def get_state_endpoint(
    state_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    db_object = await get_state(db_session, state_id, user_id=current_user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="State not found")
    return db_object


@router.get(
    "",
    response_model=list[StateRead],
    summary="get_states",
    operation_id="get_states",
)
async def get_states_endpoint(
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    return await get_states(db_session, user_id=current_user.id)


@router.patch(
    "/{state_id}",
    response_model=StateRead,
    summary="update_state",
    operation_id="update_state",
)
async def update_state_endpoint(
    state_id: int,
    schema: StateUpdate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    db_object = await update_state(
        db_session,
        state_id,
        schema,
        user_id=current_user.id,
    )
    if not db_object:
        raise HTTPException(status_code=404, detail="State not found")
    await db_session.commit()
    return db_object


@router.delete(
    "/{state_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="delete_state",
    operation_id="delete_state",
)
async def delete_state_endpoint(
    state_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    deleted = await delete_state(db_session, state_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="State not found")
    await db_session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
