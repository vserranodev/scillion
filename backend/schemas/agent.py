from typing import Any, Dict, List, Literal

from pydantic import BaseModel, Field


class AgentChatRequest(BaseModel):
    state_id: int
    session_id: str = "default"
    message: str = Field(min_length=1, max_length=4000)
    confirm_action_ids: List[str] | None = None
    cancel_pending: bool = False


class AgentActionPayload(BaseModel):
    action_id: str
    tool_name: str
    write_action: bool
    parameters: Dict[str, Any]
    status: Literal["proposed", "executed", "failed", "cancelled"]
    result_message: str | None = None
    payload: Dict[str, Any] | List[Dict[str, Any]] | None = None


class AgentChatResponse(BaseModel):
    session_id: str
    answer: str
    messages: List[Dict[str, str]]
    context: Dict[str, Any]
    pending_confirmation: bool = False
    proposed_actions: List[AgentActionPayload] = Field(default_factory=list)
    executed_actions: List[AgentActionPayload] = Field(default_factory=list)
    trace_id: str
    langgraph_enabled: bool
    llm_enabled: bool
    llm_status_reason: str