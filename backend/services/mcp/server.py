import json
import os
import sys
from contextvars import ContextVar
from typing import Any, List, Optional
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
    state_id: Optional[int] = None,
    session_id: Optional[str] = None,
    confirm_action_ids: Optional[List[str]] = None,
) -> str:
    """
    Send a message to the Scillion AI copilot and get a response.

    ## How the inner agent works

    Each call runs a multi-phase reasoning graph:
      1. Classify — determines whether the request is a direct question, a
         read (inspect/simulate), or a write (create/modify/schedule).
      2. Fetch — reads live model data from the database (entity lists,
         simulation results, IDs). Only fetches what is needed for the plan.
      3. Plan — reasons over the fetched data and calls propose_changes with
         the full set of write operations (stocks, flows, parameters, operands,
         scheduled operations).
      4. Execute — runs the proposed changes immediately (autonomous mode)
         or queues them for user confirmation (supervised mode).

    The agent writes formulas using readable entity names (e.g.
    `customers * churn_rate`), never placeholder indices like `x0 * x1`.
    Entity names in responses are wrapped as `§stock:name`, `§flow:name`,
    or `§param:name` for UI colour rendering.

    ## Autonomy modes

    **Autonomous (default for MCP):** writes execute immediately after the plan
    phase. The response will have `proposed_actions: []` and
    `pending_confirmation: false` — this is correct and expected. No follow-up
    confirmation call is needed.

    **Supervised:** writes are queued and returned as `proposed_actions` with
    `pending_confirmation: true`. To execute them you MUST call this tool again
    with the SAME `session_id` and pass the action IDs in `confirm_action_ids`.
    Without the same session_id the pending state is lost and confirmation fails.

    If writes are being proposed but never executed, the user's autonomy level
    may be set to supervised. Ask them to switch to autonomous in their Scillion
    settings so that writes apply immediately through this tool.

    ## Important

    - Never mention internal numeric IDs (state_id, stock_id, flow_id,
      variable_id, etc.) to the user. Use names only. IDs are for tool
      call parameters only.
    - In supervised mode, `confirm_action_ids` must list the exact IDs from
      `proposed_actions`. There is no magic value like "all" — pass the
      actual ID strings.

    Args:
        message:             Your instruction or question (natural language).
        state_id:            ID of the model to work on. Omit to use the most
                             recently active model.
        session_id:          Conversation thread ID. Omit to start a new thread;
                             pass the same value across turns to continue it.
        confirm_action_ids:  Supervised mode only — list of action ID strings
                             from a previous response's proposed_actions to
                             approve and execute. Not needed in autonomous mode.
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

    return json.dumps({
        "answer": data.get("answer", "") if isinstance(data, dict) else str(data),
        "session_id": data.get("session_id", sid) if isinstance(data, dict) else sid,
        "pending_confirmation": data.get("pending_confirmation", False) if isinstance(data, dict) else False,
        "proposed_actions": data.get("proposed_actions", []) if isinstance(data, dict) else [],
    }, indent=2)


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
