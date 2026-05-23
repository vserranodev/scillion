import asyncio
import httpx
from jsonpath_ng import parse as jsonpath_parse
from fastapi import APIRouter, Depends, HTTPException, Response, status
from services.cryptography.crypto import decrypt_token
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from services.authentication.authentication import current_active_user
from backend.database import get_db
from models.crud.state import create_state, delete_state, get_state, get_states, update_state
from models.flow import Flow, FlowOperand, FlowTarget
from models.auxiliary_variable import AuxiliaryVariable, AuxiliaryVariableOperand
from models.stock import Stock
from models.state import State
from models.user import User
from schemas.state import StateCreate, StateRead, StateUpdate, ExternalLoadRequest

router = APIRouter(prefix="/states", tags=["states"])


@router.post("", response_model=StateRead, status_code=status.HTTP_201_CREATED, summary="create_state", operation_id="create_state")
async def create_state_endpoint(schema: StateCreate, db_session: AsyncSession = Depends(get_db), current_user: User = Depends(current_active_user)):
    db_object = await create_state(db_session, schema, user_id=current_user.id)
    await db_session.commit()
    return db_object


@router.get("/{state_id}", response_model=StateRead, summary="get_state", operation_id="get_state")
async def get_state_endpoint(state_id: int, db_session: AsyncSession = Depends(get_db), current_user: User = Depends(current_active_user)):
    db_object = await get_state(db_session, state_id, user_id=current_user.id, touch=True)
    if not db_object:
        raise HTTPException(status_code=404, detail="State not found")
    await db_session.commit()
    return db_object


@router.get("", response_model=list[StateRead], summary="get_states", operation_id="get_states")
async def get_states_endpoint(db_session: AsyncSession = Depends(get_db), current_user: User = Depends(current_active_user)):
    return await get_states(db_session, user_id=current_user.id)


@router.patch("/{state_id}", response_model=StateRead, summary="update_state", operation_id="update_state")
async def update_state_endpoint(state_id: int, schema: StateUpdate, db_session: AsyncSession = Depends(get_db), current_user: User = Depends(current_active_user)):
    db_object = await update_state(db_session, state_id, schema, user_id=current_user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="State not found")
    await db_session.commit()
    return db_object


@router.delete("/{state_id}", status_code=status.HTTP_204_NO_CONTENT, summary="delete_state", operation_id="delete_state")
async def delete_state_endpoint(state_id: int, db_session: AsyncSession = Depends(get_db), current_user: User = Depends(current_active_user)):
    deleted = await delete_state(db_session, state_id, user_id=current_user.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="State not found")
    await db_session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{state_id}/duplicate", response_model=StateRead, status_code=status.HTTP_201_CREATED, summary="duplicate_state", operation_id="duplicate_state")
