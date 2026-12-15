from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.runtime import CharacterReplyContext
from app.core.errors import ValidationError
from app.crud.auth import get_user_birthday_by_id
from app.crud.character import get_profile_by_character_id
from app.user_persona.public import resolve_user_astro


class CharacterContextResolver:
    """Read the exact profile snapshot needed by character runtime."""

    async def resolve(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
    ) -> CharacterReplyContext:
        """读取角色资料快照，并校验 runtime 所需配置结构。"""
        profile = await get_profile_by_character_id(db=db, character_id=character_id)
        if profile is None:
            raise ValidationError(
                "Character profile is required before runtime reply",
                code="CHARACTER_PROFILE_REQUIRED",
            )

        birthday = await get_user_birthday_by_id(db, user_id)
        return CharacterReplyContext(
            system_prompt=_require_optional_str(profile.system_prompt, "profile.system_prompt"),
            personality_traits=_require_optional_str(profile.personality_traits, "profile.personality_traits"),
            speaking_style=_require_optional_str(profile.speaking_style, "profile.speaking_style"),
            user_astro=resolve_user_astro(birthday),
        )


def _require_optional_str(value: object, field_name: str) -> str | None:
    """校验角色配置字段必须是字符串或空值。"""
    if value is None or isinstance(value, str):
        return value
    raise ValidationError(
        f"{field_name} must be a string or null",
        code="INVALID_CHARACTER_RUNTIME_CONFIG",
    )
