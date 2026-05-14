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
    AuxiliaryVariable as engine_auxiliary_variable,
    Flow as engine_flow,
    State as engine_state,
    Stock as engine_stock,
    display_value,
)
from backend.embeddings import Serrana, TrainingResult
from models.user import User
from schemas.auxiliary_variable import AuxiliaryVariableRead
from schemas.flow import FlowRead
from schemas.simulation import SimulationExecutionResponse
from schemas.stock import StockRead
from schemas.testing import (
    ScillionTrainRequest,
    ScillionTrainResponse,
    ScillionPredictRequest,
    ScillionPredictResponse,
)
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
    stocks_by_name: dict[str, engine_stock] = {
        s.name: engine_stock(name=s.name, value=s.initial_value, flows=[])
        for s in blueprint.stocks
    }

    vars_by_name: dict[str, engine_auxiliary_variable] = {}
    av_by_name = {a.name: a for a in blueprint.auxiliary_variables}
    pending = set(av_by_name.keys())

    while pending:
        built = False
        for name in list(pending):
            av = av_by_name[name]
            if av.operation is None:
                vars_by_name[name] = engine_auxiliary_variable(
                    name=av.name, operands=[av.value], operation=None
                )
                pending.remove(name)
                built = True
                continue

            sorted_ops = sorted(av.operands, key=lambda o: o.position)
            operand_objs, deps_ok = [], True
            for op in sorted_ops:
                if op.stock_name:
                    s = stocks_by_name.get(op.stock_name)
                    if s is None:
                        raise ValueError(f"Aux '{name}' references unknown stock '{op.stock_name}'")
                    operand_objs.append(s)
                else:
                    dep = vars_by_name.get(op.aux_name)
                    if dep is None:
                        deps_ok = False
                        break
                    operand_objs.append(dep)

            if not deps_ok:
                continue

            vars_by_name[name] = engine_auxiliary_variable(
                name=av.name,
                operands=operand_objs,
                operation=_wrap_named_operation(av.operation, operand_objs),
            )
            pending.remove(name)
            built = True

        if not built:
            raise ValueError(f"Circular dependency or missing operands: {pending}")

    for flow in blueprint.flows:
        sorted_ops = sorted(flow.operands, key=lambda o: o.position)
        operand_objs = []
        for op in sorted_ops:
            operand_objs.append(
                stocks_by_name[op.stock_name] if op.stock_name else vars_by_name[op.aux_name]
            )
        eng_flow = engine_flow(
            name=flow.name,
            operation=_wrap_named_operation(flow.operation, operand_objs),
            operands=operand_objs,
        )
        stocks_by_name[flow.stock_name].flows.append(eng_flow)

    deviations: dict[str, float] = {s.name: s.deviation for s in blueprint.stocks}
    deviations.update(
        {a.name: a.deviation for a in blueprint.auxiliary_variables if a.operation is None}
    )

    sim_state = engine_state(
        stocks=list(stocks_by_name.values()),
        auxiliary_variables=list(vars_by_name.values()),
        dimensionality=dimensionality,
        deviations=deviations,
    )
    return sim_state, stocks_by_name, vars_by_name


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
        sim_state, stocks_by_name, _ = _build_state_from_blueprint(bp, dimensionality)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        history = sim_state.simulate(steps=steps, dt=dt)
    except Exception as exc:
        logger.error(f"Demo simulation failed for '{blueprint_id}': {exc}", exc_info=True)
        raise HTTPException(status_code=500, detail="Simulation failed") from exc

    return SimulationExecutionResponse(
        state_id=0,
        stocks={n: display_value(s.value.value) for n, s in stocks_by_name.items()},
        history=history,
        gradients={},
        gradient_matrix={},
    )


class BlueprintStructureResponse(BaseModel):
    stocks: list[StockRead]
    parameters: list[AuxiliaryVariableRead]
    flows: list[FlowRead]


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

    stock_id_map = {s.name: i + 1 for i, s in enumerate(bp.stocks)}

    stocks = [
        StockRead(
            id=stock_id_map[s.name], state_id=0, name=s.name,
            initial_value=s.initial_value, deviation=s.deviation,
            description=s.description, created_at=None,
        )
        for s in bp.stocks
    ]
    parameters = [
        AuxiliaryVariableRead(
            id=1000 + i, state_id=0, name=a.name,
            value=a.value, deviation=a.deviation,
            operation=a.operation, description=a.description, created_at=None,
        )
        for i, a in enumerate(bp.auxiliary_variables)
    ]
    flows = [
        FlowRead(
            id=i + 1, state_id=0, name=f.name,
            operation=f.operation, description=f.description, created_at=None,
            stock_ids=[stock_id_map[f.stock_name]],
        )
        for i, f in enumerate(bp.flows)
    ]
    return BlueprintStructureResponse(stocks=stocks, parameters=parameters, flows=flows)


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
    network = Serrana(n_vars=embedding.n_vars)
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
        variable_names           = embedding.variable_names,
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

    n_vars = len(request.variable_names)
    if len(request.input_vector) != n_vars:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"input_vector length {len(request.input_vector)} must match n_vars {n_vars}",
        )

    network = Serrana.from_base64(request.model_weights, n_vars=n_vars)
    input_values = torch.tensor(request.input_vector, dtype=torch.float32)
    preds = network.predict_n_steps(
        input_vector = input_values,
        n_steps      = 1,
        x_range      = network.x_std,
    )

    return ScillionPredictResponse(
        variable_names       = request.variable_names,
        model                = "serrana",
        predicted_next_state = preds[0]["prediction"],
    )