async def duplicate_state_endpoint(state_id: int, db_session: AsyncSession = Depends(get_db), current_user: User = Depends(current_active_user)):
    src = await get_state(db_session, state_id, user_id=current_user.id)
    if not src:
        raise HTTPException(status_code=404, detail="State not found")

    stocks = (await db_session.execute(select(Stock).where(Stock.state_id == state_id))).scalars().all()
    parameters = (await db_session.execute(select(AuxiliaryVariable).where(AuxiliaryVariable.state_id == state_id).options(selectinload(AuxiliaryVariable.output_operand_links)))).scalars().all()
    flows  = (await db_session.execute(select(Flow).where(Flow.state_id == state_id).options(selectinload(Flow.targets), selectinload(Flow.operands)))).scalars().all()

    existing_names = set((await db_session.execute(
        select(State.name).where(State.user_id == current_user.id)
    )).scalars().all())
    n = 1
    candidate = f"{src.name} (+{n})"
    while candidate in existing_names:
        n += 1
        candidate = f"{src.name} (+{n})"

    new_state = State(name=candidate, description=src.description, dimensionality=src.dimensionality, user_id=current_user.id, labels=src.labels, dimension_deviations=src.dimension_deviations)
    db_session.add(new_state)
    await db_session.flush()

    stock_map: dict[int, int] = {}
    for s in stocks:
        ns = Stock(state_id=new_state.id, name=s.name, initial_value=s.initial_value, deviation=s.deviation, description=s.description, initial_values=s.initial_values)
        db_session.add(ns)
        await db_session.flush()
        stock_map[s.id] = ns.id

    param_map: dict[int, int] = {}
    for param in parameters:
        new_param = AuxiliaryVariable(state_id=new_state.id, name=param.name, value=param.value, deviation=param.deviation, description=param.description, operation=param.operation, values=param.values)
        db_session.add(new_param)
        await db_session.flush()
        param_map[param.id] = new_param.id

    for param in parameters:
        for op in param.output_operand_links:
            new_stock_id = stock_map.get(op.operand_stock_id) if op.operand_stock_id else None
            new_param_id = param_map.get(op.operand_auxiliary_variable_id) if op.operand_auxiliary_variable_id else None
            if new_stock_id is not None or new_param_id is not None:
                db_session.add(AuxiliaryVariableOperand(
                    auxiliary_variable_id=param_map[param.id],
                    position=op.position,
                    operand_stock_id=new_stock_id,
                    operand_auxiliary_variable_id=new_param_id,
                ))

    for flow in flows:
        new_flow = Flow(state_id=new_state.id, name=flow.name, operation=flow.operation, description=flow.description)
        db_session.add(new_flow)
        await db_session.flush()
        for t in flow.targets:
            if t.stock_id in stock_map:
                db_session.add(FlowTarget(flow_id=new_flow.id, stock_id=stock_map[t.stock_id]))
        for op in flow.operands:
            new_stock_id = stock_map.get(op.operand_stock_id) if op.operand_stock_id else None
            new_param_id = param_map.get(op.operand_auxiliary_variable_id) if op.operand_auxiliary_variable_id else None
            if new_stock_id is not None or new_param_id is not None:
                db_session.add(FlowOperand(
                    flow_id=new_flow.id,
                    position=op.position,
                    operand_stock_id=new_stock_id,
                    operand_auxiliary_variable_id=new_param_id,
                ))

    await db_session.commit()
    await db_session.refresh(new_state)
    return new_state


@router.post("/{state_id}/load_external_values", response_model=list[ExternalLoadRequest], summary="load_external_values", operation_id="load_external_values")
async def load_external_values_endpoint(state_id: int, db_session: AsyncSession = Depends(get_db), current_user: User = Depends(current_active_user)):
    state = await get_state(db_session, state_id, user_id=current_user.id)
    if not state:
        raise HTTPException(status_code=404, detail="State not found")

    stocks = (await db_session.execute(select(Stock).where(Stock.state_id == state_id))).scalars().all()
    params = (await db_session.execute(select(AuxiliaryVariable).where(AuxiliaryVariable.state_id == state_id))).scalars().all()

    targets = [(s, "stock") for s in stocks if s.data_source] + [(p, "parameter") for p in params if p.data_source]

    async def fetch(obj, kind: str) -> ExternalLoadRequest:
        cfg = obj.data_source
        url = cfg.get("url", "")
        json_path = cfg.get("json_path")
        raw_token = cfg.get("token")
        raw_api_key = cfg.get("api_key")
        api_key_param = cfg.get("api_key_param") or "api_key"
        token = decrypt_token(raw_token) if raw_token else None
        api_key = decrypt_token(raw_api_key) if raw_api_key else None
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        if api_key:
            sep = "&" if "?" in url else "?"
            url = f"{url}{sep}{api_key_param}={api_key}"
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.get(url, headers=headers)
                response.raise_for_status()
            if json_path:
                normalized_json_path = json_path if json_path.startswith("$") else f"$.{json_path}"
                matches = jsonpath_parse(normalized_json_path).find(response.json())
                if not matches:
                    raise ValueError(f"json_path '{normalized_json_path}' matched nothing")
                value = float(matches[0].value)
            else:
                value = float(response.text.strip())
            if kind == "stock":
                obj.initial_value = value
            else:
                obj.value = value
            return ExternalLoadRequest(name=obj.name, kind=kind, value=value, status="ok")
        except Exception as exc:
            return ExternalLoadRequest(name=obj.name, kind=kind, value=None, status="error", error=str(exc))

    results = await asyncio.gather(*[fetch(obj, kind) for obj, kind in targets])
    await db_session.commit()
    return list(results)
