from __future__ import annotations

from datetime import date, datetime, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.models.enums import UserGender, UserStatus
from app.schemas.login_model import (
    ChangePasswordRequest,
    PasswordResetConfirmRequest,
    PasswordResetQuestionRequest,
    RegisterRequest,
    UpdatePasswordResetSecurityRequest,
    UpdateUserProfileRequest,
    UserMeResponse,
)
from app.user_persona.public import WesternSunSign, ZodiacElement


def test_update_user_profile_requires_explicit_nickname() -> None:
    with pytest.raises(ValidationError):
        UpdateUserProfileRequest()


def test_update_user_profile_rejects_extra_fields() -> None:
    with pytest.raises(ValidationError):
        UpdateUserProfileRequest(nickname="Alice", avatar_url="/uploads/avatar.png")  # type: ignore[call-arg]


def test_update_user_profile_normalizes_empty_nickname_to_null() -> None:
    payload = UpdateUserProfileRequest(nickname="   ")

    assert payload.nickname is None


def test_change_password_rejects_extra_fields() -> None:
    with pytest.raises(ValidationError):
        ChangePasswordRequest(
            current_password="old-password",
            new_password="new-password",
            confirm_password="new-password",
            logout_others=True,
        )


def test_register_request_requires_security_question_and_answer() -> None:
    with pytest.raises(ValidationError):
        RegisterRequest(
            account="alice",
            password="new-password",
            confirm_password="new-password",
        )


def test_register_request_normalizes_security_question_and_answer() -> None:
    payload = RegisterRequest(
        account=" alice ",
        password="new-password",
        confirm_password="new-password",
        password_reset_question=" 你的第一只桌宠叫什么？ ",
        password_reset_answer=" haru ",
        gender=UserGender.FEMALE,
        birthday=date(1998, 7, 12),
    )

    assert payload.account == "alice"
    assert payload.password_reset_question == "你的第一只桌宠叫什么？"
    assert payload.password_reset_answer == "haru"
    assert payload.gender == UserGender.FEMALE
    assert payload.birthday == date(1998, 7, 12)


def test_register_request_requires_gender_and_birthday() -> None:
    with pytest.raises(ValidationError):
        RegisterRequest(
            account="alice",
            password="new-password",
            confirm_password="new-password",
            password_reset_question="你的第一只桌宠叫什么？",
            password_reset_answer="haru",
        )


def test_register_request_rejects_future_birthday() -> None:
    with pytest.raises(ValidationError):
        RegisterRequest(
            account="alice",
            password="new-password",
            confirm_password="new-password",
            password_reset_question="你的第一只桌宠叫什么？",
            password_reset_answer="haru",
            gender=UserGender.MALE,
            birthday=date(2999, 1, 1),
        )


def test_update_user_profile_rejects_future_birthday() -> None:
    with pytest.raises(ValidationError):
        UpdateUserProfileRequest(nickname="Alice", birthday=date(2999, 1, 1))


def test_update_user_profile_rejects_zodiac_input() -> None:
    with pytest.raises(ValidationError):
        UpdateUserProfileRequest(nickname="Alice", sun_sign="cancer")  # type: ignore[call-arg]


def test_register_request_rejects_zodiac_input() -> None:
    with pytest.raises(ValidationError):
        RegisterRequest(
            account="alice",
            password="new-password",
            confirm_password="new-password",
            password_reset_question="你的第一只桌宠叫什么？",
            password_reset_answer="haru",
            gender=UserGender.FEMALE,
            birthday=date(1998, 7, 12),
            sun_sign="cancer",  # type: ignore[call-arg]
        )


def test_password_reset_question_request_rejects_extra_fields() -> None:
    with pytest.raises(ValidationError):
        PasswordResetQuestionRequest(account="alice", channel="email")  # type: ignore[call-arg]


def test_password_reset_confirm_rejects_weak_password() -> None:
    with pytest.raises(ValidationError):
        PasswordResetConfirmRequest(
            account="alice",
            password_reset_answer="haru",
            new_password="12345678",
            confirm_password="12345678",
        )


def test_update_password_reset_security_rejects_extra_fields() -> None:
    with pytest.raises(ValidationError):
        UpdatePasswordResetSecurityRequest(
            current_password="old-password",
            password_reset_question="你的第一只桌宠叫什么？",
            password_reset_answer="haru",
            password_reset_channel="email",
        )


def test_update_password_reset_security_normalizes_question_and_answer() -> None:
    payload = UpdatePasswordResetSecurityRequest(
        current_password="old-password",
        password_reset_question=" 你的第一只桌宠叫什么？ ",
        password_reset_answer=" haru ",
    )

    assert payload.password_reset_question == "你的第一只桌宠叫什么？"
    assert payload.password_reset_answer == "haru"


def test_user_me_response_excludes_internal_account_state() -> None:
    now = datetime(2026, 7, 4, 12, 0, tzinfo=timezone.utc)
    user = SimpleNamespace(
        id=1,
        account="alice",
        nickname="Alice",
        gender=UserGender.FEMALE,
        birthday=date(1998, 7, 12),
        role_type="user",
        avatar_url=None,
        status=UserStatus.ACTIVE,
        last_login_at=None,
        created_at=now,
        updated_at=now,
    )

    payload = UserMeResponse.model_validate(user).model_dump()

    assert payload == {
        "id": 1,
        "account": "alice",
        "nickname": "Alice",
        "gender": UserGender.FEMALE,
        "birthday": date(1998, 7, 12),
        "astro": {
            "system": "tropical_western",
            "sun_sign": WesternSunSign.CANCER,
            "sun_sign_label": "巨蟹座",
            "element": ZodiacElement.WATER,
            "element_label": "水象",
            "source": "computed_from_birthday",
        },
        "avatar_url": None,
        "last_login_at": None,
        "created_at": now,
        "updated_at": now,
    }


def test_user_me_response_omits_astro_without_birthday() -> None:
    now = datetime(2026, 7, 4, 12, 0, tzinfo=timezone.utc)
    user = SimpleNamespace(
        id=1,
        account="alice",
        nickname="Alice",
        gender=UserGender.FEMALE,
        birthday=None,
        role_type="user",
        avatar_url=None,
        status=UserStatus.ACTIVE,
        last_login_at=None,
        created_at=now,
        updated_at=now,
    )

    payload = UserMeResponse.model_validate(user).model_dump()

    assert payload["birthday"] is None
    assert payload["astro"] is None
