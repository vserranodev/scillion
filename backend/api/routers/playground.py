import logging

import torch
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi.responses import Response
import json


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
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    return await get_predictive_models_by_state(db_session, state_id, current_user.id)


@router.post(
    "/predict",
    response_model=PlaygroundPredictResponse,
    summary="predict_playground",
    operation_id="predict_playground",
)
async def predict_playground(
    request: PlaygroundPredictRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await get_predictive_model_by_id(db_session, request.predictive_model_id, current_user.id)
    if not db_object:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Predictive model not found.")

    logger.info(f"[PREDICT] model_id={db_object.id}, n_vars={db_object.n_vars}, input_len={len(request.input_vector)}, n_steps={request.n_steps}")

    if len(request.input_vector) != db_object.n_vars:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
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
        delta_x_min               = torch.tensor(db_object.delta_x_min,               dtype=torch.float32),
        delta_x_range             = torch.tensor(db_object.delta_x_range,             dtype=torch.float32),
        dynamics_jacobian_matrix  = torch.tensor(db_object.dynamics_jacobian_matrix,  dtype=torch.float32),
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


@router.get(
    "/{model_id}/download",
    summary="download_predictive_model",
    operation_id="download_predictive_model",
)
async def download_predictive_model(
    model_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    db_object = await get_predictive_model_by_id(db_session, model_id, current_user.id)
    if not db_object:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Predictive model not found.")

    bundle = {
        "schema_version": 1,
        "model_weights":              db_object.model_weights,
        "variable_names":             db_object.variable_names,
        "variable_bounds":            db_object.variable_bounds,
        "n_vars":                     db_object.n_vars,
        "n_components":               db_object.n_components,
        "n_heads":                    db_object.n_heads,
        "n_layers":                   db_object.n_layers,
        "x_min":                      db_object.x_min,
        "x_range":                    db_object.x_range,
        "delta_x_min":                db_object.delta_x_min,
        "delta_x_range":              db_object.delta_x_range,
        "dynamics_jacobian_matrix":   db_object.dynamics_jacobian_matrix,
        "output_correlation_matrix":  db_object.output_correlation_matrix,
        "steps_trained_on":           db_object.steps_trained_on,
        "final_loss":                 db_object.final_loss,
        "epochs":                     db_object.epochs,
    }

    filename = f"scillion_state{db_object.state_id}_model{model_id}.json"
    logger.info(f"[DOWNLOAD] model_id={model_id}, state_id={db_object.state_id}")
    return Response(
        content=json.dumps(bundle, separators=(",", ":")),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
