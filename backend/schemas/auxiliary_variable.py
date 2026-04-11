from datetime import datetime
from pydantic import BaseModel, Field, ConfigDict

from schemas.flow import OperandBase, OperandUpdate


class AuxiliaryVariableBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    value: float = 0.0
    deviation: float = Field(default=0.35, ge=0.0, le=1.0)
    operation: str | None = Field(default=None, min_length=1, max_length=1000)
    description: str | None = Field(default=None, max_length=1000)


class AuxiliaryVariableCreate(AuxiliaryVariableBase):
    state_id: int


class AuxiliaryVariableRead(BaseModel):
    id: int
    state_id: int
    name: str
    description: str | None
    value: float
    deviation: float = 0.0
    operation: str | None
    created_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class AuxiliaryVariableUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    value: float | None = None
    deviation: float | None = Field(default=None, ge=0.0, le=1.0)
    operation: str | None = Field(default=None, min_length=1, max_length=1000)


class AuxiliaryVariableOperandCreate(OperandBase):
    auxiliary_variable_id: int


class AuxiliaryVariableOperandRead(BaseModel):
    id: int
    auxiliary_variable_id: int
    operand_auxiliary_variable_id: int | None
    operand_stock_id: int | None
    position: int

    model_config = ConfigDict(from_attributes=True)


# Alias so routers/cruds can import by the expected name
AuxiliaryVariableOperandUpdate = OperandUpdate
