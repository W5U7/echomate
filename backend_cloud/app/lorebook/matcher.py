from __future__ import annotations

from dataclasses import replace
import logging
import re
from typing import NoReturn

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.runtime import CharacterRuntimeState, TriggeredLorebookEntry
from app.core.errors import ValidationError
from app.lorebook.repository import LorebookRepository
from app.models.lorebook import LorebookEntry
from app.prompting.token_counter import estimate_text_tokens


logger = logging.getLogger(__name__)

LOREBOOK_TRIGGER_TYPES = {"keyword", "regex", "always"}
DEFAULT_LOREBOOK_MAX_TOTAL_TOKENS = 2000
MAX_LOREBOOK_REGEX_LENGTH = 256
# 拦截典型的灾难性回溯（嵌套量词，如 (a+)+ / (.*)* / ([a-z]+){2,}）
_NESTED_QUANTIFIER_RE = re.compile(r"\((?:[^()\\]|\\.)*[+*}\?]\)[\s]*[+*{]")


class LorebookMatcher:
    """按当前角色消息匹配可注入 Prompt 的 lorebook 条目。"""

    def __init__(
        self,
        *,
        repository: LorebookRepository | None = None,
        max_candidates: int = 100,
        max_entries: int = 6,
        max_total_tokens: int = DEFAULT_LOREBOOK_MAX_TOTAL_TOKENS,
        strict: bool = False,
    ) -> None:
        """初始化 lorebook 仓储依赖、候选/命中数量上限、全局预算及容错模式。"""
        self._repository = repository or LorebookRepository()
        self._max_candidates = max(1, int(max_candidates))
        self._max_entries = max(1, int(max_entries))
        self._max_total_tokens = max(1, int(max_total_tokens))
        self._strict = bool(strict)

    async def match(
        self,
        db: AsyncSession,
        *,
        state: CharacterRuntimeState,
    ) -> list[TriggeredLorebookEntry]:
        """读取启用的 lorebook 条目，单条容错筛选，并按优先级在全局 token 预算内贪心装填。"""
        rows = await self._repository.list_enabled_entries(
            db,
            character_id=state.character_id,
            limit=self._max_candidates,
        )
        query = state.retrieval_query or state.current_user_message or ""
        matched: list[TriggeredLorebookEntry] = []
        for row in rows:
            try:
                entry = self._match_row(row, query=query)
            except ValidationError as exc:
                if self._strict:
                    raise
                logger.warning(
                    "Skipping invalid lorebook entry entry_id=%s code=%s: %s",
                    getattr(row, "id", None),
                    exc.code,
                    exc.message,
                )
                continue
            if entry is not None:
                matched.append(entry)

        matched.sort(key=lambda item: (item.priority, len(item.matched_keys), item.entry_id), reverse=True)
        return self._select_within_budget(matched)

    def _select_within_budget(
        self,
        entries: list[TriggeredLorebookEntry],
    ) -> list[TriggeredLorebookEntry]:
        """按优先级贪心装填，确保总命中条数与估算总 token 不超过全局预算上限。"""
        selected: list[TriggeredLorebookEntry] = []
        remaining_tokens = self._max_total_tokens
        for entry in entries:
            if len(selected) >= self._max_entries or remaining_tokens <= 0:
                break
            entry_cost = min(entry.token_budget, max(1, estimate_text_tokens(entry.content)))
            if entry_cost <= remaining_tokens:
                selected.append(entry)
                remaining_tokens -= entry_cost
            elif not selected:
                selected.append(replace(entry, token_budget=remaining_tokens))
                remaining_tokens = 0
        return selected

    def _match_row(self, row: LorebookEntry, *, query: str) -> TriggeredLorebookEntry | None:
        """校验单条 lorebook 记录，并在触发条件命中时转换为运行时条目。"""
        if not _require_bool(row.enabled, field_name="enabled", entry_id=row.id):
            return None

        content = _strip_text(row.content, field_name="content", entry_id=row.id)
        if not content:
            return None

        entry_id = _require_positive_int(row.id, field_name="id", entry_id=row.id)
        title = _require_non_empty_text(row.title, field_name="title", entry_id=entry_id)
        priority = _require_int_range(row.priority, field_name="priority", min_value=0, max_value=100, entry_id=entry_id)
        token_budget = _require_int_range(
            row.token_budget,
            field_name="token_budget",
            min_value=1,
            max_value=2000,
            entry_id=entry_id,
        )
        trigger_type = _normalize_trigger_type(row.trigger_type, entry_id=row.id)
        matched_keys = self._matched_keys(row, query=query, trigger_type=trigger_type)
        if trigger_type != "always" and not matched_keys:
            return None

        return TriggeredLorebookEntry(
            entry_id=entry_id,
            title=title,
            content=content,
            priority=priority,
            token_budget=token_budget,
            trigger_type=trigger_type,
            matched_keys=matched_keys,
            source=row,
        )

    @staticmethod
    def _matched_keys(row: LorebookEntry, *, query: str, trigger_type: str) -> list[str]:
        """根据触发类型返回当前消息命中的关键词或正则模式。"""
        if trigger_type == "always":
            return ["always"]
        if trigger_type == "regex":
            pattern = _require_regex_pattern(row.regex_pattern, entry_id=row.id)
            try:
                return [pattern] if re.search(pattern, query, flags=re.IGNORECASE) else []
            except re.error as exc:
                raise ValidationError(
                    "Stored lorebook regex pattern is invalid",
                    code="LOREBOOK_REGEX_PATTERN_INVALID",
                ) from exc

        lowered_query = query.lower()
        keys = _require_trigger_keys(row.trigger_keys, entry_id=row.id)
        matched: list[str] = []
        for key in keys:
            if key.lower() in lowered_query:
                matched.append(key)
        return matched


