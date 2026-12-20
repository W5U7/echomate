from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import re
from typing import TYPE_CHECKING

from app.contracts.prompting import (
    IncludedPromptBlock,
    LorebookReference,
    MemoryReference,
    PromptAssemblyReport,
    PromptBlock,
    PromptMessageJSON,
)
from app.core.errors import ValidationError
from app.llm_gateway.contracts import LLMImagePart, LLMMessage, LLMTextPart
from app.prompting.token_counter import (
    estimate_message_tokens,
    estimate_text_tokens,
    trim_text_to_estimated_tokens,
)

if TYPE_CHECKING:
    from app.contracts.runtime import ContextPlan, ConversationHistoryItem


PROMPT_TIMEZONE = timezone(timedelta(hours=8), name="Asia/Shanghai")
CONTACT_USER_TO_SELF_BOT = "CONTACT_USER -> SELF_BOT"
SELF_BOT_TO_CONTACT_USER = "SELF_BOT -> CONTACT_USER"

DEFAULT_MAX_INPUT_TOKENS = 16000
DEFAULT_SAFETY_MARGIN_RATIO = 0.10
MESSAGE_ENVELOPE_OVERHEAD_TOKENS = 4
DEFAULT_BLOCK_TOKEN_BUDGETS: dict[str, int] = {
    "character_identity": 3000,
    "speaking_style": 1000,
    "user_known_profile": 400,
    "proactive_context": 1200,
    "relevant_user_facts": 1600,
    "triggered_lorebook_entries": 2000,
    "conversation_summary": 1200,
}
DYNAMIC_TRIM_ORDER: tuple[str, ...] = (
    "conversation_summary",
    "triggered_lorebook_entries",
    "relevant_user_facts",
    "proactive_context",
)


@dataclass(slots=True)
class PromptAssemblyResult:
    """最终传给模型的 messages 以及可选的审计报告（生产关闭 trace 时为 None）。"""

    messages: list[LLMMessage]
    report: PromptAssemblyReport | None = None


@dataclass(slots=True)
class _FittedBlock:
    name: str
    content: str
    tokens: int
    placement: str


