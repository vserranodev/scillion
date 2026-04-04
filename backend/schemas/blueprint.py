from __future__ import annotations

from pydantic import BaseModel, Field, model_validator

from schemas.auxiliary_variable import AuxiliaryVariableBase
from schemas.flow import FlowBase
from schemas.stock import StockBase


class BlueprintStock(StockBase):
    key: str


class BlueprintAuxiliaryVariable(AuxiliaryVariableBase):
    key: str
    operands: list[BlueprintOperand] = Field(default_factory=list)


class BlueprintOperand(BaseModel):
    position: int = Field(ge=0)
    stock_name: str | None = None
    aux_name: str | None = None

    @model_validator(mode="after")
    def validate_single_reference(self) -> "BlueprintOperand":
        if (self.stock_name is None) == (self.aux_name is None):
            raise ValueError("Provide exactly one of: stock_name or aux_name.")
        return self


class BlueprintFlow(FlowBase):
    key: str
    stock_key: str          # symbolic ref — resolved to stock_id at apply time
    operands: list[BlueprintOperand] = Field(default_factory=list)  # deprecated: LEGACY


class Blueprint(BaseModel):
    id: str
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    category: str = "general"
    stocks: list[BlueprintStock] = Field(default_factory=list)
    auxiliary_variables: list[BlueprintAuxiliaryVariable] = Field(default_factory=list)
    flows: list[BlueprintFlow] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_references(self) -> "Blueprint":
        stock_keys = {s.key for s in self.stocks}
        stock_names = {s.name for s in self.stocks}
        aux_keys = {a.key for a in self.auxiliary_variables}
        aux_names = {a.name for a in self.auxiliary_variables}

        # Validate flow operands
        for flow in self.flows:
            if flow.stock_key not in stock_keys:
                raise ValueError(
                    f"Flow '{flow.key}' references unknown stock_key '{flow.stock_key}'."
                )
            for op in flow.operands:
                if op.stock_name and op.stock_name not in stock_names:
                    raise ValueError(
                        f"Operand in flow '{flow.key}' references unknown stock_name '{op.stock_name}'."
                    )
                if op.aux_name and op.aux_name not in aux_names:
                    raise ValueError(
                        f"Operand in flow '{flow.key}' references unknown aux_name '{op.aux_name}'."
                    )

        # Validate auxiliary variable operands
        for aux in self.auxiliary_variables:
            for op in aux.operands:
                if op.stock_name and op.stock_name not in stock_names:
                    raise ValueError(
                        f"Operand in auxiliary variable '{aux.key}' references unknown stock_name '{op.stock_name}'."
                    )
                if op.aux_name and op.aux_name not in aux_names:
                    raise ValueError(
                        f"Operand in auxiliary variable '{aux.key}' references unknown aux_name '{op.aux_name}'."
                    )

        return self


class BlueprintSummary(BaseModel):
    """Lightweight representation returned by the list endpoint."""
    id: str
    name: str
    description: str | None
    category: str
    stock_count: int
    aux_variable_count: int
    flow_count: int
