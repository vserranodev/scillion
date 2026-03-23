from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.authentication import current_active_user
from backend.backend.database import get_db
from backend.models.crud.stock import (
    create_stock,
    delete_stock,
    get_all_stocks_from_state,
    get_stock,
    update_stock,
)
from backend.models.user import User
from backend.schemas.stock import StockCreate, StockRead, StockUpdate

router = APIRouter(prefix="/stocks", tags=["stocks"])

@router.post(
    "",
    response_model=StockRead,
    status_code=status.HTTP_201_CREATED,
    summary="create_stock",
    operation_id="create_stock",
)
async def create_stock_endpoint(
    schema: StockCreate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await create_stock(db_session, schema, user_id=current_user.id)
    await db_session.commit()
    return db_object

@router.get(
    "",
    response_model=list[StockRead],
    summary="get_stocks",
    operation_id="get_stocks",
)
async def get_stocks_from_state_endpoint(
    state_id: int = Query(...),
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    return await get_all_stocks_from_state(db_session, state_id, user_id=current_user.id)

@router.get(
    "/{stock_id}",
    response_model=StockRead,
    summary="get_stock",
    operation_id="get_stock",
)
async def get_stock_endpoint(
    stock_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await get_stock(db_session, stock_id, user_id=current_user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Stock not found")
    return db_object


@router.patch(
    "/{stock_id}",
    response_model=StockRead,
    summary="update_stock",
    operation_id="update_stock",
)
async def update_stock_endpoint(
    stock_id: int,
    schema: StockUpdate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await update_stock(db_session, stock_id, schema, user_id=current_user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Stock not found")
    await db_session.commit()
    return db_object


@router.delete(
    "/{stock_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="delete_stock",
    operation_id="delete_stock",
)
async def delete_stock_endpoint(
    stock_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    deleted = await delete_stock(db_session, stock_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Stock not found")
    await db_session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
