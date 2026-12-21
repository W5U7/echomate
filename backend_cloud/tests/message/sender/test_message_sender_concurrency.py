from __future__ import annotations

import pytest

from app.message.sender.message_sender import MessageSender


class _FakePublisher:
    def __init__(self) -> None:
        self.events: list[tuple[int, str, dict[str, object]]] = []

    async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
        self.events.append((user_id, event, data))


@pytest.mark.asyncio
async def test_send_pet_reaction_publishes_live2d_sse_without_db_writes() -> None:
    publisher = _FakePublisher()
    sender = MessageSender(publisher)

    await sender.send_pet_reaction(
        user_id=2,
        character_id=3,
        interaction_id="int_react_1",
        observation_id="obs_react_1",
        emotion="curious",
        micro_action="peek",
        duration_ms=2400,
        trace_id="trace-react",
    )

    assert len(publisher.events) == 1
    user_id, event_name, payload = publisher.events[0]
    assert user_id == 2
    assert event_name == "pet_reaction"
    assert payload["character_id"] == 3
    assert payload["display_target"] == "live2d"
    assert payload["interaction_id"] == "int_react_1"
    assert payload["observation_id"] == "obs_react_1"
    assert payload["emotion"] == "curious"
    assert payload["micro_action"] == "peek"
    assert payload["duration_ms"] == 2400
