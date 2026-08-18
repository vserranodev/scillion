import logging
import math

import torch
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from services.authentication.authentication import current_active_user
from services.blueprints.blueprints import BlueprintMapper
from backend.config import settings
from backend.database import get_db
from backend.engine import (
    Stateless as engine_stateless_parameter,
    State as engine_state,
    Stateful as engine_stateful_parameter,
    display_value,
)
from backend.scillion_net import ScillionNet, TrainingResult
from models.user import User
from schemas.parameter import ParameterRead
from schemas.simulation import SimulationExecutionResponse
from schemas.testing import (
    ScillionTrainRequest,
    ScillionTrainResponse,
    ScillionPredictRequest,
    ScillionPredictResponse,
)
from models.crud.operations_parsing.operations import referenced_names
from services.state_builder import build_state_from_db as _build_state_from_db_service, _wrap_named_operation

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/demo", tags=["demo"])


async def _build_state_from_db(db_session, state_id, user_id):
    try:
        return await _build_state_from_db_service(db_session, state_id, user_id)
    except ValueError as exc:
        msg = str(exc)
        if "not found" in msg.lower():
            raise HTTPException(status_code=404, detail=msg) from exc
        raise HTTPException(status_code=400, detail=msg) from exc


def _build_state_from_blueprint(blueprint, dimensionality: int = 10):
    """Build engine State from a Blueprint — mirrors state_builder.py but works on Blueprint objects."""
    known_parameter_names = {parameter.name for parameter in blueprint.parameters}

    stateful_bp_parameters = [p for p in blueprint.parameters if p.kind.value == "stateful"]
    stateless_bp_parameters = [p for p in blueprint.parameters if p.kind.value == "stateless"]

    # Build stateful engine objects first (no operation yet)
    stateful_by_name: dict[str, engine_stateful_parameter] = {}
    for bp_parameter in stateful_bp_parameters:
        engine_parameter = engine_stateful_parameter(name=bp_parameter.name, value=bp_parameter.value)
        stateful_by_name[bp_parameter.name] = engine_parameter

    # Build stateless engine objects in topological order
    # Uses the same word-boundary operation parsing as state_builder.py
    stateless_by_name: dict[str, engine_stateless_parameter] = {}
    stateless_bp_by_name = {p.name: p for p in stateless_bp_parameters}
    pending = set(stateless_bp_by_name.keys())

    while pending:
        progress_made = False
        for name in list(pending):
            bp_parameter = stateless_bp_by_name[name]

            if bp_parameter.operation is None:
                engine_value = bp_parameter.value if not isinstance(bp_parameter.value, list) else (bp_parameter.value[0] if bp_parameter.value else 0)
                stateless_by_name[name] = engine_stateless_parameter(
                    name=bp_parameter.name, operands=[engine_value], operation=None
                )
                pending.remove(name)
                progress_made = True
                continue

            referenced_names = referenced_names(bp_parameter.operation, known_parameter_names - {name})
            all_engine_by_name = {**stateful_by_name, **stateless_by_name}

            if any(ref not in all_engine_by_name for ref in referenced_names):
                continue  # not all dependencies built yet

            resolved_operands = [all_engine_by_name[ref] for ref in referenced_names]
            stateless_by_name[name] = engine_stateless_parameter(
                name=bp_parameter.name,
                operands=resolved_operands,
                operation=_wrap_named_operation(bp_parameter.operation, resolved_operands) if resolved_operands else None,
            )
            pending.remove(name)
            progress_made = True

        if not progress_made:
            raise ValueError(f"Circular dependency or missing operands in blueprint: {pending}")

    # Set operations on stateful parameters
    all_by_name = {**stateful_by_name, **stateless_by_name}
    for bp_parameter in stateful_bp_parameters:
        if bp_parameter.operation:
            referenced_names = referenced_names(bp_parameter.operation, set(all_by_name.keys()) - {bp_parameter.name})
            resolved_operands = [all_by_name[ref] for ref in referenced_names if ref in all_by_name]
            engine_parameter = stateful_by_name[bp_parameter.name]
            engine_parameter.operation = _wrap_named_operation(bp_parameter.operation, resolved_operands)
            engine_parameter.operands = resolved_operands

    deviations: dict = {p.name: p.deviation for p in blueprint.parameters if p.deviation is not None}

    sim_state = engine_state(
        stateful_parameters=list(stateful_by_name.values()),
        stateless_parameters=list(stateless_by_name.values()),
        dimensionality=dimensionality,
        deviations=deviations,
    )
    return sim_state, stateful_by_name, stateless_by_name


