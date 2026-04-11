import logging

import torch
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from backend.authentication import current_active_user
from backend.database import get_db
from backend.embeddings import ScillionNet

from models.crud.predictive_model import (
    get_predictive_models_by_state,
    get_predictive_model_by_id,
)
from models.user import User

from schemas.playground import (
    PlaygroundModelRead,
    PlaygroundPredictRequest,
    PlaygroundPredictResponse,
    PlaygroundStepPrediction,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/playground", tags=["playground"])


@router.get(
    "/{state_id}",
    response_model=list[PlaygroundModelRead],
    summary="get_predictive_models",
    operation_id="get_predictive_models",
)
async def get_predictive_models(
    state_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_active_user),
):
    return await get_predictive_models_by_state(db, state_id, user.id)


@router.post(
    "/predict",
    response_model=PlaygroundPredictResponse,
    summary="predict_playground",
    operation_id="predict_playground",
)
async def predict_playground(
    request: PlaygroundPredictRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_active_user),
):
    db_object = await get_predictive_model_by_id(db, request.predictive_model_id, user.id)
    if not db_object:
        raise HTTPException(status_code=404, detail="Predictive model not found.")

    logger.info(f"[PREDICT] model_id={db_object.id}, n_vars={db_object.n_vars}, input_len={len(request.input_vector)}, n_steps={request.n_steps}")

    if len(request.input_vector) != db_object.n_vars:
        raise HTTPException(
            status_code=422,
            detail=f"input_vector length {len(request.input_vector)} must match n_vars {db_object.n_vars}",
        )

    network = ScillionNet.from_base64(
        db_object.model_weights,
        n_vars       = db_object.n_vars,
        n_components = db_object.n_components,
        n_heads      = db_object.n_heads,
        n_layers     = db_object.n_layers,
    )
    logger.info(f"[PREDICT] Network loaded from base64 — n_vars={network.n_vars}")

    step_predictions = network.predict_n_steps(
        input_vector              = torch.tensor(request.input_vector,                dtype=torch.float32),
        n_steps                   = request.n_steps,
        x_min                     = torch.tensor(db_object.x_min,                     dtype=torch.float32),
        x_range                   = torch.tensor(db_object.x_range,                   dtype=torch.float32),
        dynamics_hessian_matrix   = torch.tensor(db_object.dynamics_hessian_matrix,   dtype=torch.float32),
        output_correlation_matrix = torch.tensor(db_object.output_correlation_matrix, dtype=torch.float32),
        variable_bounds           = db_object.variable_bounds,
    )

    logger.info(f"[PREDICT] Done — {len(step_predictions)} steps returned")
    return PlaygroundPredictResponse(
        predictive_model_id = request.predictive_model_id,
        state_id            = db_object.state_id,
        variable_names      = db_object.variable_names,
        n_steps             = request.n_steps,
        sequence            = [PlaygroundStepPrediction(**s) for s in step_predictions],
    )
