from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.database import get_db
from backend.models.crud.auxiliary_variable import (
    create_auxiliary_variable,
    create_auxiliary_variable_operand,
    delete_auxiliary_variable,
    delete_auxiliary_variable_operand,
    get_auxiliary_variable,
    get_auxiliary_variable_operand,
    get_auxiliary_variables_by_state,
    get_operands_by_auxiliary_variable,
    update_auxiliary_variable,
    update_auxiliary_variable_operand,
)
from backend.schemas.auxiliary_variable import (
    AuxiliaryVariableCreate,
    AuxiliaryVariableOperandCreate,
    AuxiliaryVariableOperandRead,
    AuxiliaryVariableOperandUpdate,
    AuxiliaryVariableRead,
    AuxiliaryVariableUpdate,
)

router = APIRouter(prefix="/auxiliary-variables", tags=["auxiliary_variables"])


@router.post("", response_model=AuxiliaryVariableRead, status_code=status.HTTP_201_CREATED)
async def create_auxiliary_variable_endpoint(
    variable_schema: AuxiliaryVariableCreate,
    db_session: AsyncSession = Depends(get_db),
):
    return await create_auxiliary_variable(db_session, variable_schema)

@router.post(
    "/{auxiliary_variable_id}/operands",
    response_model=AuxiliaryVariableOperandRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_auxiliary_variable_operand_endpoint(
    auxiliary_variable_id: int,
    operand_schema: AuxiliaryVariableOperandCreate,
    db_session: AsyncSession = Depends(get_db),
):
    payload = operand_schema.model_copy(update={"auxiliary_variable_id": auxiliary_variable_id})
    return await create_auxiliary_variable_operand(db_session, payload)


@router.get("/{variable_id}", response_model=AuxiliaryVariableRead)
async def get_auxiliary_variable_endpoint(
    variable_id: int, db_session: AsyncSession = Depends(get_db)
):
    db_object = await get_auxiliary_variable(db_session, variable_id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Auxiliary variable not found")
    return db_object


@router.get("/operands/{operand_id}", response_model=AuxiliaryVariableOperandRead)
async def get_auxiliary_variable_operand_endpoint(
    operand_id: int, db_session: AsyncSession = Depends(get_db)
):
    db_object = await get_auxiliary_variable_operand(db_session, operand_id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Auxiliary variable operand not found")
    return db_object


@router.get("", response_model=list[AuxiliaryVariableRead])
async def get_auxiliary_variables_endpoint(
    state_id: int = Query(...),
    db_session: AsyncSession = Depends(get_db),
):
    return await get_auxiliary_variables_by_state(db_session, state_id)


@router.get("/{auxiliary_variable_id}/operands", response_model=list[AuxiliaryVariableOperandRead])
async def get_auxiliary_variable_operands_endpoint(
    auxiliary_variable_id: int, db_session: AsyncSession = Depends(get_db)
):
    return await get_operands_by_auxiliary_variable(db_session, auxiliary_variable_id)


@router.patch("/{variable_id}", response_model=AuxiliaryVariableRead)
async def update_auxiliary_variable_endpoint(
    variable_id: int,
    variable_schema: AuxiliaryVariableUpdate,
    db_session: AsyncSession = Depends(get_db),
):
    db_object = await update_auxiliary_variable(db_session, variable_id, variable_schema)
    if not db_object:
        raise HTTPException(status_code=404, detail="Auxiliary variable not found")
    return db_object

@router.patch("/operands/{operand_id}", response_model=AuxiliaryVariableOperandRead)
async def update_auxiliary_variable_operand_endpoint(
    operand_id: int,
    operand_schema: AuxiliaryVariableOperandUpdate,
    db_session: AsyncSession = Depends(get_db),
):
    db_object = await update_auxiliary_variable_operand(db_session, operand_id, operand_schema)
    if not db_object:
        raise HTTPException(status_code=404, detail="Auxiliary variable operand not found")
    return db_object


@router.delete("/{variable_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_auxiliary_variable_endpoint(
    variable_id: int, db_session: AsyncSession = Depends(get_db)
):
    deleted = await delete_auxiliary_variable(db_session, variable_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Auxiliary variable not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/operands/{operand_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_auxiliary_variable_operand_endpoint(
    operand_id: int, db_session: AsyncSession = Depends(get_db)
):
    deleted = await delete_auxiliary_variable_operand(db_session, operand_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Auxiliary variable operand not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