@router.get(
    "/simulate/{blueprint_id}",
    response_model=SimulationExecutionResponse,
    summary="demo_simulate",
    operation_id="demo_simulate",
)
async def demo_simulate(
    blueprint_id: str,
    steps: int = Query(default=20, ge=1, le=60),
    dt: float = Query(default=1.0, gt=0),
    dimensionality: int = Query(default=20, ge=1, le=50),
):
    bp = BlueprintMapper.load_blueprint(blueprint_id)
    if bp is None:
        raise HTTPException(status_code=404, detail=f"Blueprint '{blueprint_id}' not found")

    try:
        sim_state, stateful_by_name, _ = _build_state_from_blueprint(bp, dimensionality)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        history = sim_state.simulate(steps=steps, dt=dt)
    except Exception as exc:
        logger.error(f"Demo simulation failed for '{blueprint_id}': {exc}", exc_info=True)
        raise HTTPException(status_code=500, detail="Simulation failed") from exc

    return SimulationExecutionResponse(
        state_id=0,
        parameters={name: display_value(stateful.value.value) for name, stateful in stateful_by_name.items()},
        history=history,
        gradients={},
        gradient_matrix={},
    )


class BlueprintStructureResponse(BaseModel):
    parameters: list[ParameterRead]


@router.get(
    "/blueprint/{blueprint_id}",
    response_model=BlueprintStructureResponse,
    summary="demo_blueprint",
    operation_id="demo_blueprint",
)
async def demo_blueprint(blueprint_id: str):
    bp = BlueprintMapper.load_blueprint(blueprint_id)
    if bp is None:
        raise HTTPException(status_code=404, detail=f"Blueprint '{blueprint_id}' not found")

    from datetime import datetime
    parameters = [
        ParameterRead(
            id=index + 1,
            state_id=0,
            name=bp_parameter.name,
            description=bp_parameter.description,
            kind=bp_parameter.kind,
            value=bp_parameter.value,
            deviation=bp_parameter.deviation,
            operation=bp_parameter.operation,
            data_source=None,
            created_at=datetime.utcnow(),
        )
        for index, bp_parameter in enumerate(bp.parameters)
    ]
    return BlueprintStructureResponse(parameters=parameters)


def _guard(user: User) -> None:
    if user.is_superuser:
        return
    if settings.SUPERUSER_EMAIL and user.email == settings.SUPERUSER_EMAIL:
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Not authorized for testing playground.",
    )

@router.post(
    "/train",
    response_model=ScillionTrainResponse,
    summary="train_scillion",
    operation_id="train_scillion",
)
async def train_scillion(
    request: ScillionTrainRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    _guard(current_user)

    simulation_state, _, _ = await _build_state_from_db(db_session, request.state_id, current_user.id)
    _, embedding = simulation_state.simulate(steps=request.steps, embed=True)

    logger.info(f"[TRAIN] ScillionNet — n_vars={embedding.n_vars}")
    network = ScillionNet(n_vars=embedding.n_vars)
    result: TrainingResult = network.fit(embedding)

    last_raw = embedding.tensor[-1, :, 0]   # [n_vars] last training step modal value
    preds = network.predict_n_steps(
        input_vector = last_raw,
        n_steps      = 1,
        x_range      = result.rms_scale,
    )
    prediction = preds[0]["prediction"]

    raw_loss   = result.training_log[0]["loss"]
    final_loss = raw_loss if math.isfinite(raw_loss) else 0.0

    def _safe(t: torch.Tensor) -> list:
        return torch.nan_to_num(t, nan=0.0, posinf=0.0, neginf=0.0).tolist()

    return ScillionTrainResponse(
        state_id                 = request.state_id,
        steps                    = request.steps,
        epochs                   = request.epochs,
        model                    = "serrana",
        embedding_shape          = list(embedding.tensor.shape),
        parameter_names           = embedding.parameter_names,
        losses                   = [{"epoch": e["epoch"], "loss": e["loss"] if math.isfinite(e["loss"]) else 0.0} for e in result.training_log],
        final_loss               = final_loss,
        predicted_next_state     = prediction,
        dynamics_jacobian_matrix = _safe(result.dynamics_jacobian_matrix),
        model_weights            = network.to_base64(),
    )


@router.post(
    "/predict",
    response_model=ScillionPredictResponse,
    summary="predict_scillion",
    operation_id="predict_scillion",
)
async def predict(
    request: ScillionPredictRequest,
    current_user: User = Depends(current_active_user),
):
    _guard(current_user)

    n_vars = len(request.parameter_names)
    if len(request.input_vector) != n_vars:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"input_vector length {len(request.input_vector)} must match n_vars {n_vars}",
        )

    network = ScillionNet.from_base64(request.model_weights, n_vars=n_vars)
    input_values = torch.tensor(request.input_vector, dtype=torch.float32)
    preds = network.predict_n_steps(
        input_vector = input_values,
        n_steps      = 1,
        x_range      = network.x_std,
    )

    return ScillionPredictResponse(
        parameter_names       = request.parameter_names,
        model                = "serrana",
        predicted_next_state = preds[0]["prediction"],
    )
