from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.core.errors import ValidationError
from app.message.processor import context_resolver as context_resolver_module
from app.message.processor.context_resolver import CharacterContextResolver


@pytest.mark.asyncio
async def test_character_context_resolver_returns_validated_profile_context(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = object()
    profile = SimpleNamespace(
        system_prompt="Be concise.",
        personality_traits="calm",
        speaking_style="gentle",
    )

    async def fake_get_profile_by_character_id(*, db: object, character_id: int) -> object:
        assert character_id == 10
        return profile

    monkeypatch.setattr(
        context_resolver_module,
        "get_profile_by_character_id",
        fake_get_profile_by_character_id,
    )

    context = await CharacterContextResolver().resolve(
        db=db,  # type: ignore[arg-type]
        character_id=10,
    )

    assert context.system_prompt == "Be concise."
    assert context.personality_traits == "calm"
    assert context.speaking_style == "gentle"
    assert context.model_id == "default"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("raw_model_id", "expected_model_id"),
    [
        ("pixel-cat", "pixel-cat"),
        ("pixel-dog", "pixel-dog"),
        ("pixel-slime", "pixel-slime"),
        ("  pixel-cat  ", "pixel-cat"),
        ("unknown-pet", "default"),
        (None, "default"),
    ],
)
async def test_character_context_resolver_propagates_normalized_live2d_model_id(
    monkeypatch: pytest.MonkeyPatch,
    raw_model_id: object,
    expected_model_id: str,
) -> None:
    profile = SimpleNamespace(
        system_prompt="Be concise.",
        personality_traits="calm",
        speaking_style="gentle",
        reply_strategy={"live2d": {"model_id": raw_model_id}},
    )

    async def fake_get_profile(*, db: object, character_id: int) -> object:
        return profile

    monkeypatch.setattr(context_resolver_module, "get_profile_by_character_id", fake_get_profile)

    context = await CharacterContextResolver().resolve(
        db=object(),  # type: ignore[arg-type]
        character_id=10,
    )

    assert context.model_id == expected_model_id


@pytest.mark.asyncio
async def test_character_context_resolver_rejects_missing_profile(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_get_profile_by_character_id(*, db: object, character_id: int) -> None:
        return None

    monkeypatch.setattr(
        context_resolver_module,
        "get_profile_by_character_id",
        fake_get_profile_by_character_id,
    )

    with pytest.raises(ValidationError) as exc_info:
        await CharacterContextResolver().resolve(
            db=object(),  # type: ignore[arg-type]
            character_id=10,
        )

    assert exc_info.value.code == "CHARACTER_PROFILE_REQUIRED"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("field_name", "bad_value"),
    [
        ("system_prompt", 123),
        ("personality_traits", ["calm"]),
        ("speaking_style", {"tone": "gentle"}),
    ],
)
async def test_character_context_resolver_rejects_non_string_profile_fields(
    monkeypatch: pytest.MonkeyPatch,
    field_name: str,
    bad_value: object,
) -> None:
    profile_data: dict[str, object] = {
        "system_prompt": "Be concise.",
        "personality_traits": None,
        "speaking_style": "gentle",
    }
    profile_data[field_name] = bad_value

    async def fake_get_profile(*, db: object, character_id: int) -> object:
        return SimpleNamespace(**profile_data)

    monkeypatch.setattr(context_resolver_module, "get_profile_by_character_id", fake_get_profile)

    with pytest.raises(ValidationError) as exc_info:
        await CharacterContextResolver().resolve(
            db=object(),  # type: ignore[arg-type]
            character_id=10,
        )

    assert exc_info.value.code == "INVALID_CHARACTER_RUNTIME_CONFIG"
    assert f"profile.{field_name}" in exc_info.value.message
