from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class ScreenObservationResponse(BaseModel):
    observation_id: str
    character_id: int
    conversation_id: int
    capture_session_id: str | None = None
    file_url: str | None = None
    content_type: str
    size: int
    width: int | None = None
    height: int | None = None
    source_name: str | None = None
    captured_at: datetime
    status: Literal["uploaded"] = "uploaded"


class ScreenObservationAnalysisResponse(BaseModel):
    observation_id: str
    character_id: int
    conversation_id: int
    model: str
    summary: str
    activity: str
    confidence: int
    suggested_topic: str | None
    should_comment: bool
    reference_observation_id: str | None = None
    hash_similarity: float | None = None
    changed_pixel_ratio: float | None = None
    change_level: Literal["initial", "unchanged", "minor", "major"] | None = None
    similar_streak: int = 0
    change_summary: str | None = None
    status: Literal["analyzed"] = "analyzed"


class ScreenObservationCancelResponse(BaseModel):
    observation_id: str
    character_id: int
    status: Literal["superseded"] = "superseded"


class ScreenObservationPrivacyCleanupResponse(BaseModel):
    character_id: int
    deleted_images: int
