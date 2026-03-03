from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.database import get_db
from backend.models.crud.flow import (
    create_flow,
    create_flow_operand,
    delete_flow,
    delete_flow_operand,
    get_flow,
    get_flow_operand,
    get_flows_by_state,
    get_operands_by_flow,
    update_flow,
    update_flow_operand,
)
from backend.schemas.flow import (
    FlowCreate,
    FlowOperandCreate,
    FlowOperandRead,
    FlowOperandUpdate,
    FlowRead,
    FlowUpdate,
)

router = APIRouter(prefix="/flows", tags=["flows"])


@router.post("", response_model=FlowRead, status_code=status.HTTP_201_CREATED)
async def create_flow_endpoint(flow_schema: FlowCreate, db_session: AsyncSession = Depends(get_db)):

    return await create_flow(db_session, flow_schema)

@router.post("/{flow_id}/operands", response_model=FlowOperandRead, status_code=status.HTTP_201_CREATED)
async def create_flow_operand_endpoint(
    flow_id: int,
    operand_schema: FlowOperandCreate,
    db_session: AsyncSession = Depends(get_db)):

    payload = operand_schema.model_copy(update={"flow_id": flow_id})
    return await create_flow_operand(db_session, payload)


@router.get("/{flow_id}", response_model=FlowRead)
async def get_flow_endpoint(flow_id: int, db_session: AsyncSession = Depends(get_db)):

    db_object = await get_flow(db_session, flow_id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Flow not found")
    return db_object


@router.get("/operands/{operand_id}", response_model=FlowOperandRead)
async def get_flow_operand_endpoint(operand_id: int, db_session: AsyncSession = Depends(get_db)):

    db_object = await get_flow_operand(db_session, operand_id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Flow operand not found")
    return db_object


@router.get("", response_model=list[FlowRead])
async def get_flows_endpoint(state_id: int = Query(...),db_session: AsyncSession = Depends(get_db)):

    return await get_flows_by_state(db_session, state_id)


@router.get("/{flow_id}/operands", response_model=list[FlowOperandRead])
async def get_flow_operands_endpoint(flow_id: int, db_session: AsyncSession = Depends(get_db)):

    return await get_operands_by_flow(db_session, flow_id)


@router.patch("/{flow_id}", response_model=FlowRead)
async def update_flow_endpoint(flow_id: int, flow_schema: FlowUpdate, 
    db_session: AsyncSession = Depends(get_db)):

    db_object = await update_flow(db_session, flow_id, flow_schema)
    if not db_object:
        raise HTTPException(status_code=404, detail="Flow not found")
    return db_object


@router.patch("/operands/{operand_id}", response_model=FlowOperandRead)
async def update_flow_operand_endpoint(operand_id: int, operand_schema: FlowOperandUpdate,
    db_session: AsyncSession = Depends(get_db)):

    db_object = await update_flow_operand(db_session, operand_id, operand_schema)
    if not db_object:
        raise HTTPException(status_code=404, detail="Flow operand not found")
    return db_object


@router.delete("/{flow_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_flow_endpoint(flow_id: int, db_session: AsyncSession = Depends(get_db)):

    deleted = await delete_flow(db_session, flow_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Flow not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/operands/{operand_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_flow_operand_endpoint(operand_id: int, db_session: AsyncSession = Depends(get_db)):

    deleted = await delete_flow_operand(db_session, operand_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Flow operand not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
