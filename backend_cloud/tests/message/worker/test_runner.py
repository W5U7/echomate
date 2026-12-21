from __future__ import annotations

import pytest

from app.message.worker import runner as runner_module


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
