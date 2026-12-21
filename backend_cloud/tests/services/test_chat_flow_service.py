from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.services import screen_proactive_observe_service as observe_module
from app.services.chat_flow_service import ChatFlowService


class FakeWindowCache:
    def __init__(self, *, fail_clear: bool = False) -> None:
        self.started = False
        self.closed = False
        self.cleared_conversation_ids: list[int] = []
        self.fail_clear = fail_clear

    async def startup(self) -> None:
        self.started = True

    async def shutdown(self) -> None:
        self.closed = True

    async def clear_conversation_window(self, conversation_id: int) -> None:
        self.cleared_conversation_ids.append(conversation_id)
        if self.fail_clear:
            raise RuntimeError("redis unavailable")


class FakePublisher:
    def __init__(self) -> None:
        self.closed = False

    async def shutdown(self) -> None:
        self.closed = True


class FakeConversationFacade:
    def __init__(self, *, conversation: SimpleNamespace | None) -> None:
        self.conversation = conversation
        self.clear_calls: list[dict[str, object]] = []

    async def clear_conversation_messages(self, **kwargs: object) -> SimpleNamespace:
        self.clear_calls.append(kwargs)
        return SimpleNamespace(
            conversation=self.conversation,
            deleted_message_count=4,
            deleted_merge_history_count=2,
        )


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


@pytest.mark.asyncio
async def test_clear_conversation_messages_clears_window_and_l1_working_memory_by_channel(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    l1_clears: list[tuple[int, int]] = []

    class FakeWorkingMemoryStore:
        async def clear(self, *, user_id: int, character_id: int) -> None:
            l1_clears.append((user_id, character_id))

    monkeypatch.setattr(
        observe_module,
        "proactive_observe_executor",
        SimpleNamespace(working_memory_store=FakeWorkingMemoryStore()),
    )

    user = SimpleNamespace(id=7)

    # 1. Default chat channel clears DB + Redis window, but leaves L1 screen working memory untouched
    chat_window = FakeWindowCache()
    chat_facade = FakeConversationFacade(conversation=SimpleNamespace(id=51))
    chat_service = ChatFlowService(
        window_cache=chat_window,  # type: ignore[arg-type]
        publisher=FakePublisher(),  # type: ignore[arg-type]
        conversation_facade=chat_facade,  # type: ignore[arg-type]
    )
    chat_res = await chat_service.clear_conversation_messages(
        db=object(),  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
        character_id=3,
        channel="chat",
    )
    assert chat_res.deleted_message_count == 4
    assert chat_window.cleared_conversation_ids == [51]
    assert l1_clears == []

    # 2. Live2D channel clears DB + Redis window + L1 screen working memory
    live2d_window = FakeWindowCache()
    live2d_facade = FakeConversationFacade(conversation=SimpleNamespace(id=52))
    live2d_service = ChatFlowService(
        window_cache=live2d_window,  # type: ignore[arg-type]
        publisher=FakePublisher(),  # type: ignore[arg-type]
        conversation_facade=live2d_facade,  # type: ignore[arg-type]
    )
    await live2d_service.clear_conversation_messages(
        db=object(),  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
        character_id=3,
        channel="live2d",
    )
    assert live2d_window.cleared_conversation_ids == [52]
    assert l1_clears == [(7, 3)]

    # 3. Missing conversation skips Redis window clear safely, while live2d still clears L1 working memory
    empty_window = FakeWindowCache()
    empty_service = ChatFlowService(
        window_cache=empty_window,  # type: ignore[arg-type]
        publisher=FakePublisher(),  # type: ignore[arg-type]
        conversation_facade=FakeConversationFacade(conversation=None),  # type: ignore[arg-type]
    )
    await empty_service.clear_conversation_messages(
        db=object(),  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
        character_id=3,
        channel="chat",
    )
    assert empty_window.cleared_conversation_ids == []
    assert l1_clears == [(7, 3)]

    await empty_service.clear_conversation_messages(
        db=object(),  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
        character_id=3,
        channel="live2d",
    )
    assert empty_window.cleared_conversation_ids == []
    assert l1_clears == [(7, 3), (7, 3)]


@pytest.mark.asyncio
async def test_clear_conversation_messages_tolerates_redis_and_l1_cleanup_failures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    l1_attempts: list[tuple[int, int]] = []

    class FailingWorkingMemoryStore:
        async def clear(self, *, user_id: int, character_id: int) -> None:
            l1_attempts.append((user_id, character_id))
            raise RuntimeError(f"l1 clear failed for {user_id}:{character_id}")

    monkeypatch.setattr(
        observe_module,
        "proactive_observe_executor",
        SimpleNamespace(working_memory_store=FailingWorkingMemoryStore()),
    )

    window_cache = FakeWindowCache(fail_clear=True)
    facade = FakeConversationFacade(conversation=SimpleNamespace(id=88))
    service = ChatFlowService(
        window_cache=window_cache,  # type: ignore[arg-type]
        publisher=FakePublisher(),  # type: ignore[arg-type]
        conversation_facade=facade,  # type: ignore[arg-type]
    )

    result = await service.clear_conversation_messages(
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=9),  # type: ignore[arg-type]
        character_id=4,
        channel="live2d",
    )

    assert result.deleted_message_count == 4
    assert result.deleted_merge_history_count == 2
    assert window_cache.cleared_conversation_ids == [88]
    assert l1_attempts == [(9, 4)]
