from __future__ import annotations

from datetime import date

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.message.processor.history_summary.types import SummaryJSONObject


class ConversationSummaryEvent(BaseModel):
    """一条会话历史摘要事件。"""

    model_config = ConfigDict(extra="forbid", strict=True)

    date: str = Field(description="事件日期，优先 yyyy-mm-dd")
    event: str = Field(description="客观摘要内容，必须显式使用 CONTACT_USER 与 SELF_BOT 标明事实归属")

    def normalized_date(self) -> str:
        try:
            if len(self.date) == 10 and self.date[4] == "-" and self.date[7] == "-":
                return self.date
            return date.fromisoformat(self.date).isoformat()
        except ValueError:
            return str(self.date).strip()


class ConversationSummaryDoc(BaseModel):
    """会话历史摘要的结构化形态。"""

    model_config = ConfigDict(extra="forbid", strict=True)

    items: list[ConversationSummaryEvent] = Field(default_factory=list)


def conversation_summary_doc_from_blob(blob: SummaryJSONObject | None) -> ConversationSummaryDoc:
    if not isinstance(blob, dict):
        return ConversationSummaryDoc()
    payload = blob.get("json", blob)
    parsed = conversation_summary_doc_from_payload(payload)
    if parsed is not None:
        return parsed
    return ConversationSummaryDoc()


def conversation_summary_doc_from_payload(payload: object) -> ConversationSummaryDoc | None:
    if not isinstance(payload, dict):
        return None
    try:
        return ConversationSummaryDoc.model_validate(payload)
    except ValidationError:
        return None


MAX_SUMMARY_DATES = 8


def merge_conversation_summary(
    existing: SummaryJSONObject | None,
    addition: ConversationSummaryDoc | None,
    *,
    max_dates: int = MAX_SUMMARY_DATES,
) -> SummaryJSONObject:
    if addition is None:
        return {}

    base = conversation_summary_doc_from_blob(existing)
    by_date: dict[str, str] = {}

    for item in base.items:
        _put_summary_event(by_date, item, overwrite=False)
    for item in addition.items:
        _merge_summary_event(by_date, item)

    sorted_items = sorted(by_date.items())
    if max_dates > 0 and len(sorted_items) > max_dates:
        sorted_items = sorted_items[-max_dates:]

    merged = ConversationSummaryDoc(
        items=[ConversationSummaryEvent(date=item_date, event=event) for item_date, event in sorted_items]
    )
    text = conversation_summary_doc_to_text(merged)
    return {"text": text, "json": merged.model_dump()}


def conversation_summary_doc_to_text(doc: ConversationSummaryDoc) -> str:
    lines: list[str] = []
    for item in doc.items:
        event = item.event.strip()
        if event:
            lines.append(f"[{item.normalized_date()}]：{event}")
    return "\n".join(lines).strip()


def _put_summary_event(by_date: dict[str, str], item: ConversationSummaryEvent, *, overwrite: bool) -> None:
    item_date = item.normalized_date()
    event = item.event.strip()
    if not item_date or not event:
        return
    if overwrite or item_date not in by_date:
        by_date[item_date] = event


def _merge_summary_event(by_date: dict[str, str], item: ConversationSummaryEvent) -> None:
    item_date = item.normalized_date()
    event = item.event.strip()
    if not item_date or not event:
        return
    existing = by_date.get(item_date, "")
    by_date[item_date] = _merge_event_text(existing, event)


def _merge_event_text(existing: str, addition: str) -> str:
    old_text = existing.strip()
    new_text = addition.strip()
    if not old_text:
        return new_text
    if not new_text or new_text == old_text or new_text in old_text:
        return old_text
    if old_text in new_text:
        return new_text
    return f"{old_text}；{new_text}"
