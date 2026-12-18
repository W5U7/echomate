from __future__ import annotations

import logging
import re
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError as PydanticValidationError,
    field_validator,
)

from app.core.errors import ValidationError
from app.llm_gateway.contracts import LLMCallContext, LLMClient, LLMMessage
from app.memory.screen_observation_capture import normalize_screen_observation_statement
from app.memory.types import MemoryCandidateKind, MemoryExtractionCandidate


logger = logging.getLogger(__name__)

_PHATIC_FILLER_WORDS: frozenset[str] = frozenset(
    {
        "嗯",
        "嗯嗯",
        "嗯嗯嗯",
        "嗯哪",
        "哦",
        "哦哦",
        "噢",
        "啊",
        "呀",
        "哈",
        "哈哈",
        "哈哈哈",
        "呵呵",
        "嘿嘿",
        "嘻嘻",
        "好",
        "好的",
        "好吧",
        "好呀",
        "好哒",
        "好耶",
        "行",
        "行吧",
        "可以",
        "明白",
        "知道",
        "知道了",
        "收到",
        "早",
        "早安",
        "早上好",
        "午安",
        "中午好",
        "晚上好",
        "晚安",
        "你好",
        "您好",
        "哈喽",
        "嗨",
        "在吗",
        "在不在",
        "拜拜",
        "再见",
        "回头聊",
        "先这样",
        "不聊了",
        "谢谢",
        "谢谢你",
        "多谢",
        "不客气",
        "没事",
        "没关系",
        "ok",
        "okay",
        "k",
        "kk",
        "hi",
        "hey",
        "hello",
        "bye",
        "byebye",
        "goodnight",
        "gn",
        "gm",
        "thanks",
        "thx",
        "ty",
        "lol",
        "lmao",
        "haha",
        "hahaha",
        "yes",
        "no",
        "yep",
        "nope",
        "yeah",
        "nah",
        "sure",
        "nice",
        "cool",
        "wow",
    }
)
_REPEATED_LAUGHTER_PATTERN = re.compile(r"^(?:[哈呵嘿嘻呜嗯哦啊噢h]+|233+|666+)$", re.IGNORECASE)
_BAR_NOUN_SUFFIXES = ("贴吧", "酒吧", "网吧", "清吧", "水吧", "餐吧", "书吧", "氧吧")
_SELF_DISCLOSURE_CUES: frozenset[str] = frozenset(
    {"我", "叫", "姓", "爱", "喜", "厌", "住", "岁", "猫", "狗", "喝", "吃", "病"}
)
_ALNUM_OR_CJK_PATTERN = re.compile(r"[0-9A-Za-z\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]")

_EXTRACTION_SYSTEM_PROMPT = """你是 EchoMate 的长期记忆抽取器。

只从用户明确表达的信息中抽取有长期价值的记忆，不要抽取 AI 猜测。
普通寒暄、无信息量闲聊、单次临时情绪默认返回空列表。
不要把 assistant 的回复内容当成事实来源。

输出必须是一个 JSON object，格式如下：
{
  "candidates": [
    {
      "type": "user_profile_fact | relationship_event | explicit_note",
      "fact_type": "like | dislike | occupation | location | birthday | name | boundary | preference | general",
      "event_type": "important_share | emotional_state | boundary_set | preference_revealed",
      "note_type": "memo | reminder | preference | boundary",
      "content": "用中文写成可直接保存的陈述句，必须显式使用 CONTACT_USER 或 SELF_BOT，例如：CONTACT_USER 平常喝冰美式",
      "confidence": 90,
      "salience": 70
    }
  ]
}

规则：
- user_profile_fact 用于当前角色下的用户画像、偏好、身份、职业、长期边界。
- relationship_event 用于与当前角色相关的重要互动或明显关系事件。
- explicit_note 用于用户明确要求记住或提醒的事项。
- CONTACT_USER 表示当前聊天对象，也就是用户。
- SELF_BOT 表示当前角色，也就是 AI 正在扮演的人。
- content 必须是确定的陈述句，不要保存问题、猜测、反问或未确认信息。
- content 必须保留主体归属。用户事实写 CONTACT_USER；角色行为或关系事件可以写 SELF_BOT 与 CONTACT_USER。
- confidence 必须是 0-100 的整数，不要输出 0-1 小数；明确用户自述通常为 80-95。
- salience 必须是 0-100 的整数，不要输出 0-1 小数；长期偏好、身份、边界通常为 60-85。
- 不确定、敏感、推测的信息降低 confidence。
- 没有可保存记忆时返回 {"candidates": []}。
"""