class PromptAssembler:
    """把 ContextPlan 转换成项目自有 LLM messages。

    ContextPlanner 负责选择上下文块，Assembler 负责块级与全局 token 预算控制、
    最近历史包装与截断、当前消息包装，以及生成可持久化的 prompt report。
    """

    def __init__(
        self,
        *,
        max_input_tokens: int = DEFAULT_MAX_INPUT_TOKENS,
        safety_margin_ratio: float = DEFAULT_SAFETY_MARGIN_RATIO,
        block_token_budgets: Mapping[str, int] | None = None,
    ) -> None:
        if max_input_tokens <= 0:
            raise ValueError("max_input_tokens must be positive")
        if not 0.0 <= safety_margin_ratio < 1.0:
            raise ValueError("safety_margin_ratio must be in [0.0, 1.0)")
        self._max_input_tokens = int(max_input_tokens)
        self._safety_margin_ratio = float(safety_margin_ratio)
        self._block_token_budgets = {
            **DEFAULT_BLOCK_TOKEN_BUDGETS,
            **({key: int(value) for key, value in block_token_budgets.items()} if block_token_budgets else {}),
        }

    def assemble(
        self,
        *,
        context_plan: ContextPlan,
        model_name: str | None = None,
        build_report: bool = True,
    ) -> PromptAssemblyResult:
        """组装本轮模型输入，并按需生成 prompt 追踪报告。"""
        effective_budget = max(1, int(self._max_input_tokens * (1.0 - self._safety_margin_ratio)))

        system_blocks: list[_FittedBlock] = []
        post_history_blocks: list[_FittedBlock] = []
        for block in context_plan.blocks:
            content = self._fit_block(block)
            if not content:
                continue
            fitted = _FittedBlock(
                name=block.name,
                content=content,
                tokens=estimate_text_tokens(content),
                placement=block.placement,
            )
            if block.placement == "post_history":
                post_history_blocks.append(fitted)
            else:
                system_blocks.append(fitted)

        current_user_content: str | None = None
        current_user_tokens = 0
        if context_plan.state.turn_kind == "user":
            current_user_content = self._with_message_header(
                scope="当前消息",
                direction=CONTACT_USER_TO_SELF_BOT,
                value=context_plan.state.current_message_time,
                content=context_plan.state.current_user_message,
            )
            current_user_content = self._with_current_output_reminder(current_user_content)
            current_user_tokens = estimate_text_tokens(current_user_content)

        fixed_tokens = self._fixed_prompt_tokens(
            system_blocks=system_blocks,
            post_history_blocks=post_history_blocks,
            current_user_tokens=current_user_tokens,
            has_current_user=current_user_content is not None,
        )
        if fixed_tokens > effective_budget:
            self._shrink_dynamic_blocks(
                post_history_blocks=post_history_blocks,
                overflow=fixed_tokens - effective_budget,
            )
            fixed_tokens = self._fixed_prompt_tokens(
                system_blocks=system_blocks,
                post_history_blocks=post_history_blocks,
                current_user_tokens=current_user_tokens,
                has_current_user=current_user_content is not None,
            )

        remaining_history_budget = max(0, effective_budget - fixed_tokens)
        history_items, history_tokens = self._build_recent_history(
            context_plan.history_messages,
            max_tokens=remaining_history_budget,
        )

        included_blocks: list[IncludedPromptBlock] = (
            [IncludedPromptBlock(name=item.name, tokens=item.tokens) for item in system_blocks]
            if build_report
            else []
        )
        messages: list[LLMMessage] = [
            LLMMessage(role="system", content="\n\n".join(item.content for item in system_blocks))
        ]
        messages.extend(history_items)
        if build_report and history_items:
            included_blocks.append(
                IncludedPromptBlock(name="recent_dialogue", tokens=history_tokens, role="history")
            )

        if post_history_blocks:
            messages.append(
                LLMMessage(
                    role="system",
                    content="\n\n".join(item.content for item in post_history_blocks),
                )
            )
            if build_report:
                included_blocks.extend(
                    IncludedPromptBlock(name=item.name, tokens=item.tokens)
                    for item in post_history_blocks
                )

        if current_user_content is not None:
            messages.append(LLMMessage(role="user", content=current_user_content))
            if build_report:
                included_blocks.append(
                    IncludedPromptBlock(
                        name="current_user_message",
                        tokens=current_user_tokens,
                        role="user",
                    )
                )

        if not build_report:
            return PromptAssemblyResult(messages=messages, report=None)

        synced_memory_refs = self._sync_memory_refs(
            context_plan.included_memory_refs,
            original_blocks=context_plan.blocks,
            surviving_blocks=system_blocks + post_history_blocks,
        )
        synced_lorebook_refs = self._sync_lorebook_refs(
            context_plan.included_lorebook_refs,
            original_blocks=context_plan.blocks,
            surviving_blocks=system_blocks + post_history_blocks,
        )

        report = self.build_report(
            trace_id=context_plan.state.trace_id,
            user_id=context_plan.state.user_id,
            character_id=context_plan.state.character_id,
            conversation_id=context_plan.state.conversation_id,
            model_name=model_name,
            messages=messages,
            included_blocks=included_blocks,
            included_memory_refs=synced_memory_refs,
            included_lorebook_refs=synced_lorebook_refs,
            recent_history_count=len(history_items),
        )
        return PromptAssemblyResult(messages=messages, report=report)

    @classmethod
    def build_report(
        cls,
        *,
        trace_id: str | None,
        user_id: int,
        character_id: int,
        conversation_id: int,
        model_name: str | None,
        messages: list[LLMMessage],
        included_blocks: list[IncludedPromptBlock],
        included_memory_refs: list[MemoryReference] | None = None,
        included_lorebook_refs: list[LorebookReference] | None = None,
        recent_history_count: int = 0,
    ) -> PromptAssemblyReport:
        """统一构造脱敏后的 PromptAssemblyReport，供普通对话与多模态观察复用。"""
        return PromptAssemblyReport(
            trace_id=trace_id,
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            model_name=model_name,
            total_input_tokens=estimate_message_tokens(messages),
            prompt_messages=cls.serialize_messages(messages),
            included_blocks=included_blocks,
            included_memory_refs=list(included_memory_refs or []),
            included_lorebook_refs=list(included_lorebook_refs or []),
            recent_history_count=recent_history_count,
        )

    @staticmethod
    def _sync_memory_refs(
        refs: list[MemoryReference],
        *,
        original_blocks: list[PromptBlock],
        surviving_blocks: list[_FittedBlock],
    ) -> list[MemoryReference]:
        if not refs:
            return []
        block_contents = [
            item.content for item in surviving_blocks if item.name == "relevant_user_facts"
        ]
        if not block_contents:
            return []
        original_joined = "\n".join(
            block.content for block in original_blocks if block.name == "relevant_user_facts"
        )
        joined = "\n".join(block_contents)
        if not re.search(r":\d+\]", original_joined):
            return list(refs)
        return [ref for ref in refs if f":{ref.memory_id}]" in joined]

    @staticmethod
    def _sync_lorebook_refs(
        refs: list[LorebookReference],
        *,
        original_blocks: list[PromptBlock],
        surviving_blocks: list[_FittedBlock],
    ) -> list[LorebookReference]:
        if not refs:
            return []
        block_contents = [
            item.content for item in surviving_blocks if item.name == "triggered_lorebook_entries"
        ]
        if not block_contents:
            return []
        original_joined = "\n".join(
            block.content for block in original_blocks if block.name == "triggered_lorebook_entries"
        )
        joined = "\n".join(block_contents)
        if not re.search(r"- \[\d+\]", original_joined):
            return list(refs)
        return [ref for ref in refs if f"- [{ref.entry_id}]" in joined]

    def _fit_block(self, block: PromptBlock) -> str:
        """按块级预算裁剪 block 内容，避免单个动态或配置块撑爆上下文窗口。"""
        content = block.content.strip()
        if not content:
            return ""
        budget = self._block_token_budgets.get(block.name)
        if budget is not None and budget > 0 and estimate_text_tokens(content) > budget:
            return trim_text_to_estimated_tokens(content, budget)
        return content

    @staticmethod
    def _fixed_prompt_tokens(
        *,
        system_blocks: list[_FittedBlock],
        post_history_blocks: list[_FittedBlock],
        current_user_tokens: int,
        has_current_user: bool,
    ) -> int:
        total = sum(item.tokens for item in system_blocks) + MESSAGE_ENVELOPE_OVERHEAD_TOKENS
        if post_history_blocks:
            total += sum(item.tokens for item in post_history_blocks) + MESSAGE_ENVELOPE_OVERHEAD_TOKENS
        if has_current_user:
            total += current_user_tokens + MESSAGE_ENVELOPE_OVERHEAD_TOKENS
        return total

    @staticmethod
    def _shrink_dynamic_blocks(
        *,
        post_history_blocks: list[_FittedBlock],
        overflow: int,
    ) -> None:
        """当固定块+动态块超出全局预算时，按既定优先级裁剪或丢弃低优先级动态块。"""
        remaining_overflow = overflow
        for target_name in DYNAMIC_TRIM_ORDER:
            if remaining_overflow <= 0:
                break
            for index, block in enumerate(post_history_blocks):
                if block.name != target_name:
                    continue
                if block.tokens <= remaining_overflow:
                    remaining_overflow -= block.tokens
                    post_history_blocks.pop(index)
                else:
                    new_budget = max(1, block.tokens - remaining_overflow)
                    trimmed = trim_text_to_estimated_tokens(block.content, new_budget)
                    if not trimmed:
                        remaining_overflow -= block.tokens
                        post_history_blocks.pop(index)
                    else:
                        new_tokens = estimate_text_tokens(trimmed)
                        saved = max(0, block.tokens - new_tokens)
                        block.content = trimmed
                        block.tokens = new_tokens
                        remaining_overflow = max(0, remaining_overflow - saved)
                break

    def _build_recent_history(
        self,
        history_messages: list[ConversationHistoryItem],
        *,
        max_tokens: int | None = None,
    ) -> tuple[list[LLMMessage], int]:
        """保留有效的 user/assistant 历史消息；超预算时优先保留最近消息并统一 token 统计口径。"""
        prepared: list[tuple[LLMMessage, int]] = []
        for item in history_messages:
            content = item.content.strip()
            if not content:
                raise ValidationError(
                    "History message content cannot be empty",
                    code="INVALID_PROMPT_HISTORY",
                )

            direction = SELF_BOT_TO_CONTACT_USER if item.sender_type == "assistant" else CONTACT_USER_TO_SELF_BOT
            headered = self._with_message_header(
                scope="历史消息",
                direction=direction,
                value=item.created_at,
                content=content,
            )
            wrapped = self._as_history_context(headered)
            tokens = estimate_text_tokens(wrapped)
            role = "assistant" if item.sender_type == "assistant" else "user"
            prepared.append((LLMMessage(role=role, content=wrapped), tokens))

        if max_tokens is None:
            return [msg for msg, _ in prepared], sum(tokens for _, tokens in prepared)

        selected_reversed: list[tuple[LLMMessage, int]] = []
        used_budget = 0
        for message, tokens in reversed(prepared):
            cost = tokens + MESSAGE_ENVELOPE_OVERHEAD_TOKENS
            if used_budget + cost > max_tokens:
                break
            selected_reversed.append((message, tokens))
            used_budget += cost

        selected_reversed.reverse()
        selected_messages = [msg for msg, _ in selected_reversed]
        selected_tokens = sum(tokens for _, tokens in selected_reversed)
        return selected_messages, selected_tokens

    @staticmethod
    def _as_history_context(content: str) -> str:
        """把一条历史消息包装为只可参考、不可复述的上下文。"""
        return "\n".join(
            [
                "历史消息记录，仅供上下文参考：",
                content,
            ]
        )

    @staticmethod
    def _with_current_output_reminder(content: str) -> str:
        """在当前消息末尾追加结构化 JSON 输出提醒。"""
        return "\n\n".join(
            [
                content,
                "只输出 JSON，visible_text 不要包含消息头。",
            ]
        )

    @staticmethod
    def _with_message_header(*, scope: str, direction: str, value: datetime | None, content: str) -> str:
        """给历史或当前消息加上范围、方向和时间标签。"""
        formatted_time = PromptAssembler._format_message_time(value)
        header = f"[{scope}][{direction}]"
        if formatted_time:
            header = f"{header}[时间={formatted_time}]"
        return f"{header}\n{content}"

    @staticmethod
    def _format_message_time(value: datetime | None) -> str:
        """把消息时间统一转为上海时区 ISO 字符串。"""
        if isinstance(value, datetime):
            if value.tzinfo is None:
                value = value.replace(tzinfo=PROMPT_TIMEZONE)
            else:
                value = value.astimezone(PROMPT_TIMEZONE)
            return value.isoformat()
        return ""

    @staticmethod
    def serialize_messages(messages: list[LLMMessage]) -> list[dict[str, PromptMessageJSON]]:
        """把项目消息转换成结构化日志报告格式，并脱敏多模态图像。"""
        serialized: list[dict[str, PromptMessageJSON]] = []
        for index, message in enumerate(messages):
            content = PromptAssembler._serialize_message_content(message.content)
            serialized.append(
                {
                    "index": index,
                    "role": message.role,
                    "content": content,
                    "tokens": estimate_message_tokens([message]),
                }
            )
        return serialized

    @staticmethod
    def _serialize_message_content(content: object) -> PromptMessageJSON:
        """递归序列化消息内容并脱敏图像 DataURL，确保 prompt report 安全可 JSON 化。"""
        if content is None or isinstance(content, str | int | float | bool):
            return content
        if isinstance(content, LLMTextPart):
            return {"type": "text", "text": content.text}
        if isinstance(content, LLMImagePart):
            return {
                "type": "image_summary",
                "detail": content.detail,
                "bytes_approx": _approx_image_url_bytes(content.url),
            }
        if isinstance(content, (list, tuple)):
            return [PromptAssembler._serialize_message_content(item) for item in content]
        if isinstance(content, dict):
            return {str(key): PromptAssembler._serialize_message_content(value) for key, value in content.items()}
        raise ValidationError(
            f"Unsupported prompt message content type: {type(content).__name__}",
            code="UNSUPPORTED_PROMPT_MESSAGE_CONTENT",
        )


def _approx_image_url_bytes(url: str) -> int:
    if url.startswith("data:") and ";base64," in url:
        encoded = url.split(";base64,", 1)[1]
        return max(0, (len(encoded) * 3) // 4)
    return len(url.encode("utf-8"))