def _strip_text(value: object, *, field_name: str, entry_id: object) -> str:
    """读取 lorebook 文本字段并去除首尾空白。"""
    if not isinstance(value, str):
        _raise_invalid(field_name=field_name, code="LOREBOOK_ENTRY_TEXT_INVALID", entry_id=entry_id)
    return value.strip()


def _require_non_empty_text(value: object, *, field_name: str, entry_id: object) -> str:
    """校验 lorebook 文本字段必须是非空字符串。"""
    text = _strip_text(value, field_name=field_name, entry_id=entry_id)
    if not text:
        _raise_invalid(field_name=field_name, code="LOREBOOK_ENTRY_TEXT_INVALID", entry_id=entry_id)
    return text


def _require_bool(value: object, *, field_name: str, entry_id: object) -> bool:
    """校验 lorebook 布尔字段类型。"""
    if not isinstance(value, bool):
        _raise_invalid(field_name=field_name, code="LOREBOOK_ENTRY_BOOL_INVALID", entry_id=entry_id)
    return value


def _require_positive_int(value: object, *, field_name: str, entry_id: object) -> int:
    """校验 lorebook 正整数主键字段。"""
    if isinstance(value, bool) or not isinstance(value, int):
        _raise_invalid(field_name=field_name, code="LOREBOOK_ENTRY_ID_INVALID", entry_id=entry_id)
    parsed = value
    if parsed <= 0:
        _raise_invalid(field_name=field_name, code="LOREBOOK_ENTRY_ID_INVALID", entry_id=entry_id)
    return parsed


def _require_int_range(value: object, *, field_name: str, min_value: int, max_value: int, entry_id: object) -> int:
    """校验 lorebook 整数字段必须落在指定范围内。"""
    parsed = _require_int(value, field_name=field_name, entry_id=entry_id)
    if parsed < min_value or parsed > max_value:
        _raise_invalid(field_name=field_name, code="LOREBOOK_ENTRY_NUMBER_INVALID", entry_id=entry_id)
    return parsed


def _require_int(value: object, *, field_name: str, entry_id: object) -> int:
    """校验 lorebook 字段必须是整数且不能是布尔值。"""
    if isinstance(value, bool) or not isinstance(value, int):
        _raise_invalid(field_name=field_name, code="LOREBOOK_ENTRY_NUMBER_INVALID", entry_id=entry_id)
    return value


def _normalize_trigger_type(value: object, *, entry_id: object) -> str:
    """规范化并校验 lorebook 触发类型。"""
    trigger_type = _require_non_empty_text(value, field_name="trigger_type", entry_id=entry_id).lower()
    if trigger_type not in LOREBOOK_TRIGGER_TYPES:
        _raise_invalid(field_name="trigger_type", code="LOREBOOK_TRIGGER_TYPE_INVALID", entry_id=entry_id)
    return trigger_type


def _require_regex_pattern(value: object, *, entry_id: object) -> str:
    """校验正则触发条目必须配置安全、有界的正则表达式（防止 ReDoS）。"""
    pattern = _strip_text(value, field_name="regex_pattern", entry_id=entry_id) if value is not None else ""
    if not pattern:
        _raise_invalid(field_name="regex_pattern", code="LOREBOOK_REGEX_PATTERN_REQUIRED", entry_id=entry_id)
    if len(pattern) > MAX_LOREBOOK_REGEX_LENGTH or _NESTED_QUANTIFIER_RE.search(pattern):
        _raise_invalid(field_name="regex_pattern", code="LOREBOOK_REGEX_PATTERN_INVALID", entry_id=entry_id)
    return pattern


def _require_trigger_keys(value: object, *, entry_id: object) -> list[str]:
    """校验关键词触发条目必须包含至少一个有效关键词。"""
    if not isinstance(value, list):
        _raise_invalid(field_name="trigger_keys", code="LOREBOOK_TRIGGER_KEYS_INVALID", entry_id=entry_id)

    keys: list[str] = []
    for item in value:
        text = _strip_text(item, field_name="trigger_keys", entry_id=entry_id)
        if text:
            keys.append(text)
    if not keys:
        _raise_invalid(field_name="trigger_keys", code="LOREBOOK_TRIGGER_KEYS_INVALID", entry_id=entry_id)
    return keys


def _raise_invalid(*, field_name: str, code: str, entry_id: object) -> NoReturn:
    """抛出带字段名和条目 ID 的 lorebook 配置错误。"""
    entry_text = f" entry_id={entry_id}" if isinstance(entry_id, int) and not isinstance(entry_id, bool) else ""
    raise ValidationError(
        f"Lorebook entry field '{field_name}' is invalid{entry_text}",
        code=code,
    )
