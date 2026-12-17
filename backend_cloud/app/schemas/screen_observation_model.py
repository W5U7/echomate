from __future__ import annotations

from pydantic import BaseModel


class ScreenObservationPrivacyCleanupResponse(BaseModel):
    character_id: int
    deleted_images: int
