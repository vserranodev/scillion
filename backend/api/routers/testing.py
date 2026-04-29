import logging
import math

import torch
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.authentication import current_active_user
from backend.config import settings
from backend.database import get_db
from backend.embeddings import Serrana, TrainingResult
from models.user import User
from schemas.testing import (
    ScillionTrainRequest,
    ScillionTrainResponse,
    ScillionPredictRequest,
    ScillionPredictResponse,
)
from api.routers.simulation import _build_state_from_db

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/testing", tags=["testing"])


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
