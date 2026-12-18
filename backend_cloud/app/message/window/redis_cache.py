from __future__ import annotations

import json
import logging
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone

from redis.asyncio import Redis
from redis.asyncio import from_url as redis_from_url

from app.core.config import settings
from app.core.errors import ValidationError
from app.contracts.message import (
    InboundUserMessageCommand,
    MessageWindowCache,
    PendingMessageBatch,
    WindowEnqueueResult,
)


DEFAULT_QUARANTINE_TTL_SECONDS = 7 * 24 * 3600
DEFAULT_MAX_BATCH_MESSAGES = 10
DEFAULT_MAX_WAIT_MULTIPLIER = 3
DEFAULT_MAX_WAIT_CEILING_SECONDS = 120

logger = logging.getLogger(__name__)


ENQUEUE_WINDOW_SCRIPT = """
local function days_from_civil(y, m, d)
    if m <= 2 then
        y = y - 1
    end
    local era = math.floor(y / 400)
    local yoe = y - era * 400
    local mp = m + (m > 2 and -3 or 9)
    local doy = math.floor((153 * mp + 2) / 5) + d - 1
    local doe = yoe * 365 + math.floor(yoe / 4) - math.floor(yoe / 100) + doy
    return era * 146097 + doe - 719468
end

local function civil_from_days(z)
    z = z + 719468
    local era = math.floor(z / 146097)
    local doe = z - era * 146097
    local yoe = math.floor((doe - math.floor(doe / 1460) + math.floor(doe / 36524) - math.floor(doe / 146096)) / 365)
    local y = yoe + era * 400
    local doy = doe - (365 * yoe + math.floor(yoe / 4) - math.floor(yoe / 100))
    local mp = math.floor((5 * doy + 2) / 153)
    local d = doy - math.floor((153 * mp + 2) / 5) + 1
    local m = mp + (mp < 10 and 3 or -9)
    if m <= 2 then
        y = y + 1
    end
    return y, m, d
end

local function parse_iso_to_epoch(iso)
    if not iso or iso == '' then
        return nil
    end
    local y, mo, d, h, mi, s, rest = string.match(
        iso,
        '^(%d%d%d%d)%-(%d%d)%-(%d%d)[T ](%d%d):(%d%d):(%d%d)(.*)$'
    )
    if not y then
        return nil
    end
    local days = days_from_civil(tonumber(y), tonumber(mo), tonumber(d))
    local epoch = days * 86400 + tonumber(h) * 3600 + tonumber(mi) * 60 + tonumber(s)
    local frac_str = string.match(rest, '^%.(%d+)')
    local frac = 0
    if frac_str then
        frac = tonumber('0.' .. frac_str) or 0
        rest = string.sub(rest, #frac_str + 2)
    end
    local sign, oh, om = string.match(rest, '^([+-])(%d%d):(%d%d)$')
    if sign then
        local offset = tonumber(oh) * 3600 + tonumber(om) * 60
        if sign == '+' then
            epoch = epoch - offset
        else
            epoch = epoch + offset
        end
    end
    return epoch + frac
end

local function format_epoch_to_utc_iso(ts)
    local sec = math.floor(ts)
    local usec = math.floor((ts - sec) * 1000000 + 0.5)
    if usec >= 1000000 then
        sec = sec + 1
        usec = usec - 1000000
    elseif usec < 0 then
        usec = 0
    end
    local days = math.floor(sec / 86400)
    local rem = sec - days * 86400
    local h = math.floor(rem / 3600)
    local mi = math.floor((rem % 3600) / 60)
    local s = rem % 60
    local y, mo, d = civil_from_days(days)
    local iso
    if usec > 0 then
        iso = string.format('%04d-%02d-%02dT%02d:%02d:%02d.%06d+00:00', y, mo, d, h, mi, s, usec)
    else
        iso = string.format('%04d-%02d-%02dT%02d:%02d:%02d+00:00', y, mo, d, h, mi, s)
    end
    return iso, sec + usec / 1000000
end

local window_key = KEYS[1]
local meta_key = KEYS[2]
local due_key = KEYS[3]

local queued_count = redis.call('RPUSH', window_key, ARGV[1])
local first_message_at = ARGV[5]
if queued_count > 1 then
    local existing_first = redis.call('HGET', meta_key, 'first_message_at')
    if existing_first and existing_first ~= '' then
        first_message_at = existing_first
    end
end

local deadline_iso = ARGV[6]
local deadline_score = tonumber(ARGV[8])
local now_iso = ARGV[10]
local now_score = tonumber(ARGV[11])
local max_wait_seconds = tonumber(ARGV[12]) or 0
local max_batch_messages = tonumber(ARGV[13]) or 0

if queued_count > 1 and max_wait_seconds > 0 then
    local first_ts = parse_iso_to_epoch(first_message_at)
    if first_ts then
        local max_deadline_ts = first_ts + max_wait_seconds
        if deadline_score > max_deadline_ts then
            deadline_iso, deadline_score = format_epoch_to_utc_iso(max_deadline_ts)
        end
    end
end

if max_batch_messages > 0 and queued_count >= max_batch_messages then
    if now_score and deadline_score > now_score then
        deadline_score = now_score
        deadline_iso = now_iso
    end
end

local existing_retry_count = redis.call('HGET', meta_key, 'retry_count')
if not existing_retry_count or existing_retry_count == '' then
    existing_retry_count = '0'
end

redis.call(
    'HSET',
    meta_key,
    'user_id', ARGV[2],
    'character_id', ARGV[3],
    'conversation_id', ARGV[4],
    'first_message_at', first_message_at,
    'last_message_at', ARGV[5],
    'deadline_at', deadline_iso,
    'trace_id', ARGV[7],
    'retry_count', existing_retry_count
)
redis.call('HINCRBY', meta_key, 'version', 1)
redis.call('ZADD', due_key, string.format('%.6f', deadline_score), ARGV[4])
redis.call('EXPIRE', window_key, ARGV[9])
redis.call('EXPIRE', meta_key, ARGV[9])
return queued_count
"""


