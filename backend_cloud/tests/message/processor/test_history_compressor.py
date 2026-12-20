from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.message.processor import history_compressor as history_compressor_module
from app.message.processor.history_summary.types import SummaryJSONObject
from app.message.processor.history_compressor import ConversationHistoryCompressor


class FakeDb:
    def __init__(self) -> None:
        self.flush_count = 0
        self.commit_count = 0

    async def flush(self) -> None:
        self.flush_count += 1

    async def commit(self) -> None:
        self.commit_count += 1

    async def rollback(self) -> None:
        return None


def _session_factory(db: FakeDb):
    @asynccontextmanager
    async def _ctx():
        yield db

    return _ctx


class FakeSummaryRunner:
    def __init__(self, output: SummaryJSONObject | None) -> None:
        self.output = output
        self.calls: list[dict[str, object]] = []

    async def run(self, summary_input: object) -> SummaryJSONObject | None:
        self.calls.append({"summary_input": summary_input})
        return self.output


class FakeMemoryRepository:
    def __init__(self, *, existing_summary: object | None = None) -> None:
        self.existing_summary = existing_summary
        self.get_calls: list[dict[str, object]] = []
        self.upsert_calls: list[dict[str, object]] = []

    async def get_conversation_summary(self, db: object, *, conversation_id: int) -> object | None:
        self.get_calls.append({"db": db, "conversation_id": conversation_id})
        return self.existing_summary

    async def upsert_conversation_summary(self, db: object, **kwargs: object) -> object:
        self.upsert_calls.append({"db": db, **kwargs})
        return SimpleNamespace(id=1000, **kwargs)


def _ready_histories() -> list[SimpleNamespace]:
    return [
        SimpleNamespace(
            id=900,
            turn_index=1,
            merged_user_content="我最近在准备考试",
            assistant_content="我会陪你复习",
            source_user_message_ids=[501],
            created_at=datetime(2026, 5, 6, 13, 43, 52, tzinfo=timezone.utc),
        ),
        SimpleNamespace(
            id=901,
            turn_index=2,
            merged_user_content="我喜欢喝茶",
            assistant_content="那我们休息时聊聊茶",
            source_user_message_ids=[502],
            created_at=datetime(2026, 5, 6, 14, 1, 2, tzinfo=timezone.utc),
        ),
    ]


def _patch_ready_compression_dependencies(
    monkeypatch: pytest.MonkeyPatch,
    *,
    conversation: SimpleNamespace,
    profile: SimpleNamespace,
    histories: list[SimpleNamespace],
    marked: dict[str, object],
) -> None:
    async def fake_count_uncompressed_completed_merge_histories_by_conversation(**_: object) -> int:
        return 21

    async def fake_get_conversation_by_id(**kwargs: object) -> object:
        assert kwargs["conversation_id"] == 100
        return conversation

    async def fake_get_profile_by_character_id(**kwargs: object) -> object:
        assert kwargs["character_id"] == 10
        return profile

    async def fake_list_oldest_uncompressed_completed_merge_histories_by_conversation(
        **kwargs: object,
    ) -> list[SimpleNamespace]:
        assert kwargs["conversation_id"] == 100
        assert kwargs["limit"] == 2
        return histories

    async def fake_mark_merge_histories_compressed(**kwargs: object) -> int:
        marked.update(kwargs)
        return len(kwargs["merge_history_ids"])  # type: ignore[arg-type]

    monkeypatch.setattr(
        history_compressor_module,
        "count_uncompressed_completed_merge_histories_by_conversation",
        fake_count_uncompressed_completed_merge_histories_by_conversation,
    )
    monkeypatch.setattr(history_compressor_module, "get_conversation_by_id", fake_get_conversation_by_id)
    monkeypatch.setattr(
        history_compressor_module,
        "get_profile_by_character_id",
        fake_get_profile_by_character_id,
    )
    monkeypatch.setattr(
        history_compressor_module,
        "list_oldest_uncompressed_completed_merge_histories_by_conversation",
        fake_list_oldest_uncompressed_completed_merge_histories_by_conversation,
    )
    monkeypatch.setattr(
        history_compressor_module,
        "mark_merge_histories_compressed",
        fake_mark_merge_histories_compressed,
    )


