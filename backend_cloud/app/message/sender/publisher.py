from __future__ import annotations

import json
from collections.abc import AsyncGenerator
from datetime import datetime, timezone
from uuid import uuid4

from redis.asyncio import Redis
from redis.asyncio import from_url as redis_from_url

from app.core.config import settings
from app.core.errors import ValidationError


class SSEEventPublisher:
    """基于 Redis Stream 的用户级 SSE 事件发布器。

    MessageSender 写入 Redis Stream，API 的 /aichat/events/stream 读取同一个 stream 并编码
    成 SSE 文本。这样 worker 和 API 可以运行在不同进程里。
    """

    def __init__(self, *, redis_client: Redis | None = None) -> None:
        """初始化 Redis Stream 连接和读取参数。"""
        self._owns_redis = redis_client is None
        self._redis: Redis = redis_client or redis_from_url(settings.REDIS_URL, decode_responses=True)
        self._prefix = "sse"
        self._stream_max_len = 1000
        self._stream_ttl_seconds = 3600
        self._block_ms = 15000
        self._read_count = 32

    async def stream_events(
        self,
        user_id: int,
        *,
        last_event_id: str | None = None,
    ) -> AsyncGenerator[str, None]:
        """持续读取指定用户的 Redis Stream，并转换成 SSE 数据块。"""
        stream_key = self._stream_key(user_id)
        last_id = self._normalize_stream_id(last_event_id) or await self._latest_stream_id(stream_key)

        yield self._encode_sse(
            "connected",
            self._system_payload(message="stream connected"),
            event_id=last_id,
        )

        while True:
            entries = await self._redis.xread(
                streams={stream_key: last_id},
                count=self._read_count,
                block=self._block_ms,
            )
            if not entries:
                yield self._encode_sse("heartbeat", self._system_payload())
                continue

            for _, messages in entries:
                for message_id, fields in messages:
                    last_id = message_id
                    event = str(fields.get("event") or "message")
                    raw_data = fields.get("data")
                    try:
                        validated_raw_json = self._validate_raw_json_object(raw_data)
                    except ValidationError as exc:
                        yield self._encode_sse(
                            "error",
                            self._system_payload(
                                message=exc.message,
                                code=exc.code,
                                raw_event=event,
                            ),
                            event_id=message_id,
                        )
                        continue
                    yield self._encode_sse_raw(event, validated_raw_json, event_id=message_id)

    async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
        """向指定用户的事件 stream 写入一条聊天事件，并刷新 stream TTL 避免僵尸 key 常驻。"""
        stream_key = self._stream_key(user_id)
        await self._redis.xadd(
            stream_key,
            fields={
                "event": event,
                "data": json.dumps(data, ensure_ascii=False),
                "created_at": datetime.now(timezone.utc).isoformat(),
            },
            maxlen=self._stream_max_len,
            approximate=True,
        )
        await self._redis.expire(stream_key, self._stream_ttl_seconds)

    async def shutdown(self) -> None:
        """关闭自有 Redis 连接（共享连接由宿主统一释放）。"""
        if self._owns_redis:
            await self._redis.aclose()

    async def _latest_stream_id(self, stream_key: str) -> str:
        """读取 stream 最新 ID，作为新连接的起始游标。"""
        latest_entries = await self._redis.xrevrange(stream_key, count=1)
        if not latest_entries:
            return "0-0"
        return str(latest_entries[0][0])

    @staticmethod
    def _normalize_stream_id(value: str | None) -> str | None:
        """校验 Last-Event-ID 是否符合 Redis Stream ID 格式。"""
        if not value:
            return None

        stream_id = value.strip()
        if not stream_id:
            return None

        parts = stream_id.split("-", 1)
        if len(parts) != 2:
            return None
        if not parts[0].isdigit() or not parts[1].isdigit():
            return None
        return stream_id

    @staticmethod
    def _validate_raw_json_object(raw_data: object) -> str:
        """校验 Redis Stream 中的 data 字段为合法 JSON 对象，直接透传原串避免二次序列化。"""
        if not isinstance(raw_data, str):
            raise ValidationError("SSE stream data field is missing", code="INVALID_SSE_EVENT_PAYLOAD")
        try:
            value = json.loads(raw_data)
        except json.JSONDecodeError as exc:
            raise ValidationError("SSE stream data is invalid JSON", code="INVALID_SSE_EVENT_PAYLOAD") from exc
        if not isinstance(value, dict):
            raise ValidationError("SSE stream data must be a JSON object", code="INVALID_SSE_EVENT_PAYLOAD")
        return raw_data.replace("\r", " ").replace("\n", " ")

    @staticmethod
    def _encode_sse_raw(event: str, raw_json: str, *, event_id: str | None = None) -> str:
        lines: list[str] = []
        if event_id:
            lines.append(f"id: {event_id}")
        lines.append(f"event: {event}")
        lines.append(f"data: {raw_json}")
        return "\n".join(lines) + "\n\n"

    @staticmethod
    def _encode_sse(event: str, data: dict[str, object], *, event_id: str | None = None) -> str:
        """把事件名和 JSON payload 编码成 text/event-stream 格式。"""
        return SSEEventPublisher._encode_sse_raw(
            event,
            json.dumps(data, ensure_ascii=False),
            event_id=event_id,
        )

    @staticmethod
    def _system_payload(
        *,
        message: str | None = None,
        code: str | None = None,
        raw_event: str | None = None,
    ) -> dict[str, object]:
        """构造 connected、heartbeat 或 stream 错误等系统事件 payload。"""
        payload: dict[str, object] = {
            "event_id": f"evt_{uuid4().hex}",
            "ts": datetime.now(timezone.utc).isoformat(),
        }
        if message is not None:
            payload["message"] = message
        if code is not None:
            payload["code"] = code
        if raw_event is not None:
            payload["raw_event"] = raw_event
        return payload

    def _stream_key(self, user_id: int) -> str:
        """生成指定用户的 Redis Stream key。"""
        return f"{self._prefix}:stream:user:{user_id}"
