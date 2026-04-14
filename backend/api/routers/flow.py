import re
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession
import logging

from backend.authentication import current_active_user
from backend.database import get_db
from models.crud.stock import get_all_stocks_from_state
from models.crud.auxiliary_variable import get_auxiliary_variables_by_state

logger = logging.getLogger(__name__)
from models.crud.flow import (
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
from models.user import User
from schemas.flow import (
    FlowCreate,
    FlowOperandCreate,
    FlowOperandRead,
    OperandUpdate,
    FlowRead,
    FlowUpdate,
)

router = APIRouter(prefix="/flows", tags=["flows"])


def _validate_formula(operation: str, known_names: set) -> str | None:
    """Returns an error message if the formula contains raw numbers or unknown identifiers."""
    raw_numbers = [
        m.group(1)
        for m in re.finditer(r'(?<![a-zA-Z0-9_])(\d+(?:\.\d+)?)(?![a-zA-Z0-9_])', operation)
        if m.group(1) != "0"
    ]
    if raw_numbers:
        unique = list(dict.fromkeys(raw_numbers))
        return f"Raw numbers not allowed: {', '.join(unique)}. Create a named parameter instead."

    identifiers = list(dict.fromkeys(re.findall(r'[a-zA-Z_][a-zA-Z0-9_]*', operation)))
    unknown = [name for name in identifiers if name not in known_names]
    if unknown:
        return f"Unknown names in formula: {', '.join(unknown)}. Each token must be an existing stock or parameter."

    return None


@router.post(
    "",
    response_model=FlowRead,
    status_code=status.HTTP_201_CREATED,
    summary="create_flow",
    operation_id="create_flow",
)
async def create_flow_endpoint(
    schema: FlowCreate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    logger.info(f"[CREATE_FLOW] Received schema: {schema.model_dump()}")
    stocks = await get_all_stocks_from_state(db_session, schema.state_id, user_id=current_user.id)
    aux_vars = await get_auxiliary_variables_by_state(db_session, schema.state_id, user_id=current_user.id)
    known_names = {s.name for s in stocks} | {v.name for v in aux_vars}
    formula_error = _validate_formula(schema.operation, known_names)
    if formula_error:
        raise HTTPException(status_code=422, detail=formula_error)
    db_object = await create_flow(db_session, schema, user_id=current_user.id)
    await db_session.commit()
    return db_object

@router.post(
    "/{flow_id}/operands",
    response_model=FlowOperandRead,
    status_code=status.HTTP_201_CREATED,
    summary="create_flow_operand",
    operation_id="create_flow_operand",
)
async def create_flow_operand_endpoint(
    flow_id: int,
    schema: FlowOperandCreate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    db_schema = schema.model_copy(update={"flow_id": flow_id})
    db_object = await create_flow_operand(db_session, db_schema, user_id=current_user.id)
    await db_session.commit()
    return db_object


@router.get(
    "/{flow_id}",
    response_model=FlowRead,
    summary="get_flow",
    operation_id="get_flow",
)
async def get_flow_endpoint(
    flow_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    db_object = await get_flow(db_session, flow_id, user_id=current_user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Flow not found")
    return db_object


@router.get(
    "/operands/{operand_id}",
    response_model=FlowOperandRead,
    summary="get_flow_operand",
    operation_id="get_flow_operand",
)
async def get_flow_operand_endpoint(
    operand_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    db_object = await get_flow_operand(db_session, operand_id, user_id=current_user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Flow operand not found")
    return db_object


@router.get(
    "",
    response_model=list[FlowRead],
    summary="get_flows",
    operation_id="get_flows",
)
async def get_flows_endpoint(
    state_id: int = Query(...),
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    return await get_flows_by_state(db_session, state_id, user_id=current_user.id)


@router.get(
    "/{flow_id}/operands",
    response_model=list[FlowOperandRead],
    summary="get_flow_operands",
    operation_id="get_flow_operands",
)
async def get_flow_operands_endpoint(
    flow_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    return await get_operands_by_flow(db_session, flow_id, user_id=current_user.id)


@router.patch(
    "/{flow_id}",
    response_model=FlowRead,
    summary="update_flow",
    operation_id="update_flow",
)
async def update_flow_endpoint(
    flow_id: int,
    schema: FlowUpdate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    if schema.operation is not None:
        existing = await get_flow(db_session, flow_id, user_id=current_user.id)
        if existing:
            stocks = await get_all_stocks_from_state(db_session, existing.state_id, user_id=current_user.id)
            aux_vars = await get_auxiliary_variables_by_state(db_session, existing.state_id, user_id=current_user.id)
            known_names = {s.name for s in stocks} | {v.name for v in aux_vars}
            formula_error = _validate_formula(schema.operation, known_names)
            if formula_error:
                raise HTTPException(status_code=422, detail=formula_error)
            
    db_object = await update_flow(db_session, flow_id, schema, user_id=current_user.id)

    if not db_object:
        raise HTTPException(status_code=404, detail="Flow not found")
    await db_session.commit()
    return db_object


@router.patch(
    "/operands/{operand_id}",
    response_model=FlowOperandRead,
    summary="update_flow_operand",
    operation_id="update_flow_operand",
)
async def update_flow_operand_endpoint(
    operand_id: int,
    schema: OperandUpdate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    db_object = await update_flow_operand(
        db_session,
        operand_id,
        schema,
        user_id=current_user.id,
    )
    if not db_object:
        raise HTTPException(status_code=404, detail="Flow operand not found")
    await db_session.commit()
    return db_object


@router.delete(
    "/{flow_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="delete_flow",
    operation_id="delete_flow",
)
async def delete_flow_endpoint(
    flow_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    deleted = await delete_flow(db_session, flow_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Flow not found")
    await db_session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/operands/{operand_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="delete_flow_operand",
    operation_id="delete_flow_operand",
)
async def delete_flow_operand_endpoint(
    operand_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):

    deleted = await delete_flow_operand(db_session, operand_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Flow operand not found")
    await db_session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
