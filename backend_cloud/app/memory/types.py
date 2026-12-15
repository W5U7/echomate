from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import TYPE_CHECKING, TypeAlias

if TYPE_CHECKING:
    from app.models.memory import ExplicitNote, RelationshipEvent, UserProfileFact


MemoryRecord: TypeAlias = "UserProfileFact | RelationshipEvent | ExplicitNote"


class MemoryCandidateKind(StrEnum):
    USER_PROFILE_FACT = "user_profile_fact"
    RELATIONSHIP_EVENT = "relationship_event"
    EXPLICIT_NOTE = "explicit_note"


class MemoryReviewAction(StrEnum):
    ACTIVATED = "activated"
    ARCHIVED_DUPLICATE = "archived_duplicate"
    ARCHIVED_INVALID = "archived_invalid"
    KEPT_CANDIDATE = "kept_candidate"


@dataclass(slots=True)
class MemoryExtractionCandidate:
    kind: MemoryCandidateKind
    content: str
    confidence: int
    salience: int
    reason: str
    fact_type: str | None = None
    event_type: str | None = None
    note_type: str | None = None


@dataclass(slots=True)
class MemoryReviewDecision:
    action: MemoryReviewAction
    candidate: MemoryExtractionCandidate
    record: MemoryRecord
    reason: str


@dataclass(slots=True)
class MemoryReviewResult:
    decisions: list[MemoryReviewDecision] = field(default_factory=list)


@dataclass(slots=True)
class MemoryCaptureResult:
    candidates: list[MemoryExtractionCandidate]
    created_records: list[MemoryRecord] = field(default_factory=list)
    review_result: MemoryReviewResult | None = None
