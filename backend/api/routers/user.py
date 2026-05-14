from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, status
from fastapi.routing import APIRoute
from slowapi import Limiter
from slowapi.util import get_remote_address
from sqlalchemy import update as _sql_update
from sqlalchemy.ext.asyncio import AsyncSession

_limiter = Limiter(key_func=get_remote_address)
from fastapi_users.exceptions import UserAlreadyExists
from services.authentication.authentication import (
    current_active_user,
    fastapi_users,
    get_jwt_strategy,
    get_user_manager,
)
from backend.database import get_db
from models.user import User
from schemas.user import LoginRequest, LoginTokenResponse, UserCreate, UserRead, UserSettings, UserUpdate

router = APIRouter()

@router.post(
    "/auth/login",
    response_model=LoginTokenResponse,
    summary="login",
    operation_id="login",
)
@_limiter.limit("10/minute")
async def login_endpoint(
    request: Request,
    schema: LoginRequest,
    user_manager=Depends(get_user_manager),
):
    credentials = type("Credentials", (), {"username": str(schema.email), "password": schema.password})()
    user = await user_manager.authenticate(credentials)
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )

    jwt_strategy = get_jwt_strategy()
    access_token = await jwt_strategy.write_token(user)
    return LoginTokenResponse(access_token=access_token, token_type="bearer")


@router.post(
    "/auth/logout",
    status_code=status.HTTP_200_OK,
    summary="logout",
    operation_id="logout",
)
async def logout_endpoint(
    _: User = Depends(current_active_user),
):
    return {"message": "Logged out"}


@router.get(
    "/users/settings",
    response_model=UserSettings,
    tags=["users"],
    operation_id="getUserSettings",
)
async def get_user_settings(
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    s = current_user.settings or {}
    return UserSettings(
        custom_instructions=s.get("custom_instructions", ""),
        preferred_domain=s.get("preferred_domain", ""),
        agent_autonomy_level=s.get("agent_autonomy_level", "supervised"),
    )


@router.patch(
    "/users/settings",
    response_model=UserSettings,
    tags=["users"],
    operation_id="updateUserSettings",
)
async def update_user_settings(
    payload: UserSettings,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    await db_session.execute(
        _sql_update(User)
        .where(User.id == current_user.id)
        .values(settings=payload.model_dump())
    )
    await db_session.commit()
    return payload


router.include_router(
    fastapi_users.get_users_router(UserRead, UserUpdate),
    prefix="/users",
    tags=["users"],
)


@router.post(
    "/auth/register",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
    summary="register_user",
    operation_id="register_user",
)
async def register_user_endpoint(
    schema: UserCreate,
    user_manager=Depends(get_user_manager),
):
    try:
        return await user_manager.create(schema, safe=True)
    except UserAlreadyExists as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User already exists",
        ) from exc


def rename_user_routes(app: FastAPI, api_prefix: str = "/api/v1") -> None:
    """Override FastAPI Users operation IDs to keep generated SDK names clean."""
    operation_id_map = {
        ("GET", f"{api_prefix}/users/me"): "get_current_user",
        ("PATCH", f"{api_prefix}/users/me"): "update_current_user",
        ("GET", f"{api_prefix}/users/{{id}}"): "get_user_by_id",
        ("PATCH", f"{api_prefix}/users/{{id}}"): "update_user_by_id",
        ("DELETE", f"{api_prefix}/users/{{id}}"): "delete_user_by_id",
    }

    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        for method in route.methods or set():
            operation_id = operation_id_map.get((method, route.path))
            if operation_id:
                route.operation_id = operation_id