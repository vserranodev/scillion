import json
import logging
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.authentication import current_active_user
from backend.database import get_db
from models.crud.auxiliary_variable import create_auxiliary_variable, create_auxiliary_variable_operand
from models.crud.flow import create_flow, create_flow_operand
from models.crud.state import create_state
from models.crud.stock import create_stock
from models.user import User
from schemas.auxiliary_variable import AuxiliaryVariableCreate, AuxiliaryVariableOperandCreate
from schemas.blueprint import Blueprint, BlueprintSummary
from schemas.flow import FlowCreate, FlowOperandCreate
from schemas.state import StateCreate
from schemas.stock import StockCreate

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/blueprints", tags=["blueprints"])

BLUEPRINTS_DIR = Path(__file__).parent.parent.parent / "blueprints"


def _load_blueprints() -> list[Blueprint]:
    blueprints = []
    for path in sorted(BLUEPRINTS_DIR.glob("*.json")):
        try:
            with open(path) as f:
                data = json.load(f)
            blueprints.append(Blueprint.model_validate(data))
            logger.info(f"[BLUEPRINTS] Loaded {path.name}")
        except Exception as e:
            logger.error(f"[BLUEPRINTS] Failed to load {path.name}: {e}")
    return blueprints


def _load_blueprint(blueprint_id: str) -> Blueprint | None:
    path = BLUEPRINTS_DIR / f"{blueprint_id}.json"
    if not path.exists():
        return None
    try:
        with open(path) as f:
            data = json.load(f)
        return Blueprint.model_validate(data)
    except Exception as e:
        logger.error(f"Error loading blueprint {blueprint_id}: {e}")
        raise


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
    try:
        print(f"[APPLY] Loading blueprint {blueprint_id}", flush=True)
        bp = _load_blueprint(blueprint_id)
        if bp is None:
            raise HTTPException(status_code=404, detail=f"Blueprint '{blueprint_id}' not found")

        print(f"[APPLY] Creating state", flush=True)
        db_state = await create_state(
            db_session,
            StateCreate(name=bp.name, description=bp.description),
            user_id=current_user.id,
        )

        # 2. Create stocks
        stock_id_map: dict[str, int] = {}
        stock_name_map: dict[str, int] = {}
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
            stock_name_map[s.name] = db_stock.id

        # 3. Create auxiliary variables
        aux_id_map: dict[str, int] = {}
        aux_name_map: dict[str, int] = {}
        for parameter in bp.auxiliary_variables:
            db_av = await create_auxiliary_variable(
                db_session,
                AuxiliaryVariableCreate(
                    state_id=db_state.id,
                    name=parameter.name,
                    value=parameter.value,
                    description=parameter.description,
                    operation=parameter.operation,
                ),
                user_id=current_user.id,
            )
            aux_id_map[parameter.key] = db_av.id
            aux_name_map[parameter.name] = db_av.id

        # 3b. Create auxiliary variable operands
        for parameter in bp.auxiliary_variables:
            if parameter.operands:
                for operand_spec in parameter.operands:
                    operand_stock_id = None
                    operand_aux_id = None
                    if operand_spec.stock_name:
                        operand_stock_id = stock_name_map.get(operand_spec.stock_name)
                    if operand_spec.aux_name:
                        operand_aux_id = aux_name_map.get(operand_spec.aux_name)
                    await create_auxiliary_variable_operand(
                        db_session,
                        AuxiliaryVariableOperandCreate(
                            auxiliary_variable_id=aux_id_map[parameter.key],
                            position=operand_spec.position,
                            operand_stock_id=operand_stock_id,
                            operand_auxiliary_variable_id=operand_aux_id,
                        ),
                        user_id=current_user.id,
                    )

        # 4. Create flows
        flow_id_map: dict[str, int] = {}
        for flow in bp.flows:
            db_flow = await create_flow(
                db_session,
                FlowCreate(
                    state_id=db_state.id,
                    stock_ids=[stock_id_map[flow.stock_key]],
                    name=flow.name,
                    operation=flow.operation,
                    description=flow.description,
                ),
                user_id=current_user.id,
                skip_operation_validation=True,
            )
            flow_id_map[flow.key] = db_flow.id

        # 4b. Create flow operands
        for flow in bp.flows:
            if flow.operands:
                for operand_spec in flow.operands:
                    operand_stock_id = None
                    operand_aux_id = None
                    if operand_spec.stock_name:
                        operand_stock_id = stock_name_map.get(operand_spec.stock_name)
                    if operand_spec.aux_name:
                        operand_aux_id = aux_name_map.get(operand_spec.aux_name)
                    await create_flow_operand(
                        db_session,
                        FlowOperandCreate(
                            flow_id=flow_id_map[flow.key],
                            position=operand_spec.position,
                            operand_stock_id=operand_stock_id,
                            operand_auxiliary_variable_id=operand_aux_id,
                        ),
                        user_id=current_user.id,
                    )

        await db_session.commit()
        await db_session.refresh(db_state)

        return {
            "state_id": db_state.id,
            "state_name": db_state.name,
            "stocks_created": len(stock_id_map),
            "aux_variables_created": len(bp.auxiliary_variables),
            "flows_created": len(bp.flows),
        }
    except Exception as e:
        print(f"[ERROR] Exception in apply_blueprint: {type(e).__name__}: {e}", flush=True)
        import traceback
        traceback.print_exc()
        raise
