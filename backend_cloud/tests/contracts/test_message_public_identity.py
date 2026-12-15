"""Message 公共入口的懒加载与契约边界测试。"""

from __future__ import annotations

import subprocess
import sys

from app.contracts import message as message_contracts
from app.message import public as message_public


def test_message_contracts_are_not_reexported_by_public() -> None:
    """DTO 和 Protocol 必须从 contracts 消费，不再经 public 重导出。"""
    for name in message_contracts.__all__:
        assert name not in message_public.__all__


def test_message_public_does_not_eagerly_import_concrete_modules() -> None:
    """新 Python 进程中加载公共边界不会提前加载 Processor、Worker 或 Redis。"""
    code = """
import sys
from app.message import public

heavy_modules = (
    'app.message.chunking.reply_chunker',
    'app.message.factory.inbound_factory',
    'app.message.processor.processor',
    'app.message.sender.message_sender',
    'app.message.sender.payloads',
    'app.message.sender.publisher',
    'app.message.window.redis_cache',
    'app.message.worker.window_worker',
)
assert all(name not in sys.modules for name in heavy_modules)

assert public.ReplyChunker.__name__ == 'ReplyChunker'
assert 'app.message.chunking.reply_chunker' in sys.modules
"""
    result = subprocess.run(
        [sys.executable, "-c", code],
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr or result.stdout
