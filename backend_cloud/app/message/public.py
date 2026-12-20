"""Message 模块对其他业务模块公开的稳定入口。"""

from __future__ import annotations

from importlib import import_module
from typing import TYPE_CHECKING

from app.message.application.runtime_policies import (
    resolve_chunk_timing,
    resolve_merge_window_seconds,
)

if TYPE_CHECKING:
    from app.message.chunking.reply_chunker import ReplyChunker
    from app.message.factory.inbound_factory import InboundMessageFactory
    from app.message.processor.history_compressor import ConversationHistoryCompressor
    from app.message.processor.history_summary import SummaryRunner
    from app.message.processor.processor import MessageProcessor
    from app.message.processor.reply_sanitizer import ReplySanitizer
    from app.message.sender.message_sender import MessageSender
    from app.message.sender.publisher import SSEEventPublisher
    from app.message.window.redis_cache import RedisMessageWindowCache


_LAZY_EXPORTS: dict[str, tuple[str, str]] = {
    "ConversationHistoryCompressor": (
        "app.message.processor.history_compressor",
        "ConversationHistoryCompressor",
    ),
    "InboundMessageFactory": (
        "app.message.factory.inbound_factory",
        "InboundMessageFactory",
    ),
    "MessageProcessor": ("app.message.processor.processor", "MessageProcessor"),
    "MessageSender": ("app.message.sender.message_sender", "MessageSender"),
    "RedisMessageWindowCache": (
        "app.message.window.redis_cache",
        "RedisMessageWindowCache",
    ),
    "ReplyChunker": ("app.message.chunking.reply_chunker", "ReplyChunker"),
    "ReplySanitizer": (
        "app.message.processor.reply_sanitizer",
        "ReplySanitizer",
    ),
    "SSEEventPublisher": ("app.message.sender.publisher", "SSEEventPublisher"),
    "SummaryRunner": ("app.message.processor.history_summary", "SummaryRunner"),
}


def __getattr__(name: str) -> object:
    """按需加载重量级实现，避免公共入口在导入期形成 Service 循环。"""
    target = _LAZY_EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module_name, attribute_name = target
    value = getattr(import_module(module_name), attribute_name)
    globals()[name] = value
    return value


def __dir__() -> list[str]:
    """让交互式检查能够看到尚未触发加载的稳定公共名称。"""
    return sorted({*globals(), *_LAZY_EXPORTS})


__all__ = [
    "ConversationHistoryCompressor",
    "InboundMessageFactory",
    "MessageProcessor",
    "MessageSender",
    "RedisMessageWindowCache",
    "ReplyChunker",
    "ReplySanitizer",
    "SSEEventPublisher",
    "SummaryRunner",
    "resolve_chunk_timing",
    "resolve_merge_window_seconds",
]
