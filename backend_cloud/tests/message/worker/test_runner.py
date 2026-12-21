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


def test_install_shutdown_signal_handlers_uses_loop_handlers_and_cleans_up() -> None:
    import signal

    registered: dict[int, object] = {}
    removed: list[int] = []
    triggered = 0

    class FakeUnixLoop:
        def add_signal_handler(self, sig: int, callback: object) -> None:
            registered[sig] = callback

        def remove_signal_handler(self, sig: int) -> None:
            removed.append(sig)
            registered.pop(sig, None)

    def on_signal() -> None:
        nonlocal triggered
        triggered += 1

    cleanup = runner_module._install_shutdown_signal_handlers(
        FakeUnixLoop(),  # type: ignore[arg-type]
        on_signal,
    )

    assert signal.SIGINT in registered
    if hasattr(signal, "SIGTERM"):
        assert signal.SIGTERM in registered

    handler = registered[signal.SIGINT]
    assert callable(handler)
    handler()
    assert triggered == 1

    cleanup()
    assert signal.SIGINT in removed
    assert registered == {}


def test_install_shutdown_signal_handlers_falls_back_to_signal_module_and_restores(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import signal

    previous_map = {signal.SIGINT: "prev-sigint"}
    if hasattr(signal, "SIGTERM"):
        previous_map[signal.SIGTERM] = "prev-sigterm"

    installed: dict[int, object] = {}
    threadsafe_calls: list[object] = []

    class FakeWindowsLoop:
        def add_signal_handler(self, _sig: int, _callback: object) -> None:
            raise NotImplementedError

        def call_soon_threadsafe(self, callback: object) -> None:
            threadsafe_calls.append(callback)

    def fake_getsignal(sig: int) -> object:
        return previous_map[sig]

    def fake_signal(sig: int, handler: object) -> object:
        prev = installed.get(sig, previous_map[sig])
        installed[sig] = handler
        return prev

    monkeypatch.setattr(signal, "getsignal", fake_getsignal)
    monkeypatch.setattr(signal, "signal", fake_signal)

    def on_signal() -> None:
        return None

    cleanup = runner_module._install_shutdown_signal_handlers(
        FakeWindowsLoop(),  # type: ignore[arg-type]
        on_signal,
    )

    sigint_handler = installed[signal.SIGINT]
    assert callable(sigint_handler)
    sigint_handler(signal.SIGINT, None)
    assert threadsafe_calls == [on_signal]

    cleanup()
    assert installed[signal.SIGINT] == "prev-sigint"
    if hasattr(signal, "SIGTERM"):
        assert installed[signal.SIGTERM] == "prev-sigterm"

    # Non-main thread (signal.signal raises ValueError) degrades safely without crashing
    def reject_signal(_sig: int, _handler: object) -> object:
        raise ValueError("signal only works in main thread")

    monkeypatch.setattr(signal, "signal", reject_signal)
    noop_cleanup = runner_module._install_shutdown_signal_handlers(
        FakeWindowsLoop(),  # type: ignore[arg-type]
        on_signal,
    )
    noop_cleanup()
