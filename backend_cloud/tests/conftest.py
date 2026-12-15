from __future__ import annotations

from collections.abc import AsyncIterator
from uuid import uuid4

import pytest
from redis.asyncio import Redis, from_url

from app.core.config import settings
from app.message.sender.publisher import SSEEventPublisher
from app.message.window.redis_cache import RedisMessageWindowCache


def pytest_addoption(parser: pytest.Parser) -> None:
    dependency_group = parser.getgroup("service dependencies")
    dependency_group.addoption(
        "--require-redis",
        action="store_true",
        default=False,
        help="fail instead of skipping Redis-backed tests when Redis is unavailable",
    )
    dependency_group.addoption(
        "--require-postgres",
        action="store_true",
        default=False,
        help="run and require the disposable PostgreSQL bootstrap contract",
    )


@pytest.fixture
def redis_window_prefix() -> str:
    return f"test_mw:{uuid4().hex}"


@pytest.fixture
def redis_sse_prefix() -> str:
    return f"test_sse:{uuid4().hex}"


@pytest.fixture
async def redis_client(
    pytestconfig: pytest.Config,
    redis_window_prefix: str,
) -> AsyncIterator[Redis]:
    client: Redis = from_url(settings.REDIS_URL, decode_responses=True)
    try:
        await client.ping()
    except Exception as exc:
        await client.aclose()
        _handle_redis_unavailable(pytestconfig, exc)

    await _delete_test_keys(client, redis_window_prefix)
    try:
        yield client
    finally:
        await _delete_test_keys(client, redis_window_prefix)
        await client.aclose()


@pytest.fixture
async def redis_window_cache(
    redis_client: Redis,
    redis_window_prefix: str,
) -> AsyncIterator[RedisMessageWindowCache]:
    await _delete_test_keys(redis_client, redis_window_prefix)
    cache = RedisMessageWindowCache()
    cache._prefix = redis_window_prefix
    cache._ttl_seconds = 60
    try:
        yield cache
    finally:
        await cache.shutdown()
        await _delete_test_keys(redis_client, redis_window_prefix)


@pytest.fixture
async def redis_sse_client(
    pytestconfig: pytest.Config,
    redis_sse_prefix: str,
) -> AsyncIterator[Redis]:
    client: Redis = from_url(settings.REDIS_URL, decode_responses=True)
    try:
        await client.ping()
    except Exception as exc:
        await client.aclose()
        _handle_redis_unavailable(pytestconfig, exc)

    await _delete_test_keys(client, redis_sse_prefix)
    try:
        yield client
    finally:
        await _delete_test_keys(client, redis_sse_prefix)
        await client.aclose()


@pytest.fixture
async def redis_sse_publisher(
    redis_sse_client: Redis,
    redis_sse_prefix: str,
) -> AsyncIterator[SSEEventPublisher]:
    await _delete_test_keys(redis_sse_client, redis_sse_prefix)
    publisher = SSEEventPublisher()
    publisher._prefix = redis_sse_prefix
    publisher._stream_max_len = 100
    publisher._block_ms = 100
    try:
        yield publisher
    finally:
        await publisher.shutdown()
        await _delete_test_keys(redis_sse_client, redis_sse_prefix)


async def _delete_test_keys(redis: Redis, prefix: str) -> None:
    keys = await redis.keys(f"{prefix}:*")
    if keys:
        await redis.delete(*keys)


def _handle_redis_unavailable(pytestconfig: pytest.Config, exc: Exception) -> None:
    message = f"Redis is not available at {settings.REDIS_URL}: {exc}"
    if pytestconfig.getoption("--require-redis"):
        pytest.fail(f"{message}; --require-redis forbids skipping", pytrace=False)
    pytest.skip(message)