@pytest.mark.asyncio
async def test_history_compressor_skips_when_uncompressed_turns_do_not_exceed_threshold(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()

    async def fake_count_uncompressed_completed_merge_histories_by_conversation(**kwargs: object) -> int:
        assert kwargs["conversation_id"] == 100
        return 20

    monkeypatch.setattr(
        history_compressor_module,
        "count_uncompressed_completed_merge_histories_by_conversation",
        fake_count_uncompressed_completed_merge_histories_by_conversation,
    )

    compressor = ConversationHistoryCompressor(
        summary_runner=FakeSummaryRunner({}),
        threshold_turns=20,
        compress_turns=10,
    )

    result = await compressor.compress_if_needed_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        conversation_id=100,
        character_id=10,
        user_id=1,
        trace_id="trace-summary",
    )

    assert result.compressed is False
    assert result.compressed_turn_count == 0
    assert db.flush_count == 0


@pytest.mark.asyncio
async def test_history_compressor_updates_conversation_summary_and_marks_old_turns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    conversation = SimpleNamespace(
        id=100,
        user_id=1,
        character_id=10,
    )
    profile = SimpleNamespace(
        id=90,
        character_id=10,
    )
    histories = _ready_histories()
    marked: dict[str, object] = {}
    _patch_ready_compression_dependencies(
        monkeypatch,
        conversation=conversation,
        profile=profile,
        histories=histories,
        marked=marked,
    )

    memory_repository = FakeMemoryRepository(
        existing_summary=SimpleNamespace(
            summary_text="existing",
            summary_json={"items": [{"date": "2026-05-05", "event": "existing"}]},
        )
    )
    summary_runner = FakeSummaryRunner(
        {
            "text": "[2026-05-06]：用户告诉我最近在准备考试，我答应陪他复习。",
            "json": {
                "items": [
                    {
                        "date": "2026-05-06",
                        "event": "用户告诉我最近在准备考试，我答应陪他复习。",
                    }
                ]
            },
        }
    )
    compressor = ConversationHistoryCompressor(
        summary_runner=summary_runner,
        memory_repository=memory_repository,  # type: ignore[arg-type]
        threshold_turns=20,
        compress_turns=2,
    )

    result = await compressor.compress_if_needed_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        conversation_id=100,
        character_id=10,
        user_id=1,
        trace_id="trace-summary",
    )

    assert result.compressed is True
    assert result.compressed_turn_count == 2
    assert memory_repository.get_calls == [{"db": db, "conversation_id": 100}]
    assert len(memory_repository.upsert_calls) == 1
    upsert_call = memory_repository.upsert_calls[0]
    assert upsert_call["conversation_id"] == 100
    assert upsert_call["user_id"] == 1
    assert upsert_call["character_id"] == 10
    assert upsert_call["summary_text"] == "[2026-05-06]：用户告诉我最近在准备考试，我答应陪他复习。"
    assert summary_runner.output is not None
    assert upsert_call["summary_json"] == summary_runner.output["json"]
    assert marked["merge_history_ids"] == [900, 901]
    assert marked["compressed_at"] is not None
    assert db.flush_count == 1
    summary_input = summary_runner.calls[0]["summary_input"]
    assert summary_input.conversation_summary is not None
    assert summary_input.conversation_summary["text"].startswith("[2026-05-05]")
    assert summary_input.conversation_summary["json"] == {
        "items": [{"date": "2026-05-05", "event": "existing"}]
    }
    assert [item.turn_index for item in summary_input.histories] == [1, 2]
    assert [item.created_at for item in summary_input.histories] == [
        datetime(2026, 5, 6, 13, 43, 52, tzinfo=timezone.utc),
        datetime(2026, 5, 6, 14, 1, 2, tzinfo=timezone.utc),
    ]
    assert summary_input.metadata == {"user_id": 1, "trace_id": "trace-summary"}


@pytest.mark.asyncio
async def test_history_compressor_does_not_mark_or_write_when_summary_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10)
    profile = SimpleNamespace(id=90, character_id=10)
    memory_repository = FakeMemoryRepository()
    marked: dict[str, object] = {}
    _patch_ready_compression_dependencies(
        monkeypatch,
        conversation=conversation,
        profile=profile,
        histories=_ready_histories(),
        marked=marked,
    )

    compressor = ConversationHistoryCompressor(
        summary_runner=FakeSummaryRunner(None),
        memory_repository=memory_repository,  # type: ignore[arg-type]
        threshold_turns=20,
        compress_turns=2,
    )

    result = await compressor.compress_if_needed_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        conversation_id=100,
        character_id=10,
        user_id=1,
        trace_id="trace-summary",
    )

    assert result.compressed is False
    assert result.compressed_turn_count == 0
    assert marked == {}
    assert memory_repository.upsert_calls == []
    assert db.flush_count == 0


