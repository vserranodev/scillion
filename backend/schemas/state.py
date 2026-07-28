from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field, ConfigDict
from schemas.simulation import ValueConstraints

class StateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    dimensionality: int | list[int] = Field(default=1)
    labels: list[str] | list[list[str]] | None = None
    axis_labels: list[str] | None = None
    dimension_deviations: list[float] | None = None

class StateRead(BaseModel):
    id: int
    user_id: int
    name: str
    description: str | None
    dimensionality: int | list[int] = 1
    constraints: dict[str, ValueConstraints] | None = None
    labels: list[str] | list[list[str]] | None = None
    axis_labels: list[str] | None = None
    dimension_deviations: list[float] | None = None
    created_at: datetime
    last_opened_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)

class StateUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    dimensionality: int | list[int] | None = Field(default=None)
    constraints: dict[str, ValueConstraints] | None = None
    labels: list[str] | list[list[str]] | None = None
    axis_labels: list[str] | None = None
    dimension_deviations: list[float] | None = None


class DataSourceConfig(BaseModel):
    url: str
    token: str | None = None
    api_key: str | None = None
    api_key_param: str | None = None
    json_path: str | None = None
    dimension_index: int | None = None
    headers: dict[str, str] | None = None
    refresh: bool = False  # when true, re-fetched at the start of every operation step (live source)
    last_synced: str | None = None  # ISO timestamp of the last successful fetch — stamped on sync



class ExternalLoadRequest(BaseModel):
    name: str
    kind: str
    value: Optional[float]
    status: Literal["ok", "error"]
    error: Optional[str] = None
    dimension_index: int | None = None


class DataSourceTestRequest(BaseModel):
    url: str
    token: str | None = None
    api_key: str | None = None
    api_key_param: str | None = None
    json_path: str | None = None
    headers: dict[str, str] | None = None


class DataSourceTestResult(BaseModel):
    status_code: int
    content_type: str
    raw_body: str
    parsed_json: dict | list | None = None
    extracted_value: float | None = None
    extraction_error: str | None = None
