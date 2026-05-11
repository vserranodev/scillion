import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from services.authentication.authentication import current_active_user
from services.blueprints.blueprints import BlueprintMapper
from backend.database import get_db
from models.user import User
from schemas.blueprint import BlueprintSummary

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/blueprints", tags=["blueprints"])


@router.get("", summary="list_blueprints", operation_id="list_blueprints")
async def list_blueprints() -> list[BlueprintSummary]:
    return [
        BlueprintSummary(
            id=bp.id,
            name=bp.name,
            description=bp.description,
            category=bp.category,
            stock_count=len(bp.stocks),
            aux_variable_count=len(bp.auxiliary_variables),
            flow_count=len(bp.flows),
        )
        for bp in BlueprintMapper.load_all_blueprints()
    ]


@router.post(
    "/{blueprint_id}/apply",
    status_code=status.HTTP_201_CREATED,
    summary="apply_blueprint",
    operation_id="apply_blueprint",
)
async def apply_blueprint(
    blueprint_id: str,
    db_session: AsyncSession = Depends(get_db),
    current_user: User = Depends(current_active_user),
):
    bp = BlueprintMapper.load_blueprint(blueprint_id)
    if bp is None:
        raise HTTPException(status_code=404, detail=f"Blueprint '{blueprint_id}' not found")

    return await BlueprintMapper.execute_blueprint(db_session, bp, current_user.id)
