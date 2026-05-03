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
    bulk_simulation_id: int | None = None
    name: str | None = None
    steps: int
    dt: float
    status: str
    results: dict | None = None
    created_at: datetime | None = None
    finished_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class SimulationSummary(BaseModel):
    """Lightweight list response — excludes the results/history payload."""
    id: int
    state_id: int
    bulk_simulation_id: int | None = None
    name: str | None = None
    steps: int
    dt: float
    status: str
    created_at: datetime | None = None
    finished_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class SimulationUpdate(BaseModel):
    name: str | None = None


class OptimizationCreate(BaseModel):
    state_id: int
    target_stock_id: int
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
    save: bool = Field(default=True, description="Persist the simulation to the database. Pass false for ephemeral runs (e.g. model comparison).")
    constraints: dict[str, dict[str, float]] | None = Field(
        default=None,
        description="Value constraints: {'Stock Name': {'min': 0, 'max': 1000000}}"
    )
    stock_overrides: dict[int, float] | None = Field(
        default=None,
        description="Temporary initial_value overrides keyed by stock DB id. Not persisted."
    )
    param_overrides: dict[int, float] | None = Field(
        default=None,
        description="Temporary value overrides keyed by auxiliary_variable DB id. Not persisted."
    )


class SimulationExecutionResponse(BaseModel):
    state_id: int
    final_stocks: dict[str, value_types]
    history: dict[str, list[value_types]]
    gradients: dict[str, value_types]
    # gradient_matrix[stock_name][var_name] = ∂(final_stock_T)/∂(var), scalar float
    gradient_matrix: dict[str, dict[str, float]] = Field(default_factory=dict)
    agent_suggestion: dict | None = None
    # Persisted so predictive models trained on this run can clip predictions to the
    # same bounds the simulation enforced. None means the run had no constraints.
    constraints: dict[str, dict[str, float]] | None = None


class BulkSimulationRequest(BaseModel):
    state_ids: list[int] = Field(min_length=2, max_length=5)
    steps: int = Field(default=10, ge=1)
    dt: float = Field(default=1.0, gt=0)
    constraints: dict[int, dict[str, dict[str, float]]] | None = Field(
        default=None,
        description="Per-state constraints keyed by state_id: {state_id: {'Stock Name': {'min': 0, 'max': 1000}}}",
    )


class BulkSimulationResponse(BaseModel):
    bulk_simulation_id: int | None = None
    simulation_ids: list[int] | None = None  # parallel to runs; only populated by GET /bulk-group/{id}
    runs: list[SimulationExecutionResponse]
    state_names: dict[int, str]
    errors: dict[int, str] | None = None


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


class OptimizationExecutionResponse(BaseModel):
    state_id: int
    target_stock_id: int
    target_stock_name: str
    target_value: value_types
    optimized_parameters: dict[str, value_types]
    epoch_history: dict[str, list[value_types]]
    agent_suggestion: dict | None = None

