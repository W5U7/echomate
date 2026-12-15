from fastapi import APIRouter

from app.api.response import success_response
from app.core.config import settings
from app.schemas.system_model import SystemReadyResponse
from app.schemas.common import ApiSuccessResponse


router = APIRouter(prefix="/system")


@router.get("/ready", response_model=ApiSuccessResponse[SystemReadyResponse], summary="后端启动探活")
async def read_system_ready():
    return success_response(
        SystemReadyResponse(
            status="ready",
            service="backend_cloud",
            debug_enabled=settings.ENV != "production",
        ).model_dump()
    )
