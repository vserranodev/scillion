from __future__ import annotations

from pydantic import BaseModel, Field

from schemas.parameter import ParameterKind
from schemas.simulation import ValueConstraints
from schemas.state import DataSourceConfig


class BlueprintParameter(BaseModel):
    name:        str = Field(min_length=1, max_length=120)
    kind:        ParameterKind
    description: str | None = None
    value:       float | list = 0.0
    deviation:   float | list | None = None
    operation:   str | None = Field(default=None, max_length=500)
    data_source: DataSourceConfig | list[DataSourceConfig] | None = None


class Blueprint(BaseModel):
    id:                  str
    name:                str = Field(min_length=1, max_length=120)
    description:         str | None = None
    category:            str = "general"
    dimensionality:      int | list[int] = Field(default=1)
    parameters:          list[BlueprintParameter] = Field(default_factory=list)
    constraints:         dict[str, ValueConstraints] | None = Field(
        default=None,
        description="Parameter constraints applied on every simulation run: {parameter_name: {min: float, max: float}}",
    )
    labels:              list[str] | list[list[str]] | None = None
    dimension_deviations: list[float] | None = None
    restricted:          bool = False
    inherit:             str | None = None


class BlueprintSummary(BaseModel):
    """Lightweight representation returned by the list endpoint."""
    id:              str
    name:            str
    description:     str | None
    category:        str
    parameter_count: int
    restricted:      bool = False
