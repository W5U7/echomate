from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, TYPE_CHECKING, TypeAlias

if TYPE_CHECKING:
    from app.models.memory import CharacterMemory


MemoryCategory: TypeAlias = Literal["profile", "event", "note"]
MemoryRecord: TypeAlias = "CharacterMemory"


@dataclass(slots=True)
class MemoryExtractionCandidate:
    category: MemoryCategory
    content: str
    confidence: int
    salience: int
    reason: str


@dataclass(slots=True)
class MemoryCaptureResult:
    candidates: list[MemoryExtractionCandidate]
    created_records: list[MemoryRecord] = field(default_factory=list)