_SCREEN_OBSERVATION_EXTRACTION_SYSTEM_PROMPT = """你是 EchoMate 的长期记忆抽取器，专门整理桌宠屏幕观察的每日纪要。

输入是视觉模型对屏幕的描述，以及可选的今日已有纪要，不是用户亲口说的话。
把当天多次观察合并成一份简短纪要，不要为每一次观察单独输出一条记忆。
不要抽取 user_profile_fact 或 explicit_note。
不要把截图里的文字、图标、网页标题当成用户自述的偏好、身份、职业或边界。
不要猜测情绪、意图、性格或屏幕外的事。

输出必须是一个 JSON object，格式如下：
{
  "candidates": [
    {
      "type": "relationship_event",
      "event_type": "screen_observation",
      "content": "用中文写成 2 到 5 句确定陈述，必须显式使用 CONTACT_USER，概括今天主要在做什么",
      "confidence": 70,
      "salience": 55
    }
  ]
}

规则：
- 最多输出 1 条 relationship_event，event_type 固定为 screen_observation。
- 若已有今日纪要，请合并新旧观察，去掉重复，保留当天主线。
- CONTACT_USER 表示当前用户。
- content 必须是确定的陈述句，不要保存问题、猜测、反问或未确认信息。
- 不要写 SELF_BOT 看见了什么；写 CONTACT_USER 今天主要在做什么。
- confidence 必须是 0-100 的整数；视觉推断通常为 60-75，不要高于 75。
- salience 必须是 0-100 的整数；一天的活动概括通常为 50-65。
- 画面信息太少、只是桌面墙纸、锁屏或无法判断在做什么时，返回 {"candidates": []}。
"""


MemoryCandidateType = Literal["user_profile_fact", "relationship_event", "explicit_note"]

