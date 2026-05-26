"""
Shared state-building helpers used by both the HTTP simulation router and the
Celery task runner.  No FastAPI / fastapi_users / pysindy dependencies here.
"""
import math
import re
import logging

import numpy as np
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from models.auxiliary_variable import AuxiliaryVariable as auxiliary_variable_model
from models.flow import Flow as flow_model
from models.state import State as state_model

logger = logging.getLogger(__name__)


def display_value(value):
    """Serialise an engine value to float or list — numpy only, no engine import."""
    if value is None:
        return 0.0
    array = np.asarray(value, dtype=np.float64)
    array = np.where(np.isfinite(array), array, 0.0)
    if array.size == 1:
        return float(array.reshape(-1)[0])
    return array.tolist()


def _wrap_named_operation(formula: str, operands: list):
    name_map = {obj.name: obj for obj in operands}
    var_names = list(name_map.keys())
    normalized = formula
    name_to_placeholder = {}
    for idx, name in sorted(enumerate(var_names), key=lambda x: len(x[1]), reverse=True):
        placeholder = f"v{idx}"
        name_to_placeholder[name] = placeholder
        pattern = r'(?<![a-zA-Z0-9_])' + re.escape(name) + r'(?![a-zA-Z0-9_])'
        normalized = re.sub(pattern, placeholder, normalized)

    def operation_with_names(*_):
        scope = {ph: (name_map[n].value if hasattr(name_map[n], 'value') else name_map[n])
                 for n, ph in name_to_placeholder.items()}
        try:
            return eval(normalized, {"__builtins__": {}}, scope)
        except Exception as e:
            logger.error(f"Formula evaluation failed for '{normalized}': {e}", exc_info=True)
            raise

    return operation_with_names


async def _load_state_graph(db_session: AsyncSession, state_id: int, user_id: int):
    result = await db_session.execute(
        select(state_model)
        .where(state_model.id == state_id, state_model.user_id == user_id)
        .options(
            selectinload(state_model.auxiliary_variables).selectinload(
                auxiliary_variable_model.output_operand_links
            ),
            selectinload(state_model.stocks),
            selectinload(state_model.flows).selectinload(flow_model.operands),
            selectinload(state_model.flows).selectinload(flow_model.targets),
        )
    )
    return result.scalar_one_or_none()


async def build_state_from_db(db_session: AsyncSession, state_id: int, user_id: int):
    """
    Load a State from the DB and build the runtime engine objects.
    Returns (simulation_state, stocks_by_id, variables_by_id).
    Raises ValueError if not found or cannot be assembled.
    """
    # Engine imports are lazy so this module never triggers pysindy at import time.
    from backend.engine import (
        AuxiliaryVariable as engine_auxiliary_variable,
        Flow as engine_flow,
        State as engine_state,
        Stock as engine_stock,
    )

    db_state = await _load_state_graph(db_session, state_id, user_id=user_id)
    if not db_state:
        raise ValueError(f"State {state_id} not found for user {user_id}")

    try:
        stocks_by_id: dict = {}
        for s in db_state.stocks:
            eng = engine_stock(name=s.name, value=s.initial_value, flows=[])
            if s.initial_values:
                eng.initial_values = s.initial_values
            stocks_by_id[s.id] = eng

        variables_by_id: dict = {}
        db_vars_by_id = {v.id: v for v in db_state.auxiliary_variables}
        pending = set(db_vars_by_id.keys())

        while pending:
            built = False
            for vid in list(pending):
                db_var = db_vars_by_id[vid]
                if db_var.operation is None:
                    eng_var = engine_auxiliary_variable(
                        name=db_var.name, operands=[db_var.value], operation=None,
                    )
                    if db_var.values:
                        eng_var.values = db_var.values
                    variables_by_id[vid] = eng_var
                    pending.remove(vid)
                    built = True
                    continue

                ordered_links = sorted(db_var.output_operand_links, key=lambda x: x.position)
                operands, resolved = [], True
                for link in ordered_links:
                    if link.operand_auxiliary_variable_id is not None:
                        dep = variables_by_id.get(link.operand_auxiliary_variable_id)
                        if dep is None:
                            resolved = False
                            break
                        operands.append(dep)
                    elif link.operand_stock_id is not None:
                        s = stocks_by_id.get(link.operand_stock_id)
                        if s is None:
                            raise ValueError(f"Operand stock {link.operand_stock_id} not found")
                        operands.append(s)
                if not resolved:
                    continue

                variables_by_id[vid] = engine_auxiliary_variable(
                    name=db_var.name,
                    operands=operands,
                    operation=_wrap_named_operation(db_var.operation, operands),
                )
                pending.remove(vid)
                built = True

            if not built:
                unresolved = ", ".join(str(x) for x in sorted(pending))
                raise ValueError(f"Circular or missing operand dependencies for: {unresolved}")

        for db_flow in db_state.flows:
            flow_operands = []
            for op in sorted(db_flow.operands, key=lambda x: x.position):
                if op.operand_auxiliary_variable_id is not None:
                    flow_operands.append(variables_by_id[op.operand_auxiliary_variable_id])
                elif op.operand_stock_id is not None:
                    flow_operands.append(stocks_by_id[op.operand_stock_id])
            sim_flow = engine_flow(
                name=db_flow.name,
                operation=_wrap_named_operation(db_flow.operation, flow_operands),
                operands=flow_operands,
            )
            for target in db_flow.targets:
                stocks_by_id[target.stock_id].flows.append(sim_flow)

        deviations = {s.name: s.deviation for s in db_state.stocks}
        deviations.update({
            a.name: a.deviation for a in db_state.auxiliary_variables if a.operation is None
        })

        simulation_state = engine_state(
            stocks=list(stocks_by_id.values()),
            auxiliary_variables=list(variables_by_id.values()),
            dimensionality=math.prod(db_state.dimensionality) if isinstance(db_state.dimensionality, list) else (db_state.dimensionality or 1),
            deviations=deviations,
            labels=db_state.labels,
            dimension_deviations=db_state.dimension_deviations,
        )
        return simulation_state, stocks_by_id, variables_by_id

    except ValueError:
        raise
    except Exception as exc:
        logger.error(f"Failed to build state from db: {exc}", exc_info=True)
        raise ValueError(f"Unable to build state model from db: {exc}") from exc
