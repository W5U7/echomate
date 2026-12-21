from __future__ import annotations

import pytest

from app.services.chat_flow_service import ChatFlowService


class FakeWindowCache:
    def __init__(self) -> None:
        self.started = False
        self.closed = False

    async def startup(self) -> None:
        self.started = True

    async def shutdown(self) -> None:
        self.closed = True


class FakePublisher:
    def __init__(self) -> None:
        self.closed = False

    async def shutdown(self) -> None:
        self.closed = True


@pytest.mark.asyncio
async def test_startup_is_idempotent_and_shutdown_preserves_resource_order() -> None:
    lifecycle: list[str] = []

    class OrderedWindowCache(FakeWindowCache):
        def __init__(self) -> None:
            super().__init__()
            self.start_count = 0

        async def startup(self) -> None:
            self.start_count += 1
            lifecycle.append("window_startup")

        async def shutdown(self) -> None:
            lifecycle.append("window_shutdown")
            await super().shutdown()

    class OrderedPublisher(FakePublisher):
        async def shutdown(self) -> None:
            lifecycle.append("publisher_shutdown")
            await super().shutdown()

    window_cache = OrderedWindowCache()
    publisher = OrderedPublisher()
    service = ChatFlowService(window_cache=window_cache, publisher=publisher)  # type: ignore[arg-type]

    await service.startup()
    await service.startup()

    assert service._running is True
    assert window_cache.start_count == 1

    await service.shutdown()

    assert service._running is False
    assert lifecycle == ["window_startup", "publisher_shutdown", "window_shutdown"]
