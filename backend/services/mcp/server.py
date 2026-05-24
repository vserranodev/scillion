from __future__ import annotations

import json
import os
import sys
from contextvars import ContextVar
from typing import Any
from uuid import uuid4

import httpx
from mcp.server.fastmcp import FastMCP

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

base = os.getenv("FRONTEND_URL", "http://localhost:8000")
BASE_URL = base.rstrip("/") + "/api/v1"
SERVICE_TOKEN = os.getenv("MCP_TOKEN", "")

if not SERVICE_TOKEN:
    print("ERROR: MCP_TOKEN environment variable is not set.", file=sys.stderr)
    sys.exit(1)

mcp = FastMCP("scillion")

_user_token: ContextVar[str] = ContextVar("user_token", default="")

# ---------------------------------------------------------------------------
# HTTP helpers
# ---------------------------------------------------------------------------

def _headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {SERVICE_TOKEN}", "Content-Type": "application/json"}


def _post(path: str, body: dict[str, Any]) -> Any:
    url = BASE_URL + path
    with httpx.Client(timeout=60) as client:
        response = client.post(url, headers=_headers(), json=body)
        response.raise_for_status()
        return response.json()


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------

@mcp.tool()
def chat(
    message: str,
    state_id: int | None = None,
    session_id: str | None = None,
    confirm_action_ids: list[str] | None = None,
) -> str:
    """
    Send a message to the Scillion AI copilot.

    The copilot can read your model, propose changes to stocks / flows /
    auxiliary variables, and interpret simulation results.  Write operations
    are queued for your approval — the response includes `pending_actions`
    that you can confirm by passing their IDs back in a follow-up call.

    Args:
        message:             Your instruction or question (natural language).
        state_id:            ID of the model to work on.  If omitted the agent
                             uses the most recently active model.
        session_id:          Conversation session ID.  Omit to start a new session;
                             pass the same value across turns to continue a thread.
        confirm_action_ids:  List of action IDs (from a previous response's
                             `pending_actions`) to approve and execute.
    """
    sid = session_id or uuid4().hex
    body: dict[str, Any] = {
        "message": message,
        "session_id": sid,
        "mcp_token": _user_token.get(),
    }
    if state_id is not None:
        body["state_id"] = state_id
    if confirm_action_ids:
        body["confirm_action_ids"] = confirm_action_ids

    data = _post("/agent/chat", body)

    if isinstance(data, dict) and "session_id" not in data:
        data["session_id"] = sid

    return json.dumps(data, indent=2)


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    import uvicorn
    from starlette.middleware.base import BaseHTTPMiddleware
    from starlette.responses import Response as StarletteResponse

    class UserTokenMiddleware(BaseHTTPMiddleware):
        async def dispatch(self, request, call_next):
            token = request.query_params.get("token", "")
            if not token:
                return StarletteResponse("Unauthorized", status_code=401)
            _user_token.set(token)
            return await call_next(request)

    app = mcp.streamable_http_app()
    app.add_middleware(UserTokenMiddleware)
    uvicorn.run(app, host="0.0.0.0", port=8001)
