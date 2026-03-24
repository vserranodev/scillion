from pydantic import BaseModel, Field
from typing import Any, Dict, List


class AgentChatRequest(BaseModel):
    state_id: int
    session_id: str = "default"
    message: str = Field(min_length=1, max_length=4000)


class AgentChatResponse(BaseModel):
    session_id: str
    answer: str
    messages: List[Dict[str, str]]
    context: Dict[str, Any]
    langgraph_enabled: bool
    llm_enabled: bool
    llm_status_reason: str