import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.authentication import current_active_user
from backend.database import get_db
from models.crud.auxiliary_variable import (
    create_auxiliary_variable,
    create_auxiliary_variable_operand,
)
from models.crud.flow import create_flow, create_flow_operand
from models.crud.state import create_state
from models.crud.stock import create_stock
from models.user import User
from schemas.auxiliary_variable import AuxiliaryVariableCreate
from schemas.blueprint import Blueprint, BlueprintSummary
from schemas.flow import FlowCreate, FlowOperandCreate
from schemas.state import StateCreate
from schemas.stock import StockCreate

router = APIRouter(prefix="/blueprints", tags=["blueprints"])

BLUEPRINTS_DIR = Path(__file__).parent.parent.parent / "blueprints"


def _load_blueprints() -> list[Blueprint]:
    blueprints = []
    for path in sorted(BLUEPRINTS_DIR.glob("*.json")):
        try:
            with open(path) as f:
                data = json.load(f)
            blueprints.append(Blueprint.model_validate(data))
        except Exception:
            pass
    return blueprints


def _load_blueprint(blueprint_id: str) -> Blueprint | None:
    path = BLUEPRINTS_DIR / f"{blueprint_id}.json"
    if not path.exists():
        return None
    with open(path) as f:
        return Blueprint.model_validate(json.load(f))


@router.get("", summary="list_blueprints", operation_id="list_blueprints")
async def list_blueprints() -> list[BlueprintSummary]:
    return [
        BlueprintSummary(
            id=bp.id,
            name=bp.name,
            description=bp.description,
            category=bp.category,
            stock_count=len(bp.stocks),
            aux_variable_count=len(bp.auxiliary_variables),
            flow_count=len(bp.flows),
        )
        for bp in _load_blueprints()
    ]


@router.post(
    "/{blueprint_id}/apply",
    status_code=status.HTTP_201_CREATED,
    summary="apply_blueprint",
    operation_id="apply_blueprint",
)
async def apply_blueprint(
    blueprint_id: str,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    bp = _load_blueprint(blueprint_id)
    if bp is None:
        raise HTTPException(status_code=404, detail=f"Blueprint '{blueprint_id}' not found")

    # 1. Create the state
    db_state = await create_state(
        db_session,
        StateCreate(name=bp.name, description=bp.description),
        user_id=current_user.id,
    )

    # 2. Create stocks — track key → db id
    stock_id_map: dict[str, int] = {}
    for s in bp.stocks:
        db_stock = await create_stock(
            db_session,
            StockCreate(
                state_id=db_state.id,
                name=s.name,
                initial_value=s.initial_value,
                description=s.description,
            ),
            user_id=current_user.id,
        )
        stock_id_map[s.key] = db_stock.id

    # 3. Create auxiliary variables — track key → db id
    aux_id_map: dict[str, int] = {}
    for av in bp.auxiliary_variables:
        db_av = await create_auxiliary_variable(
            db_session,
            AuxiliaryVariableCreate(
                state_id=db_state.id,
                name=av.name,
                value=av.value,
                description=av.description,
                operation=av.operation,
            ),
            user_id=current_user.id,
        )
        aux_id_map[av.key] = db_av.id

    # 4. Create flows + their operands
    for fl in bp.flows:
        db_flow = await create_flow(
            db_session,
            FlowCreate(
                state_id=db_state.id,
                stock_id=stock_id_map[fl.stock_key],
                name=fl.name,
                operation=fl.operation,
                description=fl.description,
            ),
            user_id=current_user.id,
        )
        for op in fl.operands:
            await create_flow_operand(
                db_session,
                FlowOperandCreate(
                    flow_id=db_flow.id,
                    position=op.position,
                    operand_stock_id=stock_id_map[op.stock_key] if op.stock_key else None,
                    operand_auxiliary_variable_id=aux_id_map[op.aux_key] if op.aux_key else None,
                ),
                user_id=current_user.id,
            )

    await db_session.commit()
    await db_session.refresh(db_state)

    return {
        "state_id": db_state.id,
        "state_name": db_state.name,
        "stocks_created": len(stock_id_map),
        "aux_variables_created": len(aux_id_map),
        "flows_created": len(bp.flows),
    }
