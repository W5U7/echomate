from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING

from app.contracts.prompting import (
    IncludedPromptBlock,
    PromptAssemblyReport,
    PromptBlock,
    PromptMessageJSON,
)
from app.core.errors import ValidationError
from app.llm_gateway.contracts import LLMImagePart, LLMMessage, LLMTextPart
from app.prompting.token_counter import estimate_message_tokens, estimate_text_tokens

if TYPE_CHECKING:
    from app.contracts.runtime import ContextPlan, ConversationHistoryItem


PROMPT_TIMEZONE = timezone(timedelta(hours=8), name="Asia/Shanghai")
CONTACT_USER_TO_SELF_BOT = "CONTACT_USER -> SELF_BOT"
SELF_BOT_TO_CONTACT_USER = "SELF_BOT -> CONTACT_USER"
@dataclass(slots=True)
class PromptAssemblyResult:
    """最终传给模型的 messages 以及对应的审计报告。"""

    messages: list[LLMMessage]
    report: PromptAssemblyReport


class PromptAssembler:
    """把 ContextPlan 转换成项目自有 LLM messages。

    ContextPlanner 负责选择上下文块，Assembler 负责最近历史包装、当前消息包装，
    以及生成可持久化的 prompt report。
    """

    def assemble(
        self,
        *,
        context_plan: ContextPlan,
        model_name: str | None = None,
    ) -> PromptAssemblyResult:
        """组装本轮模型输入，并同步生成 prompt 追踪报告。"""
        included_blocks: list[IncludedPromptBlock] = []
        post_history_included_blocks: list[IncludedPromptBlock] = []

        system_parts: list[str] = []
        post_history_system_parts: list[str] = []
        for block in context_plan.blocks:
            content = self._fit_block(block)
            if not content:
                continue
            tokens = estimate_text_tokens(content)
            included_block = IncludedPromptBlock(name=block.name, tokens=tokens)
            if block.placement == "post_history":
                post_history_system_parts.append(content)
                post_history_included_blocks.append(included_block)
            else:
                system_parts.append(content)
                included_blocks.append(included_block)

        messages: list[LLMMessage] = [
            LLMMessage(role="system", content="\n\n".join(system_parts))
        ]
        history_items, history_tokens = self._build_recent_history(context_plan.history_messages)
        messages.extend(history_items)
        if history_items:
            included_blocks.append(
                IncludedPromptBlock(name="recent_dialogue", tokens=history_tokens, role="history")
            )

        if post_history_system_parts:
            messages.append(
                LLMMessage(
                    role="system",
                    content="\n\n".join(post_history_system_parts),
                )
            )
            included_blocks.extend(post_history_included_blocks)

        if context_plan.state.turn_kind == "user":
            current_user_content = self._with_message_header(
                scope="当前消息",
                direction=CONTACT_USER_TO_SELF_BOT,
                value=context_plan.state.current_message_time,
                content=context_plan.state.current_user_message,
            )
            current_user_content = self._with_current_output_reminder(current_user_content)
            messages.append(LLMMessage(role="user", content=current_user_content))
            included_blocks.append(
                IncludedPromptBlock(
                    name="current_user_message",
                    tokens=estimate_text_tokens(current_user_content),
                    role="user",
                )
            )

        report = PromptAssemblyReport(
            trace_id=context_plan.state.trace_id,
            user_id=context_plan.state.user_id,
            character_id=context_plan.state.character_id,
            conversation_id=context_plan.state.conversation_id,
            model_name=model_name,
            total_input_tokens=estimate_message_tokens(messages),
            prompt_messages=self._serialize_messages(messages),
            included_blocks=included_blocks,
            included_memory_refs=context_plan.included_memory_refs,
            included_lorebook_refs=context_plan.included_lorebook_refs,
            recent_history_count=len(history_items),
        )
        return PromptAssemblyResult(messages=messages, report=report)

    def _fit_block(self, block: PromptBlock) -> str:
        """返回 block 内容，不做长度截断。"""
        return block.content.strip()

    def _build_recent_history(
        self,
        history_messages: list[ConversationHistoryItem],
    ) -> tuple[list[LLMMessage], int]:
        """保留有效的 user/assistant 历史消息，并估算 token 数。"""
        selected: list[LLMMessage] = []
        selected_tokens = 0

        for item in history_messages:
            content = item.content.strip()
            if not content:
                raise ValidationError(
                    "History message content cannot be empty",
                    code="INVALID_PROMPT_HISTORY",
                )

            direction = SELF_BOT_TO_CONTACT_USER if item.sender_type == "assistant" else CONTACT_USER_TO_SELF_BOT
            content = self._with_message_header(
                scope="历史消息",
                direction=direction,
                value=item.created_at,
                content=content,
            )
            tokens = estimate_text_tokens(content)

            role = "assistant" if item.sender_type == "assistant" else "user"
            selected.append(
                LLMMessage(
                    role=role,
                    content=self._as_history_context(content),
                )
            )
            selected_tokens += tokens

        return selected, selected_tokens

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
    def _serialize_messages(messages: list[LLMMessage]) -> list[dict[str, PromptMessageJSON]]:
        """把项目消息转换成保持现有字段语义的调试报告结构，并脱敏多模态图像。"""
        serialized: list[dict[str, PromptMessageJSON]] = []
        for index, message in enumerate(messages):
            content = PromptAssembler._serialize_message_content(message.content)
            serialized.append(
                {
                    "index": index,
                    "role": message.role,
                    "type": PromptAssembler._legacy_message_type(message),
                    "content": content,
                    "tokens": estimate_message_tokens([message]),
                }
            )
        return serialized

    @staticmethod
    def _legacy_message_type(message: LLMMessage) -> str:
        """迁移期保持已有 Prompt Debug type 字段不变。"""
        return {
            "system": "SystemMessage",
            "user": "HumanMessage",
            "assistant": "AIMessage",
        }[message.role]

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
