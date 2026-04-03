import json
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession
from backend.agent import run_agent, run_agent_stream
from models.crud.agent import get_memory_tool, get_chat, create_chat, list_chats, get_memory_by_chat_id
from models.agent import AgentMemory
from backend.authentication import current_active_user
from backend.database import get_db
from models.user import User
from schemas.agent import AgentChatRequest, AgentChatResponse, ChatCreate, ChatRead

router = APIRouter(prefix="/agent", tags=["agent"])


@router.post("/chat", response_model=AgentChatResponse, operation_id="agentChat")
async def agent_chat(
    request: AgentChatRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    # 1. Get the atomic memory by chat_id if provided, otherwise by state_id fallback
    memory_record = await get_memory_tool(
        db_session=db_session,
        user_id=current_user.id,
        session_id=request.session_id,
        chat_id=request.chat_id,
        state_id=request.state_id,
    )

    response = await run_agent(
        db_session=db_session,
        user_id=current_user.id,
        state_id=request.state_id,
        session_id=request.session_id,
        message=request.message,
        memory=memory_record,
        confirm_action_ids=request.confirm_action_ids,
        cancel_pending=request.cancel_pending,
    )

    # 2. Final Commit (persist chat history and tool writes)
    await db_session.commit()

    response.chat_id = request.chat_id
    return response


@router.post("/chat/stream", operation_id="agentChatStream")
async def agent_chat_stream(
    request: AgentChatRequest,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    memory_record = await get_memory_tool(
        db_session=db_session,
        user_id=current_user.id,
        session_id=request.session_id,
        chat_id=request.chat_id,
        state_id=request.state_id,
    )

    async def generate():
        async for event in run_agent_stream(
            db_session=db_session,
            user_id=current_user.id,
            state_id=request.state_id,
            session_id=request.session_id,
            message=request.message,
            memory=memory_record,
            confirm_action_ids=request.confirm_action_ids,
            cancel_pending=request.cancel_pending,
        ):
            yield f"data: {json.dumps(event)}\n\n"
        await db_session.commit()

    return StreamingResponse(generate(), media_type="text/event-stream")


@router.post("/chats", response_model=ChatRead, operation_id="createAgentChat")
async def create_agent_chat(
    payload: ChatCreate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    chat = await create_chat(
        db_session=db_session,
        user_id=current_user.id,
        name=payload.name,
        description=payload.description,
        status=payload.status,
    )
    await db_session.commit()
    return ChatRead(
        id=chat.id,
        user_id=chat.user_id,
        name=chat.name,
        description=chat.description,
        status=chat.status,
        messages=chat.messages,
        chat_metadata=chat.chat_metadata,
        created_at=chat.created_at.isoformat() if chat.created_at else "",
        updated_at=chat.updated_at.isoformat() if chat.updated_at else "",
    )


@router.get("/chats", response_model=list[ChatRead], operation_id="getAgentChats")
async def get_agent_chats(
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    chats = await list_chats(db_session=db_session, user_id=current_user.id)
    return [
        ChatRead(
            id=chat.id,
            user_id=chat.user_id,
            name=chat.name,
            description=chat.description,
            status=chat.status,
            messages=chat.messages,
            chat_metadata=chat.chat_metadata,
            created_at=chat.created_at.isoformat() if chat.created_at else "",
            updated_at=chat.updated_at.isoformat() if chat.updated_at else "",
        )
        for chat in chats
    ]


@router.get("/chats/{chat_id}", response_model=ChatRead, operation_id="getAgentChat")
async def get_agent_chat(
    chat_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    chat = await get_chat(db_session=db_session, chat_id=chat_id, user_id=current_user.id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    memory = await get_memory_by_chat_id(db_session=db_session, chat_id=chat_id, user_id=current_user.id)
    messages = memory.messages if memory else []

    return ChatRead(
        id=chat.id,
        user_id=chat.user_id,
        name=chat.name,
        description=chat.description,
        status=chat.status,
        messages=messages,
        chat_metadata=chat.chat_metadata,
        created_at=chat.created_at.isoformat() if chat.created_at else "",
        updated_at=chat.updated_at.isoformat() if chat.updated_at else "",
    )


@router.patch("/chats/{chat_id}", response_model=ChatRead, operation_id="updateAgentChat")
async def update_agent_chat(
    chat_id: int,
    payload: ChatCreate,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    chat = await get_chat(db_session=db_session, chat_id=chat_id, user_id=current_user.id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    chat.name = payload.name
    chat.description = payload.description
    chat.status = payload.status
    await db_session.commit()
    await db_session.refresh(chat)

    return ChatRead(
        id=chat.id,
        user_id=chat.user_id,
        name=chat.name,
        description=chat.description,
        status=chat.status,
        messages=chat.messages,
        chat_metadata=chat.chat_metadata,
        created_at=chat.created_at.isoformat() if chat.created_at else "",
        updated_at=chat.updated_at.isoformat() if chat.updated_at else "",
    )


@router.delete("/chats/{chat_id}", operation_id="deleteAgentChat")
async def delete_agent_chat(
    chat_id: int,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    chat = await get_chat(db_session=db_session, chat_id=chat_id, user_id=current_user.id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    await db_session.execute(
        update(AgentMemory).where(AgentMemory.chat_id == chat_id).values(chat_id=None)
    )
    await db_session.delete(chat)
    await db_session.commit()
    return {"message": "Chat deleted"}