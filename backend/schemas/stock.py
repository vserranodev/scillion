from pydantic import BaseModel, Field, ConfigDict, model_validator
from datetime import datetime
from schemas.state import DataSourceConfig


class StockBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    initial_value: float = 0.0
    initial_values: list[float] | None = None
    deviation: float = Field(default=0.35, ge=0.0, le=1.0)
    description: str | None = None


class StockCreate(StockBase):
    state_id: int


class StockRead(BaseModel):
    id: int
    name: str
    created_at: datetime | None
    description: str | None
    initial_value: float
    initial_values: list[float] | None = None
    deviation: float = 0.0
    state_id: int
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


class StockUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    initial_value: float | None = None
    initial_values: list[float] | None = None
    deviation: float | None = Field(default=None, ge=0.0, le=1.0)
    data_source: DataSourceConfig | list[DataSourceConfig] | None = None
