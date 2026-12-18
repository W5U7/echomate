from __future__ import annotations


import pytest

import main as main_module


@pytest.mark.asyncio
async def test_api_lifespan_owns_llm_runtime_and_closes_it_after_worker(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    events: list[str] = []
    created: dict[str, object] = {}

    class FakeRuntime:
        client = object()

        async def startup(self) -> None:
            events.append("runtime:start")

        async def shutdown(self) -> None:
            events.append("runtime:shutdown")

    class FakeCharacterRuntimeService:
        def __init__(self, *, llm_client: object) -> None:
            created["llm_client"] = llm_client

    class FakeMessageProcessor:
        def __init__(self, *, runtime_service: object) -> None:
            created["runtime_service"] = runtime_service

    class FakeMemoryLLMExtractor:
        def __init__(self, *, llm_client: object) -> None:
            created["memory_llm_client"] = llm_client

    class FakeMemoryCaptureService:
        def __init__(self, *, llm_extractor: object) -> None:
            created["memory_llm_extractor"] = llm_extractor

    class FakeMemoryCaptureDispatcher:
        def __init__(self, *, capture_service: object) -> None:
            created["memory_capture_service"] = capture_service

        async def shutdown(self) -> None:
            events.append("memory_capture:shutdown")

    class FakeProactiveWorker:
        def __init__(
            self,
            *,
            processor: object,
            memory_capture_dispatcher: object | None = None,
            owns_memory_capture_dispatcher: bool = True,
        ) -> None:
            created["processor"] = processor
            created["memory_capture_dispatcher"] = memory_capture_dispatcher
            created["owns_memory_capture_dispatcher"] = owns_memory_capture_dispatcher

        async def startup(self) -> None:
            events.append("worker:start")

        async def shutdown(self) -> None:
            events.append("worker:shutdown")

    class FakeObserveRedisClient:
        async def aclose(self) -> None:
            events.append("observe_redis:close")

    class FakeProactiveObserveExecutor:
        def configure(
            self,
            *,
            runtime_service: object,
            message_sender: object,
            memory_capture_dispatcher: object,
            redis_client: object | None = None,
        ) -> None:
            created["observe_runtime_service"] = runtime_service
            created["observe_message_sender"] = message_sender
            created["observe_memory_capture_dispatcher"] = memory_capture_dispatcher
            created["observe_redis_client"] = redis_client

        async def startup(self) -> None:
            events.append("observe:start")

        async def shutdown(self) -> None:
            events.append("observe:shutdown")

    class FakeChatFlowService:
        async def startup(self) -> None:
            events.append("chat:start")

        async def shutdown(self) -> None:
            events.append("chat:shutdown")

    class FakeRetentionWorker:
        async def startup(self) -> None:
            events.append("retention:start")

        async def shutdown(self) -> None:
            events.append("retention:shutdown")

    class FakeEngine:
        async def dispose(self) -> None:
            events.append("db:dispose")

    async def fake_prepare_database(*, auto_upgrade: bool) -> None:
        assert auto_upgrade is (main_module.settings.ENV == "development")
        events.append("db:prepare")

    runtime = FakeRuntime()
    fake_redis = FakeObserveRedisClient()

    def build_runtime() -> FakeRuntime:
        created["runtime_build_count"] = (
            int(created.get("runtime_build_count", 0)) + 1
        )
        return runtime

    monkeypatch.setattr(main_module, "build_llm_runtime", build_runtime)
    monkeypatch.setattr(
        main_module,
        "CharacterRuntimeService",
        FakeCharacterRuntimeService,
    )
    monkeypatch.setattr(main_module, "MessageProcessor", FakeMessageProcessor)
    monkeypatch.setattr(main_module, "ProactiveWorker", FakeProactiveWorker)
    monkeypatch.setattr(main_module, "MemoryCaptureDispatcher", FakeMemoryCaptureDispatcher)
    monkeypatch.setattr(main_module, "MemoryCaptureService", FakeMemoryCaptureService)
    monkeypatch.setattr(main_module, "MemoryLLMExtractor", FakeMemoryLLMExtractor)
    monkeypatch.setattr(main_module, "chat_flow_service", FakeChatFlowService())
    monkeypatch.setattr(main_module, "proactive_observe_executor", FakeProactiveObserveExecutor())
    monkeypatch.setattr(main_module, "redis_from_url", lambda *_args, **_kwargs: fake_redis)
    monkeypatch.setattr(main_module, "prepare_database", fake_prepare_database)
    monkeypatch.setattr(main_module, "DiagnosticRetentionWorker", FakeRetentionWorker)
    monkeypatch.setattr(main_module, "engine", FakeEngine())
    monkeypatch.setattr(main_module, "get_upload_root", lambda: tmp_path)

    async with main_module.lifespan(main_module.app):
        events.append("serve")

    assert created["llm_client"] is runtime.client
    assert created["runtime_build_count"] == 1
    assert created["processor"] is not None
    assert created["memory_llm_client"] is runtime.client
    assert created["memory_capture_dispatcher"] is not None
    assert created["owns_memory_capture_dispatcher"] is False
    assert created["observe_redis_client"] is fake_redis
    assert events == [
        "db:prepare",
        "runtime:start",
        "chat:start",
        "observe:start",
        "worker:start",
        "retention:start",
        "serve",
        "retention:shutdown",
        "worker:shutdown",
        "observe:shutdown",
        "memory_capture:shutdown",
        "observe_redis:close",
        "chat:shutdown",
        "runtime:shutdown",
        "db:dispose",
    ]