class MemoryExtractionCandidatePayload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    type: MemoryCandidateType
    fact_type: str | None = None
    event_type: str | None = None
    note_type: str | None = None
    content: str = Field(min_length=1)
    confidence: int = Field(ge=0, le=100)
    salience: int = Field(ge=0, le=100)

    @field_validator("fact_type", "event_type", "note_type", "content", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        """规范化模型输出的文本字段，去掉多余空白。"""
        if isinstance(value, str):
            return " ".join(value.split()).strip()
        return value


class MemoryExtractionPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    candidates: list[MemoryExtractionCandidatePayload]


class MemoryDigestCandidatePayload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    type: Literal["relationship_event"]
    event_type: Literal["screen_observation"] = "screen_observation"
    content: str = ""
    confidence: int = Field(ge=0, le=100)
    salience: int = Field(ge=0, le=100)

    @field_validator("event_type", mode="before")
    @classmethod
    def normalize_event_type(cls, value: object) -> object:
        if isinstance(value, str):
            return " ".join(value.split()).strip()
        return value

    @field_validator("content", mode="before")
    @classmethod
    def normalize_content(cls, value: object) -> object:
        """规范化每日屏幕纪要文本，将排查疑问句转为带 CONTACT_USER 的确定陈述句。"""
        if isinstance(value, str):
            return normalize_screen_observation_statement(value)
        return value

class MemoryDigestPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    candidates: list[MemoryDigestCandidatePayload]


class MemoryLLMExtractor:
    def __init__(
        self,
        *,
        llm_client: LLMClient,
    ) -> None:
        """注入由 Message Worker Composition Root 管理的 LLM 客户端。"""
        if not callable(getattr(llm_client, "complete_structured", None)):
            raise ValidationError(
                "Memory LLM client must support structured output",
                code="MEMORY_LLM_STRUCTURED_OUTPUT_UNSUPPORTED",
            )
        self._llm_client = llm_client

    async def extract(
        self,
        *,
        user_text: str,
        assistant_text: str | None = None,
        user_id: int | None = None,
        trace_id: str | None = None,
    ) -> list[MemoryExtractionCandidate]:
        """从一轮用户输入和可选 assistant 回复中抽取长期记忆候选。"""
        return await self._extract_from_messages(
            messages=self._build_messages(user_text=user_text, assistant_text=assistant_text),
            source_text=user_text,
            user_id=user_id,
            trace_id=trace_id,
        )

    async def extract_screen_observation(
        self,
        *,
        observation_text: str,
        assistant_text: str | None = None,
        existing_digest: str | None = None,
        user_id: int | None = None,
        trace_id: str | None = None,
    ) -> list[MemoryExtractionCandidate]:
        """把当日屏幕观察合并成一份可审核的每日纪要。"""
        text = _normalize_text(observation_text)
        if not _should_try_llm_extraction(text):
            return []
        messages = self._build_screen_observation_messages(
            observation_text=observation_text,
            assistant_text=assistant_text,
            existing_digest=existing_digest,
        )
        response = await self._llm_client.complete_structured(
            messages,
            schema=MemoryDigestPayload,
            context=LLMCallContext(
                purpose="memory_extraction",
                user_id=user_id,
                trace_id=trace_id,
            ),
        )
        payload = self._digest_payload_to_model(response.parsed)
        return _dedupe_candidates(_parse_digest_candidates(payload))

    async def _extract_structured_payload(
        self,
        *,
        messages: list[LLMMessage],
        user_id: int | None = None,
        trace_id: str | None = None,
    ) -> MemoryExtractionPayload:
        """调用结构化记忆抽取模型并转换为 MemoryExtractionPayload。"""
        response = await self._llm_client.complete_structured(
            messages,
            schema=MemoryExtractionPayload,
            context=LLMCallContext(
                purpose="memory_extraction",
                user_id=user_id,
                trace_id=trace_id,
            ),
        )
        return self._payload_to_model(response.parsed)

    def _payload_to_model(self, payload: object | None) -> MemoryExtractionPayload:
        """把模型 parsed payload 严格转换为记忆抽取响应模型。"""
        if payload is None:
            raise ValidationError("Memory LLM output is empty", code="MEMORY_LLM_OUTPUT_EMPTY")
        if isinstance(payload, MemoryExtractionPayload):
            return payload
        if isinstance(payload, dict):
            return _validate_payload(payload)

        raise ValidationError(
            "Memory LLM output must be a structured payload",
            code="MEMORY_LLM_OUTPUT_INVALID",
            details={"payload_type": type(payload).__name__},
        )

    def _digest_payload_to_model(self, payload: object | None) -> MemoryDigestPayload:
        """把模型 parsed payload 严格转换为每日纪要响应模型。"""
        if payload is None:
            raise ValidationError("Memory LLM output is empty", code="MEMORY_LLM_OUTPUT_EMPTY")
        if isinstance(payload, MemoryDigestPayload):
            return payload
        if isinstance(payload, dict):
            try:
                return MemoryDigestPayload.model_validate(payload)
            except PydanticValidationError as exc:
                raise ValidationError(
                    "Memory LLM output does not match MemoryDigestPayload",
                    code="MEMORY_LLM_OUTPUT_INVALID",
                    details=exc.errors(include_url=False),
                ) from exc
        raise ValidationError(
            "Memory LLM output must be a structured payload",
            code="MEMORY_LLM_OUTPUT_INVALID",
            details={"payload_type": type(payload).__name__},
        )

    async def _extract_from_messages(
        self,
        *,
        messages: list[LLMMessage],
        source_text: str,
        user_id: int | None = None,
        trace_id: str | None = None,
    ) -> list[MemoryExtractionCandidate]:
        """在源文本值得抽取时调用结构化记忆模型。"""
        text = _normalize_text(source_text)
        if not _should_try_llm_extraction(text):
            return []
        payload = await self._extract_structured_payload(
            messages=messages,
            user_id=user_id,
            trace_id=trace_id,
        )
        return _dedupe_candidates(_parse_candidates(payload))

    @staticmethod
    def _build_messages(*, user_text: str, assistant_text: str | None) -> list[LLMMessage]:
        """构造记忆抽取 LLM 的 system/user messages。"""
        assistant_part = assistant_text.strip() if isinstance(assistant_text, str) else ""
        content = f"用户消息：\n{user_text}"
        if assistant_part:
            content += f"\n\nassistant 回复，仅用于理解上下文，不可作为事实来源：\n{assistant_part}"
        return [
            LLMMessage(role="system", content=_EXTRACTION_SYSTEM_PROMPT),
            LLMMessage(role="user", content=content),
        ]

    @staticmethod
    def _build_screen_observation_messages(
        *,
        observation_text: str,
        assistant_text: str | None,
        existing_digest: str | None = None,
    ) -> list[LLMMessage]:
        """构造屏幕观察每日纪要抽取的 system/user messages。"""
        assistant_part = assistant_text.strip() if isinstance(assistant_text, str) else ""
        existing_part = existing_digest.strip() if isinstance(existing_digest, str) else ""
        content = "最新屏幕观察：\n" + observation_text
        if existing_part:
            content = f"今日已有纪要：\n{existing_part}\n\n" + content
        if assistant_part:
            content += (
                "\n\nassistant 回复，仅用于理解角色当时说了什么，不可作为事实来源：\n"
                f"{assistant_part}"
            )
        return [
            LLMMessage(role="system", content=_SCREEN_OBSERVATION_EXTRACTION_SYSTEM_PROMPT),
            LLMMessage(role="user", content=content),
        ]


def _validate_payload(payload: object) -> MemoryExtractionPayload:
    """校验原始 payload 是否符合 MemoryExtractionPayload。"""
    try:
        return MemoryExtractionPayload.model_validate(payload)
    except PydanticValidationError as exc:
        raise ValidationError(
            "Memory LLM output does not match MemoryExtractionPayload",
            code="MEMORY_LLM_OUTPUT_INVALID",
            details=exc.errors(include_url=False),
        ) from exc


def _parse_candidates(payload: MemoryExtractionPayload) -> list[MemoryExtractionCandidate]:
    """把结构化 payload 中的有效候选逐条转换为领域对象，单条语义不合格不拖垮整轮。"""
    parsed: list[MemoryExtractionCandidate] = []
    for item in payload.candidates:
        reason = _candidate_rejection_reason(item)
        if reason is not None:
            logger.debug(
                "Skipping unusable extracted memory candidate type=%s reason=%s",
                item.type,
                reason,
            )
            continue
        parsed.append(_parse_candidate(item))
    return parsed


def _candidate_rejection_reason(item: MemoryExtractionCandidatePayload) -> str | None:
    if _is_unusable_memory_text(item.content):
        return "unusable_statement"
    if "CONTACT_USER" not in item.content and "SELF_BOT" not in item.content:
        return "missing_subject_marker"
    if item.type == "user_profile_fact":
        if not item.fact_type:
            return "missing_fact_type"
        if "CONTACT_USER" not in item.content:
            return "profile_fact_missing_contact_user"
    if item.type == "relationship_event" and not item.event_type:
        return "missing_event_type"
    if item.type == "explicit_note" and not item.note_type:
        return "missing_note_type"
    return None


def _parse_candidate(item: MemoryExtractionCandidatePayload) -> MemoryExtractionCandidate:
    """转换单个记忆候选，并按类型填充对应附加字段。"""
    kind = MemoryCandidateKind(item.type)
    return MemoryExtractionCandidate(
        kind=kind,
        content=item.content,
        confidence=item.confidence,
        salience=item.salience,
        reason="llm_extraction",
        fact_type=item.fact_type if kind == MemoryCandidateKind.USER_PROFILE_FACT else None,
        event_type=item.event_type if kind == MemoryCandidateKind.RELATIONSHIP_EVENT else None,
        note_type=item.note_type if kind == MemoryCandidateKind.EXPLICIT_NOTE else None,
    )


def _parse_digest_candidates(payload: MemoryDigestPayload) -> list[MemoryExtractionCandidate]:
    """把每日纪要 payload 转成领域候选，过滤语义不合格条目并只保留第一条。"""
    parsed: list[MemoryExtractionCandidate] = []
    for item in payload.candidates:
        content = item.content.strip()
        remaining_body = content.replace("CONTACT_USER", "").strip("，,、。.;； ")
        if (
            not content
            or not remaining_body
            or _is_unusable_digest_text(content)
            or "CONTACT_USER" not in content
        ):
            logger.debug("Skipping unusable screen observation digest candidate")
            continue
        parsed.append(
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content=content,
                confidence=item.confidence,
                salience=item.salience,
                reason="llm_extraction",
                event_type=item.event_type,
            )
        )
    return parsed[:1]


