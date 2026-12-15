from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol, TypeAlias

from app.llm_gateway.public import LLMClient

SummaryJSON: TypeAlias = str | int | float | bool | None | list["SummaryJSON"] | dict[str, "SummaryJSON"]
SummaryJSONObject: TypeAlias = dict[str, SummaryJSON]


@dataclass(slots=True)
class SummaryHistoryTurn:
    turn_index: int
    user_content: str
    assistant_content: str
    created_at: datetime | None = None


@dataclass(slots=True)
class SummaryInput:
    conversation_summary: SummaryJSONObject | None
    histories: list[SummaryHistoryTurn]
    metadata: SummaryJSONObject = field(default_factory=dict)


SummaryLLMInvoker: TypeAlias = LLMClient


class SummaryRunnerPort(Protocol):
    async def run(
        self,
        summary_input: SummaryInput,
    ) -> SummaryJSONObject | None:
        """Return the merged summary, or None when the model made no progress."""
