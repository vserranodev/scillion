from pydantic import BaseModel, Field, ConfigDict
from datetime import datetime


class StockBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    initial_value: float = 0.0
    deviation: float = Field(default=0.35, ge=0.0, le=1.0)
    description: str | None = Field(default=None, max_length=1000)


class StockCreate(StockBase):
    state_id: int


class StockRead(BaseModel):
    id: int
    name: str
    created_at: datetime | None
    description: str | None
    initial_value: float
    deviation: float = 0.0
    state_id: int

    model_config = ConfigDict(from_attributes=True)


class StockUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    initial_value: float | None = None
    deviation: float | None = Field(default=None, ge=0.0, le=1.0)
