"""
Shared state-building helpers used by both the HTTP simulation router and the
Celery task runner. No FastAPI / fastapi_users / pysindy dependencies here.
"""
import math
import re
import logging

import numpy as np
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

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


def _parse_operation_referenced_names(operation: str, known_names: set[str]) -> list[str]:
    """Return all parameter names from known_names that appear as whole words in operation.
    Sorts by length descending to avoid matching shorter names inside longer ones.
    """
    referenced = []
    for name in sorted(known_names, key=len, reverse=True):
        pattern = r"(?<![a-zA-Z0-9_])" + re.escape(name) + r"(?![a-zA-Z0-9_])"
        if re.search(pattern, operation):
            referenced.append(name)
    return referenced


def _normalize_operation(operation: str) -> str:
    """Replace all Unicode non-standard whitespace (e.g. U+00A0 non-breaking space) with ASCII space."""
    return re.sub(r"[^\S ]", " ", operation).strip()


def _wrap_named_operation(operation: str, operands: list):
    name_map = {operand.name: operand for operand in operands}
    operand_names = list(name_map.keys())
    normalized_operation = _normalize_operation(operation)
    name_to_placeholder = {}
    for index, name in sorted(enumerate(operand_names), key=lambda entry: len(entry[1]), reverse=True):
        placeholder = f"v{index}"
        name_to_placeholder[name] = placeholder
        pattern = r"(?<![a-zA-Z0-9_])" + re.escape(name) + r"(?![a-zA-Z0-9_])"
        normalized_operation = re.sub(pattern, placeholder, normalized_operation)

    def operation_with_named_operands(*args):
        # Backend-agnostic path: the caller passes operand values positionally and
        # they already match the placeholders v0, v1, ... (same order as operands),
        # so this works for NumPy Elements or torch tensors alike.
        if args:
            scope = {f"v{index}": args[index] for index in range(len(args))}
        else:
            # Closure fallback: read the captured operand objects' current values.
            scope = {
                placeholder: (name_map[name].value if hasattr(name_map[name], "value") else name_map[name])
                for name, placeholder in name_to_placeholder.items()
            }
        try:
            return eval(normalized_operation, {"__builtins__": {}}, scope)
        except Exception as exc:
            logger.error(f"Operation evaluation failed for '{normalized_operation}': {exc}", exc_info=True)
            raise

    return operation_with_named_operands


async def _load_state_with_parameters(db_session: AsyncSession, state_id: int, user_id: int):
    result = await db_session.execute(
        select(state_model)
        .where(state_model.id == state_id, state_model.user_id == user_id)
        .options(selectinload(state_model.parameters))
    )
    return result.scalar_one_or_none()


