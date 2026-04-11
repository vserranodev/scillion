import logging

import torch
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.authentication import current_active_user
from backend.database import get_db
from backend.embeddings import ScillionNet, TrainingResult
from models.user import User
from schemas.testing import (
    ScillionTestRequest,
    ScillionTestResponse,
    ScillionTrainRequest,
    ScillionTrainResponse,
    ScillionPredictRequest,
    ScillionPredictResponse,
)
from api.routers.simulation import _build_state_from_db

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/testing", tags=["testing"])


def _guard(user: User) -> None:
    if not user.is_superuser:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized for testing playground.",
        )


@router.post(
    "/scillion",
    response_model=ScillionTestResponse,
    summary="run_scillion_test",
    operation_id="run_scillion_test",
)
async def run_scillion_test(
    request: ScillionTestRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_active_user),
):
    _guard(user)

    simulation_state, _, _ = await _build_state_from_db(db, request.state_id, user.id)
    history, embedding = simulation_state.simulate(steps=request.steps, embed=True)

    network = ScillionNet.from_embedding(embedding)
    network.eval()
    with torch.no_grad():
        (
            prediction,
            mixture_weights,
            mixture_means,
            mixture_stds,
            dynamics_hessian_matrix,
            output_correlation_matrix,
            attention_weights,
        ) = network(embedding.tensor)

    return ScillionTestResponse(
        state_id=request.state_id,
        steps=request.steps,
        embedding_shape=list(embedding.tensor.shape),
        variable_names=embedding.variable_names,
        predicted_next_state=prediction.tolist(),
        mixture_weights=mixture_weights.tolist(),
        mixture_means=mixture_means.tolist(),
        mixture_stds=mixture_stds.tolist(),
        dynamics_hessian_matrix=dynamics_hessian_matrix.tolist(),
        output_correlation_matrix=output_correlation_matrix.tolist(),
        attention_weights=attention_weights.tolist(),
    )


@router.post(
    "/train",
    response_model=ScillionTrainResponse,
    summary="train_scillion",
    operation_id="train_scillion",
)
async def train_scillion(
    request: ScillionTrainRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(current_active_user),
):
    _guard(user)

    simulation_state, _, _ = await _build_state_from_db(db, request.state_id, user.id)
    history, embedding = simulation_state.simulate(steps=request.steps, embed=True)

    network = ScillionNet.from_embedding(embedding)
    result: TrainingResult = network.train_on_embedding(embedding, epochs=request.epochs, lr=request.lr)

    network.eval()
    with torch.no_grad():
        (
            prediction,
            mixture_weights,
            mixture_means,
            mixture_stds,
            _,
            _,
            _,
        ) = network(
            embedding.tensor,
            dynamics_hessian_matrix   = result.dynamics_hessian_matrix,
            output_correlation_matrix = result.output_correlation_matrix,
        )

    return ScillionTrainResponse(
        state_id=request.state_id,
        steps=request.steps,
        epochs=request.epochs,
        embedding_shape=list(embedding.tensor.shape),
        variable_names=embedding.variable_names,
        losses=result.training_log,
        final_loss=result.training_log[-1]["loss"],
        predicted_next_state=prediction.tolist(),
        mixture_weights=mixture_weights.tolist(),
        mixture_means=mixture_means.tolist(),
        mixture_stds=mixture_stds.tolist(),
        dynamics_hessian_matrix=result.dynamics_hessian_matrix.tolist(),
        output_correlation_matrix=result.output_correlation_matrix.tolist(),
        model_weights=network.to_base64(),
    )


@router.post(
    "/predict",
    response_model=ScillionPredictResponse,
    summary="predict_scillion",
    operation_id="predict_scillion",
)
async def predict_scillion(
    request: ScillionPredictRequest,
    user: User = Depends(current_active_user),
):
    _guard(user)

    n_vars = len(request.variable_names)
    if len(request.input_vector) != n_vars:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"input_vector length {len(request.input_vector)} must match n_vars {n_vars}",
        )

    network = ScillionNet.from_base64(request.model_weights, n_vars=n_vars)
    dynamics_hessian_matrix   = torch.tensor(request.dynamics_hessian_matrix,   dtype=torch.float32)
    output_correlation_matrix = torch.tensor(request.output_correlation_matrix, dtype=torch.float32)

    # Minimal [2, n_vars, 1] embedding — two steps minimum for causal mask
    input_values      = torch.tensor(request.input_vector, dtype=torch.float32)
    minimal_embedding = input_values.unsqueeze(0).unsqueeze(-1).expand(2, -1, 1).clone()

    network.eval()
    with torch.no_grad():
        (
            prediction,
            mixture_weights,
            mixture_means,
            mixture_stds,
            _,
            _,
            _,
        ) = network(
            minimal_embedding,
            dynamics_hessian_matrix=dynamics_hessian_matrix,
            output_correlation_matrix=output_correlation_matrix,
        )

    return ScillionPredictResponse(
        variable_names=request.variable_names,
        predicted_next_state=prediction.tolist(),
        mixture_weights=mixture_weights.tolist(),
        mixture_means=mixture_means.tolist(),
        mixture_stds=mixture_stds.tolist(),
    )
