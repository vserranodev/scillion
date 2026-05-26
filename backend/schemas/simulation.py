from datetime import datetime
from typing import Literal, TypeAlias
from pydantic import BaseModel, ConfigDict, Field, model_validator


class TimeConfig(BaseModel):
    start_time: datetime
    timestep_unit: Literal["hour", "day", "week", "month", "quarter", "year"]
    delta_t: int = Field(default=1, ge=1)

value_types: TypeAlias = float | list[float] | list[list[float]]


class ValueConstraints(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    variable_type: Literal["stock", "parameter"] | None = Field(
        default=None,
        description="Whether the target is a stock or a parameter. Omit to apply to whichever matches by name.",
    )
    min: float | None = Field(default=None, description="Lower bound (inclusive).")
    max: float | None = Field(default=None, description="Upper bound (inclusive).")

    @model_validator(mode="after")
    def validate_bounds(self) -> "ValueConstraints":
        if self.min is not None and self.max is not None and self.min > self.max:
            raise ValueError(f"min ({self.min}) must be <= max ({self.max})")
        return self

    def model_dump(self, **kwargs):
        kwargs.setdefault("exclude_none", True)
        return super().model_dump(**kwargs)


class SimulationCreate(BaseModel):
    state_id: int
    steps: int = Field(default=10, ge=1)
    dt: float = Field(default=1.0, gt=0)
    time_config: TimeConfig | None = None
    name: str | None = None
    constraints: dict[str, ValueConstraints] | None = Field(
        default=None,
        description="Per-variable bounds applied during simulation: {'variable_name': {'min': 0, 'max': 1000}}"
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
    time_config: TimeConfig | None = None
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
    current_step: int = 0
    time_config: TimeConfig | None = None
    created_at: datetime | None = None
    finished_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class CheckpointItem(BaseModel):
    """Single checkpoint entry for the timeline panel."""
    id: int
    state_id: int
    state_name: str
    name: str | None = None
    steps: int
    status: str
    current_step: int = 0
    kind: str  # "operation" | "simulation" | "notification"
    time_config: TimeConfig | None = None
    notification_data: dict | None = None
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
    name: str | None = None
    steps: int = Field(default=10, ge=1)
    dt: float = Field(default=1.0, gt=0)
    attach_graph: bool = Field(default=False)
    with_agent: bool = False
    time_config: TimeConfig | None = Field(default=None, description="When set, schedules execution at start_time instead of running immediately.")
    save: bool = Field(default=True, description="Persist the simulation to the database. Pass false for ephemeral runs (e.g. model comparison).")
    constraints: dict[str, ValueConstraints] | None = Field(
        default=None,
        description="Per-variable bounds applied during simulation: {'variable_name': {'min': 0, 'max': 1000}}"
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
    stocks: dict[str, value_types]
    parameters: dict[str, value_types] = Field(default_factory=dict)
    history: dict[str, list[value_types]]
    gradients: dict[str, value_types]
    gradient_matrix: dict[str, dict[str, float]] = Field(default_factory=dict)
    agent_suggestion: dict | None = None
    constraints: dict[str, ValueConstraints] | None = None
    scheduled_at: str | None = None
    labels: list[str] | list[list[str]] | None = None


class BulkSimulationRequest(BaseModel):
    state_ids: list[int] = Field(min_length=2, max_length=5)
    steps: int = Field(default=10, ge=1)
    dt: float = Field(default=1.0, gt=0)
    constraints: dict[int, dict[str, ValueConstraints]] | None = Field(
        default=None,
        description="Per-state constraints keyed by state_id: {state_id: {'variable_name': {'min': 0, 'max': 1000}}}",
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