@pytest.mark.asyncio
async def test_history_compressor_does_not_mark_old_turns_with_empty_output(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10)
    profile = SimpleNamespace(id=90, character_id=10)
    memory_repository = FakeMemoryRepository()
    marked: dict[str, object] = {}
    _patch_ready_compression_dependencies(
        monkeypatch,
        conversation=conversation,
        profile=profile,
        histories=_ready_histories(),
        marked=marked,
    )

    compressor = ConversationHistoryCompressor(
        summary_runner=FakeSummaryRunner({}),
        memory_repository=memory_repository,  # type: ignore[arg-type]
        threshold_turns=20,
        compress_turns=2,
    )

    result = await compressor.compress_if_needed_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        conversation_id=100,
        character_id=10,
        user_id=1,
        trace_id="trace-summary",
    )

    assert result.compressed is False
    assert result.compressed_turn_count == 0
    assert marked == {}
    assert memory_repository.upsert_calls == []
    assert db.flush_count == 0


@pytest.mark.asyncio
async def test_history_compressor_marks_turns_compressed_on_valid_empty_summary_doc(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10)
    profile = SimpleNamespace(id=90, character_id=10)
    memory_repository = FakeMemoryRepository()
    marked: dict[str, object] = {}
    _patch_ready_compression_dependencies(
        monkeypatch,
        conversation=conversation,
        profile=profile,
        histories=_ready_histories(),
        marked=marked,
    )

    compressor = ConversationHistoryCompressor(
        summary_runner=FakeSummaryRunner({"text": "", "json": {"items": []}}),
        memory_repository=memory_repository,  # type: ignore[arg-type]
        threshold_turns=20,
        compress_turns=2,
    )

    result = await compressor.compress_if_needed_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        conversation_id=100,
        character_id=10,
        user_id=1,
        trace_id="trace-empty-valid",
    )

    assert result.compressed is True
    assert result.compressed_turn_count == 2
    assert marked["merge_history_ids"] == [900, 901]
    assert memory_repository.upsert_calls == []
    assert db.flush_count == 1


@pytest.mark.asyncio
async def test_history_compressor_strips_proactive_prompt_from_user_content(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10, channel="live2d")
    profile = SimpleNamespace(id=90, character_id=10)
    proactive_histories = [
        SimpleNamespace(
            id=910,
            turn_index=1,
            turn_kind="proactive",
            merged_user_content="请以当前角色身份发起一次自然、简短的桌宠陪伴互动。",
            assistant_content="写了半天代码，记得伸个懒腰呀～",
            source_user_message_ids=[],
            created_at=datetime(2026, 5, 6, 13, 43, 52, tzinfo=timezone.utc),
        ),
        SimpleNamespace(
            id=911,
            turn_index=2,
            turn_kind="proactive",
            merged_user_content="用户在 IDE 排查测试报错",
            assistant_content="这个报错看起来是少了个字段，慢慢来！",
            source_user_message_ids=[],
            created_at=datetime(2026, 5, 6, 14, 1, 2, tzinfo=timezone.utc),
        ),
    ]
    marked: dict[str, object] = {}
    _patch_ready_compression_dependencies(
        monkeypatch,
        conversation=conversation,
        profile=profile,
        histories=proactive_histories,
        marked=marked,
    )

    summary_runner = FakeSummaryRunner(
        {
            "text": "[2026-05-06]：SELF_BOT 提醒 CONTACT_USER 休息并鼓励排查报错。",
            "json": {
                "items": [
                    {
                        "date": "2026-05-06",
                        "event": "SELF_BOT 提醒 CONTACT_USER 休息并鼓励排查报错。",
                    }
                ]
            },
        }
    )
    compressor = ConversationHistoryCompressor(
        summary_runner=summary_runner,
        memory_repository=FakeMemoryRepository(),  # type: ignore[arg-type]
        threshold_turns=20,
        compress_turns=2,
    )

    result = await compressor.compress_if_needed_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        conversation_id=100,
        character_id=10,
        user_id=1,
        trace_id="trace-live2d-summary",
    )

    assert result.compressed is True
    assert result.compressed_turn_count == 2
    summary_input = summary_runner.calls[0]["summary_input"]
    assert [(item.turn_kind, item.user_content, item.assistant_content) for item in summary_input.histories] == [
        ("proactive", "", "写了半天代码，记得伸个懒腰呀～"),
        ("proactive", "", "这个报错看起来是少了个字段，慢慢来！"),
    ]
