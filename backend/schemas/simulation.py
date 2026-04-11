from datetime import datetime
from typing import Literal, TypeAlias
from pydantic import BaseModel, ConfigDict, Field

value_types: TypeAlias = float | list[float] | list[list[float]]

class SimulationCreate(BaseModel):
    state_id: int
    steps: int = Field(default=10, ge=1)
    dt: float = Field(default=1.0, gt=0)
    constraints: dict[str, dict[str, float]] | None = Field(
        default=None,
        description="Value constraints: {'Stock Name': {'min': 0, 'max': 1000000}}"
    )


class SimulationRead(BaseModel):
    id: int
    state_id: int
    steps: int
    dt: float
    status: str
    results: dict | None = None
    created_at: datetime | None = None
    finished_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class OptimizationCreate(BaseModel):
    state_id: int
    target_stock_id: int
    simulation_id: int | None = None
    steps: int = Field(default=12, ge=1)
    dt: float = Field(default=1.0, gt=0)
    mode: Literal["maximize", "minimize"] = "maximize"
    learning_rate: float = Field(default=0.01, gt=0)
    epochs: int = Field(default=20, ge=1)


class OptimizationRead(BaseModel):
    id: int
    state_id: int
    target_stock_id: int
    simulation_id: int | None
    steps: int
    dt: float
    mode: str
    learning_rate: float
    epochs: int
    status: str
    optimized_values: dict | None = None
    created_at: datetime | None = None
    finished_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class OptimizationParameterCreate(BaseModel):
    optimization_id: int
    optimization_parameter_id: int


class OptimizationParameterRead(BaseModel):
    id: int
    optimization_id: int
    optimization_parameter_id: int

    model_config = ConfigDict(from_attributes=True)

class SimulationExecutionRequest(BaseModel):
    state_id: int
    steps: int = Field(default=10, ge=1)
    dt: float = Field(default=1.0, gt=0)
    attach_graph: bool = Field(default=False)
    with_agent: bool = False
    agent_session_id: str | None = None
    constraints: dict[str, dict[str, float]] | None = Field(
        default=None,
        description="Value constraints: {'Stock Name': {'min': 0, 'max': 1000000}}"
    )
    train_net: bool = Field(
        default=False,
        description="If true, train a ScillionNet on the simulation embedding and save it as the state's predictive model."
    )
    train_epochs: int = Field(default=50, ge=1, le=100)


class SimulationExecutionResponse(BaseModel):
    state_id: int
    final_stocks: dict[str, value_types]
    history: dict[str, list[value_types]]
    gradients: dict[str, value_types]
    agent_suggestion: dict | None = None


class OptimizationExecutionRequest(BaseModel):
    state_id: int
    target_stock_id: int
    parameter_variable_ids: list[int] = Field(min_length=1)
    steps: int = Field(default=12, ge=1)
    dt: float = Field(default=1.0, gt=0)
    learning_rate: float = Field(default=0.01, gt=0)
    epochs: int = Field(default=20, ge=1)
    mode: Literal["maximize", "minimize"] = "maximize"
    with_agent: bool = False
    agent_session_id: str | None = None


class OptimizationExecutionResponse(BaseModel):
    state_id: int
    target_stock_id: int
    target_stock_name: str
    target_value: value_types
    optimized_parameters: dict[str, value_types]
    epoch_history: dict[str, list[value_types]]
    agent_suggestion: dict | None = None

