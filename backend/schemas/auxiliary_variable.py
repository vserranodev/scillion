from datetime import datetime
from pydantic import BaseModel, Field, ConfigDict, model_validator

class AuxiliaryVariableCreate(BaseModel):
    state_id: int
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=255)
    value: float = 0.0
    operation: str | None = Field(default=None, min_length=1, max_length=255)

class AuxiliaryVariableRead(BaseModel):
    id: int
    state_id: int
    name: str
    description: str | None
    value: float
    operation: str | None
    created_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)

class AuxiliaryVariableUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=255)
    value: float | None = None
    operation: str | None = Field(default=None, min_length=1, max_length=255)


class AuxiliaryVariableOperandCreate(BaseModel):
    auxiliary_variable_id: int
    operand_auxiliary_variable_id: int | None = None
    operand_stock_id: int | None = None
    position: int = Field(ge=0)

    @model_validator(mode="after")
    def validate_single_operand(self):
        has_auxiliary_variable_operand = self.operand_auxiliary_variable_id is not None
        has_stock_operand = self.operand_stock_id is not None
        if has_auxiliary_variable_operand == has_stock_operand:
            raise ValueError(
                "Provide exactly one operand: operand_auxiliary_variable_id or operand_stock_id."
            )
        return self


class AuxiliaryVariableOperandRead(BaseModel):
    id: int
    auxiliary_variable_id: int
    operand_auxiliary_variable_id: int | None
    operand_stock_id: int | None
    position: int

    model_config = ConfigDict(from_attributes=True)


class AuxiliaryVariableOperandUpdate(BaseModel):
    operand_auxiliary_variable_id: int | None = None
    operand_stock_id: int | None = None
    position: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_single_operand(self):
        if self.operand_auxiliary_variable_id is None and self.operand_stock_id is None:
            return self
        if self.operand_auxiliary_variable_id is not None and self.operand_stock_id is not None:
            raise ValueError(
                "Only one operand is allowed: operand_auxiliary_variable_id or operand_stock_id."
            )
        return self