def _should_try_llm_extraction(text: str) -> bool:
    """前置确定性门控：跳过纯标点/表情、常见纯寒暄以及极短无事实线索消息。"""
    stripped = text.strip()
    if not stripped:
        return False

    core_chars = _ALNUM_OR_CJK_PATTERN.findall(stripped)
    if not core_chars:
        return False

    core_text = "".join(core_chars).lower()
    if core_text in _PHATIC_FILLER_WORDS:
        return False
    if len(core_text) <= 12 and _REPEATED_LAUGHTER_PATTERN.fullmatch(core_text):
        return False
    if len(core_chars) < 4:
        if any(char.isdigit() for char in core_chars):
            return True
        if any(char in _SELF_DISCLOSURE_CUES for char in core_chars):
            return True
        return False
    return True


def _normalize_text(text: str) -> str:
    """压缩空白并返回标准化文本。"""
    return " ".join(text.split()).strip()


def _ends_with_question_or_hedge_particle(text: str) -> bool:
    if text.endswith(("?", "？", "吗", "嘛", "么", "呢")):
        return True
    if text.endswith("吧") and not text.endswith(_BAR_NOUN_SUFFIXES):
        return True
    return False


def is_unusable_memory_text(text: str) -> bool:
    """过滤疑问、猜测和不确定表达，避免写入伪事实记忆（抽取与审核统一复用）。"""
    normalized = _normalize_text(text)
    if not normalized:
        return True
    if _ends_with_question_or_hedge_particle(normalized):
        return True
    blocked_markers = (
        "是不是",
        "是否",
        "有没有",
        "能不能",
        "可不可以",
        "会不会",
        "要不要",
        "什么",
        "啥",
        "哪里",
        "哪儿",
        "哪个",
        "哪些",
        "哪位",
        "哪天",
        "哪年",
        "哪家",
        "谁的",
        "是谁",
        "找谁",
        "跟谁",
        "和谁",
        "几个",
        "几点",
        "几岁",
        "几次",
        "几号",
        "几天",
        "几年",
        "几月",
        "几时",
        "多少",
        "怎么",
        "怎样",
        "为什么",
        "不确定",
        "不知道",
        "可能",
        "也许",
        "大概",
        "好像",
        "似乎",
        "应该",
        "估计",
    )
    return any(marker in normalized for marker in blocked_markers)


_is_unusable_memory_text = is_unusable_memory_text


def _is_unusable_digest_text(text: str) -> bool:
    """每日纪要允许概括性长句，只拦截疑问和明显不确定措辞。"""
    if _ends_with_question_or_hedge_particle(text):
        return True
    blocked_markers = (
        "是不是",
        "是否",
        "有没有",
        "不确定",
        "不知道",
        "可能",
        "也许",
        "大概",
        "好像",
        "似乎",
        "应该",
        "估计",
    )
    return any(marker in text for marker in blocked_markers)


def _dedupe_candidates(candidates: list[MemoryExtractionCandidate]) -> list[MemoryExtractionCandidate]:
    """按记忆类型和内容去重，保留首次出现的候选。"""
    deduped: list[MemoryExtractionCandidate] = []
    seen: set[tuple[MemoryCandidateKind, str]] = set()
    for candidate in candidates:
        key = (candidate.kind, candidate.content)
        if key in seen:
            continue
        seen.add(key)
        deduped.append(candidate)
    return deduped
