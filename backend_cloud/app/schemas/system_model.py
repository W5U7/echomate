from typing import Literal

from pydantic import BaseModel, Field


DependencyHealthStatus = Literal["ok", "error"]


class SystemReadyChecks(BaseModel):
    postgres: DependencyHealthStatus
    redis: DependencyHealthStatus


class SystemReadyResponse(BaseModel):
    status: Literal["ready"]
    service: Literal["backend_cloud"]
    checks: SystemReadyChecks = Field(
        default_factory=lambda: SystemReadyChecks(postgres="ok", redis="ok")
    )
