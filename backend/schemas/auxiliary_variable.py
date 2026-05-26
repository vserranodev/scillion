from datetime import datetime
from pydantic import BaseModel, Field, ConfigDict, model_validator

from schemas.flow import OperandBase, OperandUpdate
from schemas.state import ExternalLoadRequest as _ExternalLoadRequest, DataSourceConfig


class AuxiliaryVariableBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    value: float = 0.0
    values: list[float] | None = None
    deviation: float = Field(default=0.35, ge=0.0, le=1.0)
    operation: str | None = Field(default=None, min_length=1, max_length=1000)
    description: str | None = None


class AuxiliaryVariableCreate(AuxiliaryVariableBase):
    state_id: int


class AuxiliaryVariableRead(BaseModel):
    id: int
    state_id: int
    name: str
    description: str | None
    value: float
    values: list[float] | None = None
    deviation: float = 0.0
    operation: str | None
    created_at: datetime | None = None
    data_source: DataSourceConfig | list[DataSourceConfig] | None = None

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode="after")
    def strip_secrets(self):
        if isinstance(self.data_source, list):
            for source in self.data_source:
                source.token = None
                source.api_key = None
        elif self.data_source:
            self.data_source.token = None
            self.data_source.api_key = None
        return self


class AuxiliaryVariableUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    value: float | None = None
    values: list[float] | None = None
    deviation: float | None = Field(default=None, ge=0.0, le=1.0)
    operation: str | None = Field(default=None, min_length=1, max_length=1000)
    data_source: DataSourceConfig | list[DataSourceConfig] | None = None


class AuxiliaryVariableOperandCreate(OperandBase):
    auxiliary_variable_id: int


class AuxiliaryVariableOperandRead(BaseModel):
    id: int
    auxiliary_variable_id: int
    operand_auxiliary_variable_id: int | None
    operand_stock_id: int | None
    position: int

    model_config = ConfigDict(from_attributes=True)


class ExternalLoadRequest(_ExternalLoadRequest):
    """Load external API values over http request"""
    pass


# Alias so routers/cruds can import by the expected name
AuxiliaryVariableOperandUpdate = OperandUpdate


# {
#   "url": "https://www.statbureau.org/calculate-inflation-rate-for-country?country=united-states&start=2025/3/1&end=2026/3/1",
#   "json_path": "",
#   "transform": "divide_100"
# }