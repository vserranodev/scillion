from pydantic import BaseModel, Field


class ScillionTrainRequest(BaseModel):
    state_id: int
    steps: int = Field(default=24, ge=1, le=120)
    epochs: int = Field(default=200, ge=10, le=2000)
    lr: float = Field(default=1e-3, gt=0.0, le=0.1)
    n_predict: int = Field(default=15, ge=1, le=100)


class ScillionTrainResponse(BaseModel):
    state_id: int
    steps: int
    epochs: int
    model: str
    embedding_shape: list[int]
    parameter_names: list[str]
    losses: list[dict]
    final_loss: float
    predicted_next_state: list[float]
    dynamics_jacobian_matrix: list[list[float]]
    model_weights: str


class ScillionPredictRequest(BaseModel):
    model_weights: str
    parameter_names: list[str]
    input_vector: list[float]
    dynamics_jacobian_matrix: list[list[float]]


class ScillionPredictResponse(BaseModel):
    parameter_names: list[str]
    model: str
    predicted_next_state: list[float]
