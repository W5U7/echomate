from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.message.processor import history_resolver as history_resolver_module
from app.message.processor.history_resolver import ConversationHistoryResolver


@pytest.mark.asyncio
async def test_conversation_history_resolver_returns_merge_history_turns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = object()
    created_at = datetime.now(timezone.utc)
    merge_histories = [
        SimpleNamespace(
            id=900,
            conversation_id=100,
            turn_index=1,
            merged_user_content="hello\nwhat can you do?",
            assistant_content="hi, I can help",
            created_at=created_at,
        ),
        SimpleNamespace(
            id=901,
            conversation_id=100,
            turn_index=2,
            merged_user_content="tell me more",
            assistant_content="sure",
            created_at=created_at,
        ),
    ]

    async def fake_list_completed_merge_histories_by_conversation(
        *,
        db: object,
        conversation_id: int,
        limit: int,
    ) -> list[object]:
        assert conversation_id == 100
        assert limit == 4
        return merge_histories

    monkeypatch.setattr(
        history_resolver_module,
        "list_completed_merge_histories_by_conversation",
        fake_list_completed_merge_histories_by_conversation,
    )

    history = await ConversationHistoryResolver(max_messages=4).resolve(
        db=db,  # type: ignore[arg-type]
        conversation_id=100,
    )

    assert [item.id for item in history] == [900, 900, 901, 901]
    assert [item.sender_type for item in history] == ["user", "assistant", "user", "assistant"]
    assert [item.content for item in history] == [
        "hello\nwhat can you do?",
        "hi, I can help",
        "tell me more",
        "sure",
    ]
    assert [item.message_group_type for item in history] == [
        "merged_user",
        "assistant_full",
        "merged_user",
        "assistant_full",
    ]
    assert [item.merge_history_id for item in history] == [900, 900, 901, 901]
    assert [item.created_at for item in history] == [created_at, created_at, created_at, created_at]


@pytest.mark.asyncio
async def test_conversation_history_resolver_skips_empty_merge_content(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_at = datetime.now(timezone.utc)
    merge_histories = [
        SimpleNamespace(
            id=900,
            conversation_id=100,
            turn_index=1,
            merged_user_content="   ",
            assistant_content="assistant answer",
            created_at=created_at,
        ),
    ]

    async def fake_list_completed_merge_histories_by_conversation(**_: object) -> list[object]:
        return merge_histories

    monkeypatch.setattr(
        history_resolver_module,
        "list_completed_merge_histories_by_conversation",
        fake_list_completed_merge_histories_by_conversation,
    )

    history = await ConversationHistoryResolver(max_messages=2).resolve(
        db=object(),  # type: ignore[arg-type]
        conversation_id=100,
    )

    assert [item.sender_type for item in history] == ["assistant"]
    assert [item.content for item in history] == ["assistant answer"]


@pytest.mark.asyncio
async def test_conversation_history_resolver_does_not_replay_proactive_task_as_user_message(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_at = datetime.now(timezone.utc)
    merge_histories = [
        SimpleNamespace(
            id=902,
            conversation_id=100,
            turn_index=1,
            turn_kind="proactive",
            merged_user_content="请根据截图主动关心用户",
            assistant_content="代码写久了，记得稍微活动一下。",
            created_at=created_at,
        )
    ]

    async def fake_list_completed_merge_histories_by_conversation(**_: object) -> list[object]:
        return merge_histories

    monkeypatch.setattr(
        history_resolver_module,
        "list_completed_merge_histories_by_conversation",
        fake_list_completed_merge_histories_by_conversation,
    )

    history = await ConversationHistoryResolver(max_messages=2).resolve(
        db=object(),  # type: ignore[arg-type]
        conversation_id=100,
    )

    assert [item.sender_type for item in history] == ["assistant"]
    assert [item.content for item in history] == ["代码写久了，记得稍微活动一下。"]


@pytest.mark.asyncio
async def test_conversation_history_resolver_keeps_latest_twenty_prompt_messages(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_at = datetime.now(timezone.utc)
    merge_histories = [
        SimpleNamespace(
            id=900 + index,
            conversation_id=100,
            turn_index=index + 1,
            merged_user_content=f"user {index}",
            assistant_content=f"assistant {index}",
            created_at=created_at,
        )
        for index in range(12)
    ]

    async def fake_list_completed_merge_histories_by_conversation(
        *,
        db: object,
        conversation_id: int,
        limit: int,
    ) -> list[object]:
        assert conversation_id == 100
        assert limit == 20
        return merge_histories

    monkeypatch.setattr(
        history_resolver_module,
        "list_completed_merge_histories_by_conversation",
        fake_list_completed_merge_histories_by_conversation,
    )

    history = await ConversationHistoryResolver().resolve(
        db=object(),  # type: ignore[arg-type]
        conversation_id=100,
    )

    assert len(history) == 20
    assert history[0].merge_history_id == 902
    assert history[0].sender_type == "user"
    assert history[-1].merge_history_id == 911
    assert history[-1].sender_type == "assistant"
