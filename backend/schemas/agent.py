from __future__ import annotations

from typing import Any, Dict, List, Literal

from pydantic import BaseModel, Field, model_validator


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ToolCall(BaseModel):
    id: str
    name: str
    args: Dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Simulation / analysis
# ---------------------------------------------------------------------------

class SimulationContext(BaseModel):
    stocks: dict[str, float]
    optimization_history: dict[str, list[float]] = Field(default_factory=dict)
    stock_value: float
    source: Literal["simulate", "optimize", "patterns"] = "optimize"


class AgentSuggestion(BaseModel):
    status: Literal["ok", "warning", "critical"]
    findings: list[str]
    actions: list[str]
    confidence: float = Field(ge=0.0, le=1.0)


# ---------------------------------------------------------------------------
# Tool execution
# ---------------------------------------------------------------------------

class AgentToolResult(BaseModel):
    tool_name: str
    status: Literal["ok", "error"]
    payload: dict[str, Any] | list[dict[str, Any]] | None = None
    user_message: str


class AgentAction(BaseModel):
    action_id: str
    tool_name: str
    write_action: bool
    parameters: dict[str, Any]
    status: Literal["proposed", "executed", "failed", "cancelled"] = "proposed"
    result_message: str | None = None
    payload: dict[str, Any] | list[dict[str, Any]] | None = None


# ---------------------------------------------------------------------------
# Write action input schemas
# Validated before any DB write. Mirrors domain schema constraints but
# excludes context-injected fields (state_id, user_id).
# ---------------------------------------------------------------------------

class CreateStateInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=255)


class UpdateStateInput(BaseModel):
    state_id: int
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=255)


class CreateStockInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    initial_value: float = 0.0
    description: str | None = Field(default=None, max_length=255)


class UpdateStockInput(BaseModel):
    stock_id: int
    name: str | None = Field(default=None, min_length=1, max_length=120)
    initial_value: float | None = None
    description: str | None = Field(default=None, max_length=255)


class CreateAuxiliaryVariableInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    value: float = 0.0
    operation: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=255)


class UpdateAuxiliaryVariableInput(BaseModel):
    variable_id: int
    name: str | None = Field(default=None, min_length=1, max_length=120)
    value: float | None = None
    operation: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=255)


class CreateFlowInput(BaseModel):
    stock_id: int
    name: str = Field(min_length=1, max_length=120)
    operation: str = Field(min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=255)


class UpdateFlowInput(BaseModel):
    flow_id: int
    stock_id: int | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    operation: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = Field(default=None, max_length=255)


class CreateFlowOperandInput(BaseModel):
    flow_id: int
    position: int = Field(ge=0)
    operand_stock_id: int | None = None
    operand_auxiliary_variable_id: int | None = None

    @model_validator(mode="after")
    def validate_single_operand(self) -> "CreateFlowOperandInput":
        if (self.operand_stock_id is None) == (self.operand_auxiliary_variable_id is None):
            raise ValueError("Provide exactly one of: operand_stock_id or operand_auxiliary_variable_id.")
        return self


class UpdateFlowOperandInput(BaseModel):
    operand_id: int
    position: int | None = Field(default=None, ge=0)
    operand_stock_id: int | None = None
    operand_auxiliary_variable_id: int | None = None


class CreateAuxiliaryVariableOperandInput(BaseModel):
    auxiliary_variable_id: int
    position: int = Field(ge=0)
    operand_stock_id: int | None = None
    operand_auxiliary_variable_id: int | None = None

    @model_validator(mode="after")
    def validate_single_operand(self) -> "CreateAuxiliaryVariableOperandInput":
        if (self.operand_stock_id is None) == (self.operand_auxiliary_variable_id is None):
            raise ValueError("Provide exactly one of: operand_stock_id or operand_auxiliary_variable_id.")
        return self


class UpdateAuxiliaryVariableOperandInput(BaseModel):
    operand_id: int
    position: int | None = Field(default=None, ge=0)
    operand_stock_id: int | None = None
    operand_auxiliary_variable_id: int | None = None

# ---------------------------------------------------------------------------
# HTTP request / response
# ---------------------------------------------------------------------------

class AgentChatRequest(BaseModel):
    state_id: int
    session_id: str = "default"
    message: str = Field(min_length=1, max_length=4000)
    confirm_action_ids: List[str] | None = None
    cancel_pending: bool = False


class AgentChatResponse(BaseModel):
    session_id: str
    answer: str
    messages: List[ChatMessage]
    context: Dict[str, Any]
    pending_confirmation: bool = False
    proposed_actions: List[AgentAction] = Field(default_factory=list)
    executed_actions: List[AgentAction] = Field(default_factory=list)
    trace_id: str
    langgraph_enabled: bool
    llm_enabled: bool
    llm_status_reason: str
