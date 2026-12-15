from __future__ import annotations

import pytest

from app.memory.idempotency import build_memory_capture_key


def test_memory_capture_key_is_stable_for_source_message_order() -> None:
    left = build_memory_capture_key(
        memory_kind="user_profile_fact",
        user_id=1,
        character_id=10,
        memory_type="like",
        content="  用户   喜欢黑咖啡 ",
        source_message_ids=[502, 501, 501],
    )
    right = build_memory_capture_key(
        memory_kind="user_profile_fact",
        user_id=1,
        character_id=10,
        memory_type="like",
        content="用户 喜欢黑咖啡",
        source_message_ids=[501, 502],
    )

    assert left == right
    assert left.startswith("user_profile_fact:")


def test_memory_capture_key_changes_by_memory_kind() -> None:
    profile_key = build_memory_capture_key(
        memory_kind="user_profile_fact",
        user_id=1,
        character_id=10,
        content="用户喜欢黑咖啡",
        source_message_ids=[501],
    )
    note_key = build_memory_capture_key(
        memory_kind="explicit_note",
        user_id=1,
        character_id=10,
        content="用户喜欢黑咖啡",
        source_message_ids=[501],
    )

    assert profile_key != note_key


def test_memory_capture_key_requires_character_id() -> None:
    with pytest.raises(ValueError):
        build_memory_capture_key(
            memory_kind="user_profile_fact",
            user_id=1,
            character_id=None,  # type: ignore[arg-type]
            content="用户喜欢黑咖啡",
            source_message_ids=[501],
        )