PREPARE_WINDOW_CLAIM_SCRIPT = """
local window_key = KEYS[1]
local meta_key = KEYS[2]
local due_key = KEYS[3]
local conversation_id = ARGV[1]
local now_score = tonumber(ARGV[2])

local due_score = redis.call('ZSCORE', due_key, conversation_id)
if not due_score or tonumber(due_score) > now_score then
    return false
end

local commands = redis.call('LRANGE', window_key, 0, -1)
if #commands == 0 then
    redis.call('DEL', window_key, meta_key)
    redis.call('ZREM', due_key, conversation_id)
    return false
end

local metadata = redis.call('HGETALL', meta_key)
local version = redis.call('HGET', meta_key, 'version') or '0'
return {commands, metadata, version}
"""


COMMIT_WINDOW_CLAIM_SCRIPT = """
local window_key = KEYS[1]
local meta_key = KEYS[2]
local due_key = KEYS[3]
local conversation_id = ARGV[1]
local expected_version = ARGV[2]
local expected_count = tonumber(ARGV[3])
local now_score = tonumber(ARGV[4])

local due_score = redis.call('ZSCORE', due_key, conversation_id)
if not due_score or tonumber(due_score) > now_score then
    return 0
end

local current_version = redis.call('HGET', meta_key, 'version') or '0'
if current_version ~= expected_version then
    return 0
end
if redis.call('LLEN', window_key) ~= expected_count then
    return 0
end

redis.call('DEL', window_key, meta_key)
redis.call('ZREM', due_key, conversation_id)
return 1
"""


REQUEUE_WINDOW_SCRIPT = """
local window_key = KEYS[1]
local meta_key = KEYS[2]
local due_key = KEYS[3]
local conversation_id = ARGV[1]
local payload_count = tonumber(ARGV[11])

local current_count = redis.call('LLEN', window_key)
local current_last_message_at = redis.call('HGET', meta_key, 'last_message_at')
local current_trace_id = redis.call('HGET', meta_key, 'trace_id')

for index = payload_count - 1, 0, -1 do
    redis.call('LPUSH', window_key, ARGV[12 + index])
end

local last_message_at = ARGV[8]
if current_count > 0 and current_last_message_at and current_last_message_at ~= '' then
    last_message_at = current_last_message_at
end
local trace_id = ARGV[9]
if current_count > 0 and current_trace_id and current_trace_id ~= '' then
    trace_id = current_trace_id
end

redis.call(
    'HSET',
    meta_key,
    'user_id', ARGV[5],
    'character_id', ARGV[6],
    'conversation_id', conversation_id,
    'first_message_at', ARGV[7],
    'last_message_at', last_message_at,
    'deadline_at', ARGV[2],
    'trace_id', trace_id,
    'retry_count', ARGV[10]
)
redis.call('HINCRBY', meta_key, 'version', 1)
redis.call('ZADD', due_key, ARGV[3], conversation_id)
redis.call('EXPIRE', window_key, ARGV[4])
redis.call('EXPIRE', meta_key, ARGV[4])
return redis.call('LLEN', window_key)
"""


