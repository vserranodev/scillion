from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from backend.backend.agent import run_agent
from backend.backend.authentication import current_active_user
from backend.backend.database import get_db
from backend.models.user import User
from backend.schemas.agent import AgentChatRequest, AgentChatResponse

router = APIRouter(prefix="/agent", tags=["agent"])


@router.post(
    "/chat",
    response_model=AgentChatResponse,
    summary="agent_chat",
    operation_id="agent_chat",
)
async def agent_chat(
    request: AgentChatRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    payload = await run_agent(
        db_session=db_session,
        user_id=current_user.id,
        state_id=request.state_id,
        session_id=request.session_id,
        message=request.message,
        confirm_action_ids=request.confirm_action_ids,
        cancel_pending=request.cancel_pending,
    )
    return AgentChatResponse(**payload)
