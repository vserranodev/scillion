import json
import logging
import math
from pathlib import Path
from typing import Optional

from sqlalchemy.ext.asyncio import AsyncSession

from models.crud.auxiliary_variable import (
    create_auxiliary_variable,
    create_auxiliary_variable_operand,
)
from models.crud.flow import create_flow, create_flow_operand
from models.crud.state import create_state
from models.crud.stock import create_stock
from schemas.auxiliary_variable import (
    AuxiliaryVariableCreate,
    AuxiliaryVariableOperandCreate,
)
from schemas.blueprint import Blueprint, BlueprintAuxiliaryVariable, BlueprintFlow, BlueprintStock
from schemas.flow import FlowCreate, FlowOperandCreate
from schemas.state import StateCreate
from schemas.stock import StockCreate

logger = logging.getLogger(__name__)

BLUEPRINTS_DIR = Path(__file__).parent.parent.parent / "blueprints"


class BlueprintMapper:
    """Maps between Blueprint templates (JSON) and model objects (State, Stock, etc.)"""

    @staticmethod
    def load_blueprint(blueprint_id: str) -> Optional[Blueprint]:
        """Load a blueprint from JSON file by ID, resolving inheritance if present."""
        path = BLUEPRINTS_DIR / f"{blueprint_id}.json"
        if not path.exists():
            return None
        try:
            with open(path) as f:
                data = json.load(f)
            if "inherit" in data:
                parent = BlueprintMapper.load_blueprint(data["inherit"])
                if parent is None:
                    raise ValueError(f"Parent blueprint '{data['inherit']}' not found")
                data = BlueprintMapper._merge(parent.model_dump(), data)
            return Blueprint.model_validate(data)
        except Exception as e:
            logger.error(f"Error loading blueprint {blueprint_id}: {e}")
            raise

    @staticmethod
    def _merge(parent: dict, child: dict) -> dict:
        """Merge a child blueprint dict on top of a parent, with child overriding by name."""
        merged = {**parent}
        for field in ["id", "name", "description", "category", "dimensionality", "labels", "deviation", "restricted"]:
            if field in child:
                merged[field] = child[field]
        for key in ["stocks", "auxiliary_variables", "flows"]:
            base = {item["name"]: item for item in parent.get(key, [])}
            base.update({item["name"]: item for item in child.get(key, [])})
            merged[key] = list(base.values())
        merged["constraints"] = {**parent.get("constraints", {}), **child.get("constraints", {})}
        merged.pop("inherit", None)
        return merged

    @staticmethod
    def load_all_blueprints() -> list[Blueprint]:
        """Load all blueprints from the blueprints directory"""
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

    @staticmethod
    async def execute_blueprint(
        db_session: AsyncSession,
        blueprint: Blueprint,
        user_id: int,
    ) -> dict:
        """
        Execute a blueprint to create a State with all its stocks, parameters, and flows.

        Returns a dict with creation metadata.
        """
        try:
            logger.info(f"[APPLY] Creating state from blueprint {blueprint.id}")

            # 1. Create state with dimensionality and deviation from blueprint
            dims = math.prod(blueprint.dimensionality) if isinstance(blueprint.dimensionality, list) else blueprint.dimensionality
            db_state = await create_state(
                db_session,
                StateCreate(
                    name=blueprint.name,
                    description=blueprint.description,
                    dimensionality=dims,
                    deviation=blueprint.deviation,
                    labels=blueprint.labels,
                    dimension_deviations=blueprint.dimension_deviations,
                ),
                user_id=user_id,
            )
            if blueprint.constraints:
                db_state.constraints = {
                    k: v.model_dump(exclude_none=True)
                    for k, v in blueprint.constraints.items()
                }

            # 2. Create stocks and maintain name->id mapping
            stock_name_map: dict[str, int] = {}
            for stock in blueprint.stocks:
                db_stock = await create_stock(
                    db_session,
                    StockCreate(
                        state_id=db_state.id,
                        name=stock.name,
                        initial_value=stock.initial_value,
                        initial_values=stock.initial_values,
                        deviation=stock.deviation,
                        description=stock.description,
                    ),
                    user_id=user_id,   
                )
                stock_name_map[stock.name] = db_stock.id

            # 3. Create auxiliary variables
            aux_name_map: dict[str, int] = {}
            for parameter in blueprint.auxiliary_variables:
                db_av = await create_auxiliary_variable(
                    db_session,
                    AuxiliaryVariableCreate(
                        state_id=db_state.id,
                        name=parameter.name,
                        value=parameter.value,
                        values=parameter.values,
                        deviation=parameter.deviation,
                        description=parameter.description,
                        operation=parameter.operation,
                    ),
                    user_id=user_id,
                )
                aux_name_map[parameter.name] = db_av.id

            # 3b. Create auxiliary variable operands
            for parameter in blueprint.auxiliary_variables:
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
                                auxiliary_variable_id=aux_name_map[parameter.name],
                                position=operand_spec.position,
                                operand_stock_id=operand_stock_id,
                                operand_auxiliary_variable_id=operand_aux_id,
                            ),
                            user_id=user_id,
                        )

            # 4. Create flows
            flow_name_map: dict[str, int] = {}
            for flow in blueprint.flows:
                db_flow = await create_flow(
                    db_session,
                    FlowCreate(
                        state_id=db_state.id,
                        stock_ids=[stock_name_map[flow.stock_name]],
                        name=flow.name,
                        operation=flow.operation,
                        description=flow.description,
                    ),
                    user_id=user_id,
                    skip_operation_validation=True,
                )
                flow_name_map[flow.name] = db_flow.id

            # 4b. Create flow operands
            for flow in blueprint.flows:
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
                                flow_id=flow_name_map[flow.name],
                                position=operand_spec.position,
                                operand_stock_id=operand_stock_id,
                                operand_auxiliary_variable_id=operand_aux_id,
                            ),
                            user_id=user_id,
                        )

            await db_session.commit()
            await db_session.refresh(db_state)

            return {
                "state_id": db_state.id,
                "state_name": db_state.name,
                "dimensionality": blueprint.dimensionality,
                "deviation": blueprint.deviation,
                "stocks_created": len(stock_name_map),
                "aux_variables_created": len(blueprint.auxiliary_variables),
                "flows_created": len(blueprint.flows),
                "constraints": {k: v.model_dump(exclude_none=True) for k, v in blueprint.constraints.items()} if blueprint.constraints else None,
            }
        except Exception as e:
            logger.error(f"[ERROR] Exception in execute_blueprint: {type(e).__name__}: {e}")
            raise
