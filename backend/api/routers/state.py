from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.database import get_db
from backend.models.crud.state import (
    create_state,
    delete_state,
    get_state,
    get_states,
    update_state,
)

from backend.schemas.state import StateCreate, StateRead, StateUpdate

router = APIRouter(prefix="/states", tags=["states"])


@router.post("", response_model=StateRead, status_code=status.HTTP_201_CREATED)
async def create_state_endpoint(state_schema: StateCreate, db_session: AsyncSession = Depends(get_db)):
    
    return await create_state(db_session, state_schema)


@router.get("/{state_id}", response_model=StateRead)
async def get_state_endpoint(state_id: int, db_session: AsyncSession = Depends(get_db)):

    db_object = await get_state(db_session, state_id)
    if not db_object:
        raise HTTPException(status_code=404, detail="State not found")
    return db_object


@router.get("", response_model=list[StateRead])
async def list_states_endpoint(db_session: AsyncSession = Depends(get_db)):
    return await get_states(db_session)


@router.patch("/{state_id}", response_model=StateRead)
async def update_state_endpoint(
    state_id: int,
    state_schema: StateUpdate,
    db_session: AsyncSession = Depends(get_db)):

    db_object = await update_state(db_session, state_id, state_schema)
    if not db_object:
        raise HTTPException(status_code=404, detail="State not found")
    return db_object


@router.delete("/{state_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_state_endpoint(state_id: int, db_session: AsyncSession = Depends(get_db)):

    deleted = await delete_state(db_session, state_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="State not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
