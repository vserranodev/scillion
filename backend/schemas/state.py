from datetime import datetime
from pydantic import BaseModel, Field, ConfigDict

class StateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=255)
    dimensionality: int = Field(default=1, ge=1)
    randomness: float = Field(default=0.0, ge=0.0, le=1.0)

class StateRead(BaseModel):
    id: int
    user_id: int
    name: str
    description: str | None
    dimensionality: int = 1
    randomness: float = 0.0
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

class StateUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=255)
    dimensionality: int | None = Field(default=None, ge=1)
    randomness: float | None = Field(default=None, ge=0.0, le=1.0)
