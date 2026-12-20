from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Literal, TYPE_CHECKING, TypeAlias

if TYPE_CHECKING:
    from app.models.memory import CharacterMemory


MemoryCategory: TypeAlias = Literal["profile", "event", "note"]
MemoryRecord: TypeAlias = "CharacterMemory"


class MemoryCandidateKind(StrEnum):
    USER_PROFILE_FACT = "user_profile_fact"
    RELATIONSHIP_EVENT = "relationship_event"
    EXPLICIT_NOTE = "explicit_note"

    @property
    def category(self) -> MemoryCategory:
        if self is MemoryCandidateKind.RELATIONSHIP_EVENT:
            return "event"
        if self is MemoryCandidateKind.EXPLICIT_NOTE:
            return "note"
        return "profile"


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
class MemoryCaptureResult:
    candidates: list[MemoryExtractionCandidate]
    created_records: list[MemoryRecord] = field(default_factory=list)
