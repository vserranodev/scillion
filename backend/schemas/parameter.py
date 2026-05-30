from enum import Enum
from datetime import datetime
from pydantic import BaseModel, Field, ConfigDict
from schemas.state import DataSourceConfig


class ParameterKind(str, Enum):
    stateful  = "stateful"
    stateless = "stateless"


class ParameterCreate(BaseModel):
    state_id:    int | None = None
    name:        str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    kind:        ParameterKind
    value:       float | list = 0.0
    deviation:   float | list | None = None
    operation:     str | None = Field(default=None, max_length=500)
    data_source: DataSourceConfig | list[DataSourceConfig] | None = None


class ParameterRead(BaseModel):
    id:          int
    state_id:    int
    name:        str
    description: str | None
    kind:        ParameterKind
    value:       float | list
    deviation:   float | list | None
    operation:     str | None
    data_source: DataSourceConfig | list[DataSourceConfig] | None
    created_at:  datetime

    model_config = ConfigDict(from_attributes=True)


class ParameterUpdate(BaseModel):
    name:        str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    value:       float | list | None = None
    deviation:   float | list | None = None
    operation:     str | None = None
    data_source: DataSourceConfig | list[DataSourceConfig] | None = None
    # kind is NOT updatable — create a new parameter if the kind must change
