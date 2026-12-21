from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from pydantic import BaseModel, ValidationError as PydanticValidationError

from app.core.errors import ValidationError
from app.llm_gateway.public import LLMCallContext, LLMMessage
from app.message.processor.history_summary.documents import (
    ConversationSummaryDoc,
    conversation_summary_doc_from_blob,
    merge_conversation_summary,
)
from app.message.processor.history_summary.prompts import HISTORY_CONVERSATION_SUMMARY_PROMPT
from app.message.processor.history_summary.types import (
    SummaryHistoryTurn,
    SummaryInput,
    SummaryLLMInvoker,
    SummaryJSONObject,
)


PROMPT_TIMEZONE = timezone(timedelta(hours=8), name="Asia/Shanghai")


class SummaryRunner:
    """用一次结构化 LLM 调用把旧历史合并进会话摘要。"""

    def __init__(self, *, llm: SummaryLLMInvoker) -> None:
        if llm is None or not callable(getattr(llm, "complete_structured", None)):
            raise ValidationError(
                "Summary LLM client must support structured output",
                code="SUMMARY_LLM_STRUCTURED_OUTPUT_UNSUPPORTED",
            )
        self._llm = llm

    async def run(self, summary_input: SummaryInput) -> SummaryJSONObject | None:
        metadata = summary_input.metadata or {}
        raw_user_id = metadata.get("user_id")
        user_id = raw_user_id if isinstance(raw_user_id, int) and not isinstance(raw_user_id, bool) and raw_user_id > 0 else None
        raw_trace_id = metadata.get("trace_id")
        trace_id = raw_trace_id.strip() if isinstance(raw_trace_id, str) and raw_trace_id.strip() else None
        response = await self._llm.complete_structured(
            _build_messages(summary_input),
            schema=ConversationSummaryDoc,
            context=LLMCallContext(
                purpose="history_conversation_summary",
                user_id=user_id,
                trace_id=trace_id,
            ),
        )
        addition = _parse_summary(response.parsed)
        return merge_conversation_summary(summary_input.conversation_summary, addition)


def _parse_summary(payload: object | None) -> ConversationSummaryDoc:
    try:
        if isinstance(payload, ConversationSummaryDoc):
            return payload
        if isinstance(payload, BaseModel):
            payload = payload.model_dump(mode="json")
        return ConversationSummaryDoc.model_validate(payload)
    except PydanticValidationError as exc:
        raise ValidationError(
            "Summary conversation output is invalid",
            code="SUMMARY_CONVERSATION_SUMMARY_INVALID",
            details=exc.errors(include_url=False),
        ) from exc


def _build_messages(summary_input: SummaryInput) -> list[LLMMessage]:
    payload = (
        "角色边界：\n"
        "- CONTACT_USER 表示当前聊天对象，也就是用户。\n"
        "- SELF_BOT 表示回复 CONTACT_USER 的当前角色。\n"
        "- CONTACT_USER -> SELF_BOT 表示用户发给角色的消息。\n"
        "- SELF_BOT -> CONTACT_USER 表示角色回复用户的消息。\n"
        "- 摘要 event 必须显式使用 CONTACT_USER 和 SELF_BOT 标明事实归属，避免角色混淆。\n\n"
        "Existing conversation summary JSON：\n"
        f"{_existing_summary_prompt_json(summary_input.conversation_summary)}\n\n"
        f"新增对话片段：\n{_history_text(summary_input.histories)}"
    )
    return [
        LLMMessage(role="system", content=HISTORY_CONVERSATION_SUMMARY_PROMPT),
        LLMMessage(role="user", content=payload),
    ]


def _history_text(histories: list[SummaryHistoryTurn]) -> str:
    return "\n\n".join(_format_history_turn(item) for item in histories) or "无"


def _format_history_turn(item: SummaryHistoryTurn) -> str:
    time_text = _format_time(item.created_at)
    time_line = f"\n时间={time_text}" if time_text else ""
    if item.turn_kind == "proactive":
        return (
            f"轮次={item.turn_index}{time_line}\n"
            f"SELF_BOT 主动互动 -> CONTACT_USER:\n{item.assistant_content.strip() or '（空）'}"
        )
    return (
        f"轮次={item.turn_index}{time_line}\n"
        f"CONTACT_USER -> SELF_BOT:\n{item.user_content.strip() or '（空）'}\n"
        f"SELF_BOT -> CONTACT_USER:\n{item.assistant_content.strip() or '（空）'}"
    )


def _format_time(value: datetime | None) -> str:
    if value is None:
        return ""
    if value.tzinfo is None:
        value = value.replace(tzinfo=PROMPT_TIMEZONE)
    else:
        value = value.astimezone(PROMPT_TIMEZONE)
    return value.isoformat()


def _existing_summary_prompt_json(value: SummaryJSONObject | None) -> str:
    doc = conversation_summary_doc_from_blob(value)
    if not doc.items:
        return "{}"
    return json.dumps(doc.model_dump(mode="json"), ensure_ascii=False)
