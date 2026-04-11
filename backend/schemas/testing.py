from pydantic import BaseModel, Field


class ScillionTestRequest(BaseModel):
    state_id: int
    steps: int = Field(default=24, ge=1, le=120)


class ScillionTestResponse(BaseModel):
    state_id: int
    steps: int
    embedding_shape: list[int]                      # [T+1, n_vars, D]
    variable_names: list[str]
    predicted_next_state: list[float]               # [n_vars] mode, real-world units
    mixture_weights: list[list[float]]              # [n_vars, n_components]
    mixture_means: list[list[float]]                # [n_vars, n_components] real-world units
    mixture_stds: list[list[float]]                 # [n_vars, n_components] real-world units
    dynamics_hessian_matrix: list[list[float]]      # [n_vars, n_vars]
    output_correlation_matrix: list[list[float]]    # [n_vars, n_vars]
    attention_weights: list[list[float]]            # [T, T]


class ScillionTrainRequest(BaseModel):
    state_id: int
    steps: int = Field(default=24, ge=1, le=120)
    epochs: int = Field(default=200, ge=10, le=2000)
    lr: float = Field(default=1e-3, gt=0.0, le=0.1)


class ScillionTrainResponse(BaseModel):
    state_id: int
    steps: int
    epochs: int
    embedding_shape: list[int]
    variable_names: list[str]
    losses: list[dict]
    final_loss: float
    predicted_next_state: list[float]               # [n_vars] mode, real-world units
    mixture_weights: list[list[float]]              # [n_vars, n_components]
    mixture_means: list[list[float]]                # [n_vars, n_components] real-world units
    mixture_stds: list[list[float]]                 # [n_vars, n_components] real-world units
    dynamics_hessian_matrix: list[list[float]]      # [n_vars, n_vars]
    output_correlation_matrix: list[list[float]]    # [n_vars, n_vars]
    model_weights: str                              # base64 state_dict


class ScillionPredictRequest(BaseModel):
    model_weights: str
    variable_names: list[str]
    input_vector: list[float]                       # [n_vars] current state values
    dynamics_hessian_matrix: list[list[float]]      # [n_vars, n_vars] from train response
    output_correlation_matrix: list[list[float]]    # [n_vars, n_vars] from train response


class ScillionPredictResponse(BaseModel):
    variable_names: list[str]
    predicted_next_state: list[float]               # [n_vars] mode, real-world units
    mixture_weights: list[list[float]]              # [n_vars, n_components]
    mixture_means: list[list[float]]                # [n_vars, n_components] real-world units
    mixture_stds: list[list[float]]                 # [n_vars, n_components] real-world units