def _parse_datetime(value: str | None) -> datetime:
    """解析 Redis 窗口元数据中的 datetime 字符串。"""
    if not value:
        raise ValidationError("Redis message window datetime is missing", code="INVALID_MESSAGE_WINDOW_META")
    try:
        return datetime.fromisoformat(value)
    except ValueError as exc:
        raise ValidationError(
            "Redis message window datetime is invalid",
            code="INVALID_MESSAGE_WINDOW_META",
        ) from exc


def _parse_int(value: str | None) -> int:
    """解析 Redis 窗口元数据中的非负整数。"""
    if not value:
        raise ValidationError("Redis message window integer is missing", code="INVALID_MESSAGE_WINDOW_META")
    try:
        parsed = int(value)
    except ValueError as exc:
        raise ValidationError(
            "Redis message window integer is invalid",
            code="INVALID_MESSAGE_WINDOW_META",
        ) from exc
    if parsed < 0:
        raise ValidationError("Redis message window integer is negative", code="INVALID_MESSAGE_WINDOW_META")
    return parsed


def _require_str(payload: Mapping[str, object], key: str) -> str:
    """从 Redis 命令 payload 中读取必填字符串字段。"""
    value = payload.get(key)
    if not isinstance(value, str) or not value:
        raise ValidationError(
            f"Redis message window command field '{key}' must be a non-empty string",
            code="INVALID_MESSAGE_WINDOW_COMMAND",
        )
    return value


def _optional_str(payload: Mapping[str, object], key: str) -> str | None:
    """从 Redis 命令 payload 中读取可选字符串字段。"""
    value = payload.get(key)
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValidationError(
            f"Redis message window command field '{key}' must be a string",
            code="INVALID_MESSAGE_WINDOW_COMMAND",
        )
    stripped = value.strip()
    return stripped or None


def _require_int(payload: Mapping[str, object], key: str) -> int:
    """从 Redis 命令 payload 中读取必填整数字段。"""
    value = payload.get(key)
    if not isinstance(value, int) or isinstance(value, bool):
        raise ValidationError(
            f"Redis message window command field '{key}' must be an integer",
            code="INVALID_MESSAGE_WINDOW_COMMAND",
        )
    return value


def _optional_int(payload: Mapping[str, object], key: str) -> int | None:
    """从 Redis 命令 payload 中读取可选整数字段。"""
    value = payload.get(key)
    if value is None:
        return None
    if not isinstance(value, int) or isinstance(value, bool):
        raise ValidationError(
            f"Redis message window command field '{key}' must be an integer",
            code="INVALID_MESSAGE_WINDOW_COMMAND",
        )
    return value


