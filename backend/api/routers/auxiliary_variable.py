from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from services.authentication.authentication import current_active_user
from backend.database import get_db
from api.routers.flow import _validate_formula
from models.crud.stock import get_all_stocks_from_state
from models.crud.auxiliary_variable import (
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
from models.user import User
from schemas.auxiliary_variable import (
    AuxiliaryVariableCreate,
    AuxiliaryVariableOperandCreate,
    AuxiliaryVariableOperandRead,
    AuxiliaryVariableOperandUpdate,
    AuxiliaryVariableRead,
    AuxiliaryVariableUpdate,
)

router = APIRouter(prefix="/auxiliary-variables", tags=["auxiliary_variables"])


@router.post(
    "",
    response_model=AuxiliaryVariableRead,
    status_code=status.HTTP_201_CREATED,
    summary="create_auxiliary_variable",
    operation_id="create_auxiliary_variable",
)
async def create_auxiliary_variable_endpoint(
    schema: AuxiliaryVariableCreate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    if schema.operation:
        stocks = await get_all_stocks_from_state(db_session, schema.state_id, user_id=current_user.id)
        aux_vars = await get_auxiliary_variables_by_state(db_session, schema.state_id, user_id=current_user.id)
        known_names = {s.name for s in stocks} | {v.name for v in aux_vars}
        formula_error = _validate_formula(schema.operation, known_names)
        if formula_error:
            raise HTTPException(status_code=422, detail=formula_error)
    db_object = await create_auxiliary_variable(db_session, schema, user_id=current_user.id)
    await db_session.commit()
    return db_object

@router.post(
    "/{auxiliary_variable_id}/operands",
    response_model=AuxiliaryVariableOperandRead,
    status_code=status.HTTP_201_CREATED,
    summary="create_auxiliary_variable_operand",
    operation_id="create_auxiliary_variable_operand",
)
async def create_auxiliary_variable_operand_endpoint(
    auxiliary_variable_id: int,
    schema: AuxiliaryVariableOperandCreate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    # We update the auxiliary variable id to get it from the URL endpoint, and not from the JSON schema
    # just to assure that the variable id is correct in case of mismatch.
    # It should be correct, but who knows...
    db_schema = schema.model_copy(update={"auxiliary_variable_id": auxiliary_variable_id})
    db_object = await create_auxiliary_variable_operand(
        db_session,
        db_schema,
        user_id=current_user.id,
    )
    await db_session.commit()
    return db_object


@router.get(
    "/{variable_id}",
    response_model=AuxiliaryVariableRead,
    summary="get_auxiliary_variable",
    operation_id="get_auxiliary_variable",
)
async def get_auxiliary_variable_endpoint(
    variable_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await get_auxiliary_variable(db_session, variable_id, user_id=current_user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Auxiliary variable not found")
    return db_object


@router.get(
    "/operands/{operand_id}",
    response_model=AuxiliaryVariableOperandRead,
    summary="get_auxiliary_variable_operand",
    operation_id="get_auxiliary_variable_operand",
)
async def get_auxiliary_variable_operand_endpoint(
    operand_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await get_auxiliary_variable_operand(db_session, operand_id, user_id=current_user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Auxiliary variable operand not found")
    return db_object


@router.get(
    "",
    response_model=list[AuxiliaryVariableRead],
    summary="get_auxiliary_variables",
    operation_id="get_auxiliary_variables",
)
async def get_auxiliary_variables_endpoint(
    state_id: int = Query(...),
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    return await get_auxiliary_variables_by_state(db_session, state_id, user_id=current_user.id)


@router.get(
    "/{auxiliary_variable_id}/operands",
    response_model=list[AuxiliaryVariableOperandRead],
    summary="get_auxiliary_variable_operands",
    operation_id="get_auxiliary_variable_operands",
)
async def get_auxiliary_variable_operands_endpoint(
    auxiliary_variable_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    return await get_operands_by_auxiliary_variable(
        db_session,
        auxiliary_variable_id,
        user_id=current_user.id,
    )


@router.patch(
    "/{variable_id}",
    response_model=AuxiliaryVariableRead,
    summary="update_auxiliary_variable",
    operation_id="update_auxiliary_variable",
)
async def update_auxiliary_variable_endpoint(
    variable_id: int,
    schema: AuxiliaryVariableUpdate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    if schema.operation:
        existing = await get_auxiliary_variable(db_session, variable_id, user_id=current_user.id)
        if existing:
            stocks = await get_all_stocks_from_state(db_session, existing.state_id, user_id=current_user.id)
            aux_vars = await get_auxiliary_variables_by_state(db_session, existing.state_id, user_id=current_user.id)
            known_names = {s.name for s in stocks} | {v.name for v in aux_vars}
            formula_error = _validate_formula(schema.operation, known_names)
            if formula_error:
                raise HTTPException(status_code=422, detail=formula_error)
            
    db_object = await update_auxiliary_variable(
        db_session,
        variable_id,
        schema,
        user_id=current_user.id,
    )
    if not db_object:
        raise HTTPException(status_code=404, detail="Auxiliary variable not found")
    await db_session.commit()
    return db_object

@router.patch(
    "/operands/{operand_id}",
    response_model=AuxiliaryVariableOperandRead,
    summary="update_auxiliary_variable_operand",
    operation_id="update_auxiliary_variable_operand",
)
async def update_auxiliary_variable_operand_endpoint(
    operand_id: int,
    schema: AuxiliaryVariableOperandUpdate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await update_auxiliary_variable_operand(
        db_session,
        operand_id,
        schema,
        user_id=current_user.id,
    )
    if not db_object:
        raise HTTPException(status_code=404, detail="Auxiliary variable operand not found")
    await db_session.commit()
    return db_object


@router.delete(
    "/{variable_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="delete_auxiliary_variable",
    operation_id="delete_auxiliary_variable",
)
async def delete_auxiliary_variable_endpoint(
    variable_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    deleted = await delete_auxiliary_variable(db_session, variable_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Auxiliary variable not found")
    await db_session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/operands/{operand_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="delete_auxiliary_variable_operand",
    operation_id="delete_auxiliary_variable_operand",
)
async def delete_auxiliary_variable_operand_endpoint(
    operand_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    deleted = await delete_auxiliary_variable_operand(db_session, operand_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Auxiliary variable operand not found")
    await db_session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
