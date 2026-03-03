from typing import Literal
from pydantic import BaseModel, Field

class SimulateRequest_schema(BaseModel):
    state_id: int
    steps: int = Field(default=12, ge=1)
    dt: float = Field(default=1.0, gt=0)
    target_stock_id: int


class SimulateResponse_schema(BaseModel):
    state_id: int
    target_stock_id: int
    target_stock_name: str
    target_value: float
    final_stocks: dict[str, float]
    gradients: dict[str, float]


class OptimizeRequest_schema(BaseModel):
    state_id: int
    target_stock_id: int
    parameter_variable_ids: list[int] = Field(min_length=1)
    steps: int = Field(default=12, ge=1)
    learning_rate: float = Field(default=0.01, gt=0)
    epochs: int = Field(default=20, ge=1)
    mode: Literal["maximize", "minimize"] = "maximize"


class OptimizeResponse_schema(BaseModel):
    state_id: int
    target_stock_id: int
    target_stock_name: str
    target_value: float
    optimized_parameters: dict[str, float]