class RedisMessageWindowCache(MessageWindowCache):
    """基于 Redis 实现的消息合并窗口。

    每个 conversation 对应一个 list 保存窗口内的原始用户消息，一个 hash 保存窗口元信息，
    一个 sorted set 记录窗口到期时间。worker 通过 due set 领取到期 batch。
    """

    def __init__(
        self,
        *,
        max_wait_seconds: int | None = None,
        max_batch_messages: int = DEFAULT_MAX_BATCH_MESSAGES,
    ) -> None:
        """初始化 Redis 连接、key 前缀、窗口 TTL 及有界防抖上限。"""
        if max_wait_seconds is not None and max_wait_seconds < 0:
            raise ValueError("max_wait_seconds must not be negative")
        if max_batch_messages <= 0:
            raise ValueError("max_batch_messages must be positive")
        self._redis: Redis = redis_from_url(settings.REDIS_URL, decode_responses=True)
        self._prefix = "mw"
        self._ttl_seconds = 3600
        self._max_wait_seconds = max_wait_seconds
        self._max_batch_messages = int(max_batch_messages)

    async def enqueue(
        self,
        command: InboundUserMessageCommand,
        *,
        window_seconds: int,
    ) -> WindowEnqueueResult:
        """把用户消息追加到 conversation 的合并窗口，并按有界防抖刷新截止时间。"""
        if command.conversation_id is None:
            raise ValidationError("conversation_id 不能为空", code="MISSING_CONVERSATION_ID")

        conversation_id = command.conversation_id
        effective_window = max(0, window_seconds)
        effective_max_wait = self._resolve_max_wait_seconds(effective_window)
        now = datetime.now(timezone.utc)
        deadline_at = now + timedelta(seconds=effective_window)
        payload = self._serialize_command(command)
        queued_count = await self._redis.eval(
            ENQUEUE_WINDOW_SCRIPT,
            3,
            self._window_key(conversation_id),
            self._meta_key(conversation_id),
            self._due_key(),
            payload,
            str(command.user_id),
            str(command.character_id),
            str(conversation_id),
            command.received_at.isoformat(),
            deadline_at.isoformat(),
            command.trace_id or "",
            str(deadline_at.timestamp()),
            str(self._ttl_seconds),
            now.isoformat(),
            str(now.timestamp()),
            str(effective_max_wait),
            str(self._max_batch_messages),
        )

        return WindowEnqueueResult(
            queued_count=int(queued_count),
            window_seconds=effective_window,
        )

    def _resolve_max_wait_seconds(self, window_seconds: int) -> int:
        if window_seconds <= 0:
            return 0
        if self._max_wait_seconds is not None:
            return max(window_seconds, self._max_wait_seconds)
        return max(
            window_seconds,
            min(DEFAULT_MAX_WAIT_CEILING_SECONDS, window_seconds * DEFAULT_MAX_WAIT_MULTIPLIER),
        )

    async def pop_due_batches(
        self,
        *,
        limit: int = 20,
        quarantine_invalid: bool = False,
    ) -> list[PendingMessageBatch]:
        """领取已经到期的 conversation batch。

        每个候选先读取原子快照并在 Python 侧校验，再通过版本号 CAS 原子删除窗口。
        如果快照和提交之间有新消息入队，版本号会变化，本轮领取自动放弃，不会误删新消息。
        当 quarantine_invalid=True（供后台 Worker 调用）时，损坏的毒丸条目会被转存至
        隔离键后从 due 集合摘除，防止单条坏数据阻断其他会话或引起全局崩溃循环。
        """
        now_score = datetime.now(timezone.utc).timestamp()
        conversation_ids = await self._redis.zrangebyscore(
            self._due_key(),
            min=0,
            max=now_score,
            start=0,
            num=limit,
        )
        batches: list[PendingMessageBatch] = []

        for conversation_id_raw in conversation_ids:
            try:
                try:
                    conversation_id = int(conversation_id_raw)
                except (TypeError, ValueError) as exc:
                    raise ValidationError(
                        "Redis message window conversation_id is invalid",
                        code="INVALID_MESSAGE_WINDOW_META",
                    ) from exc
                if conversation_id <= 0:
                    raise ValidationError(
                        "Redis message window conversation_id must be positive",
                        code="INVALID_MESSAGE_WINDOW_META",
                    )
                batch = await self._claim_batch(conversation_id, now_score=now_score)
                if batch is not None:
                    batches.append(batch)
            except ValidationError as exc:
                if not quarantine_invalid:
                    raise
                await self._quarantine_poison_entry(
                    conversation_id_raw=str(conversation_id_raw),
                    error=exc,
                )

        return batches

    async def clear_conversation_window(self, conversation_id: int) -> None:
        """清空指定会话尚未出队的 Redis 合并窗口，避免清空历史后产生幽灵回复。"""
        await self._redis.delete(
            self._window_key(conversation_id),
            self._meta_key(conversation_id),
        )
        await self._redis.zrem(self._due_key(), str(conversation_id))

    async def _quarantine_poison_entry(
        self,
        *,
        conversation_id_raw: str,
        error: ValidationError,
    ) -> None:
        """隔离损坏的 Redis 窗口数据以保留取证快照，并从 mw:due 摘除防崩溃循环。"""
        logger.error(
            "Quarantining malformed Redis message window conversation_id=%s code=%s message=%s",
            conversation_id_raw,
            error.code,
            error.message,
        )
        raw_commands: list[str] = []
        raw_meta: dict[str, str] = {}
        try:
            parsed_id = int(conversation_id_raw)
        except (TypeError, ValueError):
            parsed_id = None

        if parsed_id is not None and parsed_id > 0:
            raw_commands = list(await self._redis.lrange(self._window_key(parsed_id), 0, -1))
            raw_meta = dict(await self._redis.hgetall(self._meta_key(parsed_id)))
            await self._redis.delete(
                self._window_key(parsed_id),
                self._meta_key(parsed_id),
            )

        quarantine_key = f"{self._prefix}:quarantine:{conversation_id_raw}"
        quarantine_payload = json.dumps(
            {
                "conversation_id_raw": conversation_id_raw,
                "error_code": error.code,
                "error_message": error.message,
                "quarantined_at": datetime.now(timezone.utc).isoformat(),
                "commands": raw_commands,
                "meta": raw_meta,
            },
            ensure_ascii=False,
        )
        await self._redis.rpush(quarantine_key, quarantine_payload)
        await self._redis.expire(quarantine_key, DEFAULT_QUARANTINE_TTL_SECONDS)
        await self._redis.zrem(self._due_key(), conversation_id_raw)

    async def requeue_batch(
        self,
        batch: PendingMessageBatch,
        *,
        window_seconds: int,
    ) -> None:
        """处理失败时把 batch 原子放回 Redis，并保留领取后到达的新消息。"""
        deadline_at = datetime.now(timezone.utc) + timedelta(seconds=max(0, window_seconds))
        conversation_id = batch.conversation_id
        payloads = [self._serialize_command(command) for command in batch.messages]
        await self._redis.eval(
            REQUEUE_WINDOW_SCRIPT,
            3,
            self._window_key(conversation_id),
            self._meta_key(conversation_id),
            self._due_key(),
            str(conversation_id),
            deadline_at.isoformat(),
            str(deadline_at.timestamp()),
            str(self._ttl_seconds),
            str(batch.user_id),
            str(batch.character_id),
            batch.window_started_at.isoformat(),
            batch.window_closed_at.isoformat(),
            batch.trace_id or "",
            str(batch.retry_count),
            str(len(payloads)),
            *payloads,
        )

    async def shutdown(self) -> None:
        """关闭 Redis 连接。"""
        await self._redis.aclose()

    async def _claim_batch(
        self,
        conversation_id: int,
        *,
        now_score: float,
    ) -> PendingMessageBatch | None:
        """校验窗口快照，并用版本 CAS 原子提交一次领取。"""
        snapshot = await self._redis.eval(
            PREPARE_WINDOW_CLAIM_SCRIPT,
            3,
            self._window_key(conversation_id),
            self._meta_key(conversation_id),
            self._due_key(),
            str(conversation_id),
            str(now_score),
        )
        if snapshot is None:
            return None

        raw_commands, meta, version = self._parse_claim_snapshot(snapshot)

        commands = [self._deserialize_command(item) for item in raw_commands]
        first = commands[0]
        if first.conversation_id is None:
            raise ValidationError("conversation_id 不能为空", code="MISSING_CONVERSATION_ID")
        for command in commands:
            if command.conversation_id != conversation_id:
                raise ValidationError(
                    "Redis message window conversation_id mismatch",
                    code="INVALID_MESSAGE_WINDOW_COMMAND",
                )

        window_started_at = _parse_datetime(meta.get("first_message_at"))
        window_closed_at = _parse_datetime(meta.get("last_message_at"))
        trace_id = (meta.get("trace_id") or "").strip() or None
        retry_count = _parse_int(meta.get("retry_count"))

        batch = PendingMessageBatch(
            user_id=first.user_id,
            character_id=first.character_id,
            conversation_id=first.conversation_id,
            request_ids=[item.request_id for item in commands],
            messages=commands,
            merged_text="\n".join(item.normalized_text for item in commands),
            window_started_at=window_started_at,
            window_closed_at=window_closed_at,
            trace_id=trace_id or next((item.trace_id for item in commands if item.trace_id), None),
            retry_count=retry_count,
        )
        committed = await self._commit_claim(
            conversation_id=conversation_id,
            version=version,
            expected_count=len(raw_commands),
            now_score=now_score,
        )
        return batch if committed else None

    async def _commit_claim(
        self,
        *,
        conversation_id: int,
        version: int,
        expected_count: int,
        now_score: float,
    ) -> bool:
        """仅当窗口版本和消息数仍与快照一致时，原子删除并完成领取。"""
        committed = await self._redis.eval(
            COMMIT_WINDOW_CLAIM_SCRIPT,
            3,
            self._window_key(conversation_id),
            self._meta_key(conversation_id),
            self._due_key(),
            str(conversation_id),
            str(version),
            str(expected_count),
            str(now_score),
        )
        return int(committed) == 1

    @staticmethod
    def _parse_claim_snapshot(snapshot: object) -> tuple[list[str], dict[str, str], int]:
        """校验 Redis Lua 返回的窗口快照结构。"""
        if not isinstance(snapshot, list) or len(snapshot) != 3:
            raise ValidationError("Redis message window snapshot is invalid", code="INVALID_MESSAGE_WINDOW_META")

        raw_commands_value, raw_meta_value, raw_version = snapshot
        if not isinstance(raw_commands_value, list) or not all(
            isinstance(item, str) for item in raw_commands_value
        ):
            raise ValidationError("Redis message window commands are invalid", code="INVALID_MESSAGE_WINDOW_META")
        if not raw_commands_value:
            raise ValidationError("Redis message window commands are missing", code="INVALID_MESSAGE_WINDOW_META")
        if not isinstance(raw_meta_value, list) or len(raw_meta_value) % 2 != 0 or not all(
            isinstance(item, str) for item in raw_meta_value
        ):
            raise ValidationError("Redis message window metadata is invalid", code="INVALID_MESSAGE_WINDOW_META")
        if not isinstance(raw_version, str):
            raise ValidationError("Redis message window version is invalid", code="INVALID_MESSAGE_WINDOW_META")

        metadata = dict(zip(raw_meta_value[::2], raw_meta_value[1::2], strict=True))
        return raw_commands_value, metadata, _parse_int(raw_version)

    @staticmethod
    def _serialize_command(command: InboundUserMessageCommand) -> str:
        """把入站用户消息命令序列化为 Redis list 中的 JSON 字符串。"""
        return json.dumps(
            {
                "user_id": command.user_id,
                "character_id": command.character_id,
                "conversation_id": command.conversation_id,
                "user_message_id": command.user_message_id,
                "raw_text": command.raw_text,
                "normalized_text": command.normalized_text,
                "request_id": command.request_id,
                "trace_id": command.trace_id,
                "received_at": command.received_at.isoformat(),
            },
            ensure_ascii=False,
        )

    @staticmethod
    def _deserialize_command(raw_value: str) -> InboundUserMessageCommand:
        """把 Redis list 中的 JSON 字符串还原为入站用户消息命令。"""
        try:
            payload = json.loads(raw_value)
        except json.JSONDecodeError as exc:
            raise ValidationError(
                "Redis message window command JSON is invalid",
                code="INVALID_MESSAGE_WINDOW_COMMAND",
            ) from exc
        if not isinstance(payload, Mapping):
            raise ValidationError(
                "Redis message window command must be an object",
                code="INVALID_MESSAGE_WINDOW_COMMAND",
            )
        return InboundUserMessageCommand(
            user_id=_require_int(payload, "user_id"),
            character_id=_require_int(payload, "character_id"),
            conversation_id=_optional_int(payload, "conversation_id"),
            user_message_id=_optional_int(payload, "user_message_id"),
            raw_text=_require_str(payload, "raw_text"),
            normalized_text=_require_str(payload, "normalized_text"),
            request_id=_require_str(payload, "request_id"),
            trace_id=_optional_str(payload, "trace_id"),
            received_at=_parse_datetime(_require_str(payload, "received_at")),
        )

    def _window_key(self, conversation_id: int) -> str:
        """生成指定会话的窗口消息 list key。"""
        return f"{self._prefix}:window:{conversation_id}"

    def _meta_key(self, conversation_id: int) -> str:
        """生成指定会话的窗口元数据 hash key。"""
        return f"{self._prefix}:meta:{conversation_id}"

    def _due_key(self) -> str:
        """生成所有到期窗口共用的 sorted set key。"""
        return f"{self._prefix}:due"
