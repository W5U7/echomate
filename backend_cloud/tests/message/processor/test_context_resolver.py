from __future__ import annotations

from datetime import date
from types import SimpleNamespace

import pytest

from app.core.errors import ValidationError
from app.message.processor import context_resolver as context_resolver_module
from app.message.processor.context_resolver import CharacterContextResolver
from app.user_persona.public import resolve_user_astro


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

    async def fake_get_user_birthday_by_id(query_db: object, user_id: int) -> date:
        assert query_db is db
        assert user_id == 7
        return date(1998, 7, 12)

    monkeypatch.setattr(
        context_resolver_module,
        "get_profile_by_character_id",
        fake_get_profile_by_character_id,
    )
    monkeypatch.setattr(
        context_resolver_module,
        "get_user_birthday_by_id",
        fake_get_user_birthday_by_id,
    )

    context = await CharacterContextResolver().resolve(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=10,
    )

    assert context.system_prompt == "Be concise."
    assert context.personality_traits == "calm"
    assert context.speaking_style == "gentle"
    assert context.user_astro == resolve_user_astro(date(1998, 7, 12))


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
            user_id=7,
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

    async def fake_get_birthday(_db: object, _user_id: int) -> None:
        return None

    monkeypatch.setattr(context_resolver_module, "get_profile_by_character_id", fake_get_profile)
    monkeypatch.setattr(context_resolver_module, "get_user_birthday_by_id", fake_get_birthday)

    with pytest.raises(ValidationError) as exc_info:
        await CharacterContextResolver().resolve(
            db=object(),  # type: ignore[arg-type]
            user_id=7,
            character_id=10,
        )

    assert exc_info.value.code == "INVALID_CHARACTER_RUNTIME_CONFIG"
    assert f"profile.{field_name}" in exc_info.value.message
