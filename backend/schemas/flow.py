from datetime import datetime
from typing import Union
from pydantic import BaseModel, Field, ConfigDict, model_validator


class FlowBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    operation: str = Field(min_length=1, max_length=1000)
    description: str | None = Field(default=None, max_length=1000)


class FlowCreate(FlowBase):
    state_id: int
    stock_ids: list[int]


class FlowRead(BaseModel):
    id: int
    state_id: int
    stock_ids: list[int] = []
    name: str
    description: str | None
    operation: str
    created_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class FlowUpdate(BaseModel):
    stock_ids: list[int] | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    operation: str | None = Field(default=None, min_length=1, max_length=1000)


class OperandBase(BaseModel):
    """Shared reference fields for flow and auxiliary variable operands."""
    position: int = Field(ge=0)
    operand_stock_id: Union[int, str] | None = None
    operand_auxiliary_variable_id: Union[int, str] | None = None

    @model_validator(mode="after")
    def validate_single_operand(self):
        has_stock = self.operand_stock_id is not None
        has_aux = self.operand_auxiliary_variable_id is not None
        if has_stock == has_aux:
            raise ValueError(
                "Provide exactly one operand: operand_stock_id or operand_auxiliary_variable_id."
            )
        return self


class FlowOperandCreate(OperandBase):
    flow_id: Union[int, str]

class FlowOperandRead(BaseModel):
    id: int
    flow_id: int
    operand_auxiliary_variable_id: int | None
    operand_stock_id: int | None
    position: int

    model_config = ConfigDict(from_attributes=True)


class OperandUpdate(BaseModel):
    """Shared update schema for flow and auxiliary variable operands."""
    operand_stock_id: int | None = None
    operand_auxiliary_variable_id: int | None = None
    position: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_single_operand(self):
        if self.operand_auxiliary_variable_id is None and self.operand_stock_id is None:
            return self
        if self.operand_auxiliary_variable_id is not None and self.operand_stock_id is not None:
            raise ValueError("Only one operand is allowed: operand_stock_id or operand_auxiliary_variable_id.")
        return self

