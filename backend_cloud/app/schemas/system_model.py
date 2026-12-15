from typing import Literal

from pydantic import BaseModel


class SystemReadyResponse(BaseModel):
    status: Literal["ready"]
    service: Literal["backend_cloud"]
    debug_enabled: bool