async def build_state_from_db(db_session: AsyncSession, state_id: int, user_id: int):
    """
    Load a State from the DB and build the runtime engine objects.
    Returns (simulation_state, stateful_parameters_by_id, stateless_parameters_by_id).
    Raises ValueError if not found or cannot be assembled.
    """
    from backend.engine import (
        Stateless as engine_stateless,
        Stateful as engine_stateful,
        State as engine_state,
    )

    db_state = await _load_state_with_parameters(db_session, state_id, user_id=user_id)
    if not db_state:
        raise ValueError(f"State {state_id} not found for user {user_id}")

    try:
        all_parameters = db_state.parameters
        known_parameter_names = {parameter.name for parameter in all_parameters}

        # Guard: every identifier in an operation must resolve to a defined parameter — otherwise the
        # engine hits a NameError at eval time. Surface it as a clear, user-facing error up front
        # instead of a silent failure buried in a traceback. Allow the same reserved names (math
        # functions, dt/t/step, pi/e) and keywords that create/update-time validation allows.
        from models.crud.parameter import RESERVED_PARAMETER_NAMES
        _allowed_non_params = RESERVED_PARAMETER_NAMES | {"True", "False", "None", "and", "or", "not", "if", "else"}
        dangling_references: dict[str, list[str]] = {}
        for parameter in all_parameters:
            if not parameter.operation:
                continue
            identifiers = set(re.findall(r"\b[a-zA-Z_][a-zA-Z0-9_]*\b", parameter.operation))
            missing = identifiers - known_parameter_names - _allowed_non_params
            if missing:
                dangling_references[parameter.name] = sorted(missing)
        if dangling_references:
            detail = "; ".join(f"'{name}' → {', '.join(refs)}" for name, refs in dangling_references.items())
            raise ValueError(
                f"Model has operation(s) referencing undefined parameter(s): {detail}. "
                f"Create those parameters or fix the operation(s)."
            )

        stateful_db_parameters = [parameter for parameter in all_parameters if parameter.kind == "stateful"]
        stateless_db_parameters = [parameter for parameter in all_parameters if parameter.kind == "stateless"]

        # Step 1: Build stateful engine objects first (operation set later after stateless are built)
        stateful_engine_by_id: dict = {}
        stateful_engine_by_name: dict = {}
        for db_parameter in stateful_db_parameters:
            parameter_value = db_parameter.value
            engine_parameter = engine_stateful(name=db_parameter.name, value=parameter_value)
            if isinstance(parameter_value, list):
                engine_parameter.initial_values = parameter_value
            stateful_engine_by_id[db_parameter.id] = engine_parameter
            stateful_engine_by_name[db_parameter.name] = engine_parameter

        # Step 2: Build stateless engine objects in topological order
        # (stateless parameters may reference other stateless OR stateful parameters)
        stateless_engine_by_id: dict = {}
        stateless_engine_by_name: dict = {}
        stateless_db_by_id = {parameter.id: parameter for parameter in stateless_db_parameters}
        pending_parameter_ids = set(stateless_db_by_id.keys())

        while pending_parameter_ids:
            progress_made = False
            for parameter_id in list(pending_parameter_ids):
                db_parameter = stateless_db_by_id[parameter_id]

                if db_parameter.operation is None:
                    # Constant parameter — no operand dependencies
                    parameter_value = db_parameter.value
                    engine_value = parameter_value[0] if isinstance(parameter_value, list) and len(parameter_value) == 1 else (parameter_value if not isinstance(parameter_value, list) else parameter_value[0])
                    engine_parameter = engine_stateless(
                        name=db_parameter.name,
                        operands=[engine_value],
                        operation=None,
                    )
                    if isinstance(parameter_value, list):
                        engine_parameter.values = parameter_value
                    stateless_engine_by_id[parameter_id] = engine_parameter
                    stateless_engine_by_name[db_parameter.name] = engine_parameter
                    pending_parameter_ids.remove(parameter_id)
                    progress_made = True
                    continue

                # Computed parameter — resolve operands from formula
                referenced_names = _parse_operation_referenced_names(db_parameter.operation, known_parameter_names)
                resolved_operands = []
                all_operands_available = True

                for referenced_name in referenced_names:
                    if referenced_name in stateless_engine_by_name:
                        resolved_operands.append(stateless_engine_by_name[referenced_name])
                    elif referenced_name in stateful_engine_by_name:
                        resolved_operands.append(stateful_engine_by_name[referenced_name])
                    else:
                        all_operands_available = False
                        break

                if not all_operands_available:
                    continue

                engine_parameter = engine_stateless(
                    name=db_parameter.name,
                    operands=resolved_operands,
                    operation=_wrap_named_operation(db_parameter.operation, resolved_operands),
                )
                stateless_engine_by_id[parameter_id] = engine_parameter
                stateless_engine_by_name[db_parameter.name] = engine_parameter
                pending_parameter_ids.remove(parameter_id)
                progress_made = True

            if not progress_made:
                unresolved_names = [stateless_db_by_id[parameter_id].name for parameter_id in pending_parameter_ids]
                raise ValueError(f"Circular dependency detected among stateless parameters: {unresolved_names}")

        # Step 3: Set operations on stateful parameters now that all stateless are built
        all_engine_by_name = {**stateful_engine_by_name, **stateless_engine_by_name}
        for db_parameter in stateful_db_parameters:
            if db_parameter.operation:
                referenced_names = _parse_operation_referenced_names(db_parameter.operation, set(all_engine_by_name.keys()))
                resolved_operands = [all_engine_by_name[name] for name in referenced_names if name in all_engine_by_name]
                engine_parameter = stateful_engine_by_id[db_parameter.id]
                engine_parameter.operation = _wrap_named_operation(db_parameter.operation, resolved_operands)
                engine_parameter.operands = resolved_operands

        deviations = {
            parameter.name: parameter.deviation
            for parameter in all_parameters
            if parameter.deviation is not None
        }

        simulation_state = engine_state(
            stateful_parameters=list(stateful_engine_by_id.values()),
            stateless_parameters=list(stateless_engine_by_id.values()),
            dimensionality=math.prod(db_state.dimensionality) if isinstance(db_state.dimensionality, list) else (db_state.dimensionality or 1),
            deviations=deviations,
            labels=db_state.labels,
            dimension_deviations=db_state.dimension_deviations,
        )
        return simulation_state, stateful_engine_by_id, stateless_engine_by_id

    except ValueError:
        raise
    except Exception as exc:
        logger.error(f"Failed to build state from db: {exc}", exc_info=True)
        raise ValueError(f"Unable to build state model from db: {exc}") from exc
