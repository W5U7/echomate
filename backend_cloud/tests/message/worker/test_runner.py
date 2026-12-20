from __future__ import annotations

import pytest

from app.message.worker import runner as runner_module


@pytest.mark.asyncio
async def test_runner_owns_runtime_and_closes_it_after_worker(
    monkeypatch: pytest.MonkeyPatch,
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
            created["llm_extractor"] = llm_extractor

    class FakeMemoryCaptureDispatcher:
        def __init__(self, *, capture_service: object) -> None:
            created["capture_service"] = capture_service

    class FakeSummaryRunner:
        def __init__(self, *, llm: object) -> None:
            created["summary_llm_client"] = llm

    class FakeConversationHistoryCompressor:
        def __init__(self, *, summary_runner: object) -> None:
            created["summary_runner"] = summary_runner

    class FakeMessageWindowWorker:
        def __init__(
            self,
            *,
            processor: object,
            memory_capture_dispatcher: object,
            history_compressor: object,
        ) -> None:
            created["processor"] = processor
            created["memory_capture_dispatcher"] = memory_capture_dispatcher
            created["history_compressor"] = history_compressor

        async def run_forever(self) -> None:
            events.append("worker:run")

        async def shutdown(self) -> None:
            events.append("worker:shutdown")

    runtime = FakeRuntime()

    def build_runtime() -> FakeRuntime:
        created["runtime_build_count"] = (
            int(created.get("runtime_build_count", 0)) + 1
        )
        return runtime

    class FakeEngine:
        async def dispose(self) -> None:
            events.append("db:dispose")

    async def fake_prepare_database(*, auto_upgrade: bool) -> None:
        assert auto_upgrade is (runner_module.settings.ENV == "development")
        events.append("db:prepare")

    monkeypatch.setattr(runner_module, "prepare_database", fake_prepare_database)
    monkeypatch.setattr(runner_module, "build_llm_runtime", build_runtime)
    monkeypatch.setattr(
        runner_module,
        "CharacterRuntimeService",
        FakeCharacterRuntimeService,
    )
    monkeypatch.setattr(runner_module, "MessageProcessor", FakeMessageProcessor)
    monkeypatch.setattr(
        runner_module,
        "MemoryLLMExtractor",
        FakeMemoryLLMExtractor,
    )
    monkeypatch.setattr(
        runner_module,
        "MemoryCaptureService",
        FakeMemoryCaptureService,
    )
    monkeypatch.setattr(
        runner_module,
        "MemoryCaptureDispatcher",
        FakeMemoryCaptureDispatcher,
    )
    monkeypatch.setattr(
        runner_module,
        "SummaryRunner",
        FakeSummaryRunner,
    )
    monkeypatch.setattr(
        runner_module,
        "ConversationHistoryCompressor",
        FakeConversationHistoryCompressor,
    )
    monkeypatch.setattr(
        runner_module,
        "MessageWindowWorker",
        FakeMessageWindowWorker,
    )
    monkeypatch.setattr(runner_module, "engine", FakeEngine())

    await runner_module.main()

    assert created["llm_client"] is runtime.client
    assert created["memory_llm_client"] is runtime.client
    assert created["summary_llm_client"] is runtime.client
    assert created["runtime_build_count"] == 1
    assert created["processor"] is not None
    assert created["memory_capture_dispatcher"] is not None
    assert created["history_compressor"] is not None
    assert events == [
        "db:prepare",
        "runtime:start",
        "worker:run",
        "worker:shutdown",
        "runtime:shutdown",
        "db:dispose",
    ]


@pytest.mark.asyncio
async def test_runner_shuts_down_gracefully_on_shutdown_signal(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import asyncio

    events: list[str] = []
    signal_callback: list[object] = []

    class FakeRuntime:
        client = object()

        async def startup(self) -> None:
            events.append("runtime:start")

        async def shutdown(self) -> None:
            events.append("runtime:shutdown")

    class FakeWorker:
        def __init__(self, **_kwargs: object) -> None:
            pass

        async def run_forever(self) -> None:
            events.append("worker:run")
            # Simulate receiving SIGTERM while idle in the poll loop
            assert len(signal_callback) == 1
            callback = signal_callback[0]
            assert callable(callback)
            callback()
            await asyncio.sleep(60)

        async def shutdown(self) -> None:
            events.append("worker:shutdown")

    class FakeEngine:
        async def dispose(self) -> None:
            events.append("db:dispose")

    async def fake_prepare_database(*, auto_upgrade: bool) -> None:
        del auto_upgrade
        events.append("db:prepare")

    def fake_install(_loop: object, on_signal: object) -> object:
        signal_callback.append(on_signal)
        return lambda: events.append("signals:cleaned")

    monkeypatch.setattr(runner_module, "prepare_database", fake_prepare_database)
    monkeypatch.setattr(runner_module, "build_llm_runtime", FakeRuntime)
    monkeypatch.setattr(runner_module, "CharacterRuntimeService", lambda **_kw: object())
    monkeypatch.setattr(runner_module, "MessageProcessor", lambda **_kw: object())
    monkeypatch.setattr(runner_module, "MemoryLLMExtractor", lambda **_kw: object())
    monkeypatch.setattr(runner_module, "MemoryCaptureService", lambda **_kw: object())
    monkeypatch.setattr(runner_module, "MemoryCaptureDispatcher", lambda **_kw: object())
    monkeypatch.setattr(runner_module, "SummaryRunner", lambda **_kw: object())
    monkeypatch.setattr(runner_module, "ConversationHistoryCompressor", lambda **_kw: object())
    monkeypatch.setattr(runner_module, "MessageWindowWorker", FakeWorker)
    monkeypatch.setattr(runner_module, "engine", FakeEngine())
    monkeypatch.setattr(runner_module, "_install_shutdown_signal_handlers", fake_install)

    await runner_module.main()

    assert events == [
        "db:prepare",
        "runtime:start",
        "worker:run",
        "signals:cleaned",
        "worker:shutdown",
        "runtime:shutdown",
        "db:dispose",
    ]
