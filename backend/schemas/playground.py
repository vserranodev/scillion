from datetime import datetime
from pydantic import BaseModel, Field


class PredictiveModelCreate(BaseModel):
    """Internal schema — carries all data produced by training to be persisted."""
    name:                      str
    model_weights:             str
    dynamics_jacobian_matrix:  list[list[float]]
    output_correlation_matrix: list[list[float]]
    x_min:                     list[float]
    x_range:                   list[float]
    delta_x_min:               list[float]
    delta_x_range:             list[float]
    variable_names:            list[str]
    n_vars:                    int
    n_components:              int
    n_heads:                   int
    n_layers:                  int
    steps_trained_on:          int
    epochs:                    int
    lr:                        float
    final_loss:                float
    # Constraints used during the training simulation run — [[min|None, max|None]] per variable
    variable_bounds:           list[list[float | None]] | None = None


class PlaygroundModelRead(BaseModel):
    id:               int
    state_id:         int
    name:             str
    variable_names:   list[str]
    n_vars:           int
    n_components:     int
    steps_trained_on: int
    epochs:           int
    lr:               float
    final_loss:       float
    trained_at:       datetime


class PlaygroundStepPrediction(BaseModel):
    step:            int
    prediction:      list[float]               # [n_vars] mode, real-world units
    mixture_weights: list[list[float]]         # [n_vars, n_components]
    mixture_means:   list[list[float]]         # [n_vars, n_components] real units
    mixture_stds:    list[list[float]]         # [n_vars, n_components] real units


class PlaygroundPredictRequest(BaseModel):
    predictive_model_id: int
    input_vector:        list[float]           # [n_vars] current real-world values
    n_steps:             int = Field(default=12, ge=1, le=100)


class PlaygroundPredictResponse(BaseModel):
    predictive_model_id: int
    state_id:            int
    variable_names:      list[str]
    n_steps:             int
    sequence:            list[PlaygroundStepPrediction]
