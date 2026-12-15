from dataclasses import asdict
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator

from app.core.auth_policy import (
    ACCOUNT_PATTERN_TEXT,
    MAX_PASSWORD_RESET_ANSWER_LENGTH,
    MAX_PASSWORD_RESET_QUESTION_LENGTH,
    MAX_NICKNAME_LENGTH,
    MAX_PASSWORD_LENGTH,
    birthday_policy_message,
    violates_password_policy,
)
from app.models.enums import UserGender
from app.user_persona.public import (
    WesternSunSign,
    ZodiacElement,
    resolve_user_astro,
)


class StrictRequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LoginRequest(StrictRequestModel):
    account: str = Field(min_length=4, max_length=32, pattern=ACCOUNT_PATTERN_TEXT)
    password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)

    @field_validator("account", mode="before")
    @classmethod
    def normalize_account(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class RegisterRequest(StrictRequestModel):
    account: str = Field(min_length=4, max_length=32, pattern=ACCOUNT_PATTERN_TEXT)
    password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)
    confirm_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)
    password_reset_question: str = Field(min_length=1, max_length=MAX_PASSWORD_RESET_QUESTION_LENGTH)
    password_reset_answer: str = Field(min_length=1, max_length=MAX_PASSWORD_RESET_ANSWER_LENGTH)
    nickname: str | None = Field(default=None, max_length=MAX_NICKNAME_LENGTH)
    gender: UserGender
    birthday: date

    @field_validator("account", mode="before")
    @classmethod
    def normalize_account(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("nickname", mode="before")
    @classmethod
    def normalize_nickname(cls, value: object) -> object:
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        nickname = value.strip()
        return nickname or None

    @field_validator("password_reset_question", "password_reset_answer", mode="before")
    @classmethod
    def normalize_required_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("password")
    @classmethod
    def validate_password_policy(cls, value: str) -> str:
        if violates_password_policy(value):
            raise ValueError("密码至少 8 位，且不能为纯数字")
        return value

    @field_validator("birthday")
    @classmethod
    def validate_birthday_range(cls, value: date) -> date:
        message = birthday_policy_message(value)
        if message:
            raise ValueError(message)
        return value


class PasswordResetQuestionRequest(StrictRequestModel):
    account: str = Field(min_length=4, max_length=32, pattern=ACCOUNT_PATTERN_TEXT)

    @field_validator("account", mode="before")
    @classmethod
    def normalize_account(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class PasswordResetQuestionResponse(BaseModel):
    account: str
    password_reset_question: str


class PasswordResetConfirmRequest(StrictRequestModel):
    account: str = Field(min_length=4, max_length=32, pattern=ACCOUNT_PATTERN_TEXT)
    password_reset_answer: str = Field(min_length=1, max_length=MAX_PASSWORD_RESET_ANSWER_LENGTH)
    new_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)
    confirm_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)

    @field_validator("account", "password_reset_answer", mode="before")
    @classmethod
    def normalize_required_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("new_password")
    @classmethod
    def validate_password_policy(cls, value: str) -> str:
        if violates_password_policy(value):
            raise ValueError("密码至少 8 位，且不能为纯数字")
        return value


class ChangePasswordRequest(StrictRequestModel):
    current_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)
    new_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)
    confirm_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)

    @field_validator("new_password")
    @classmethod
    def validate_password_policy(cls, value: str) -> str:
        if violates_password_policy(value):
            raise ValueError("密码至少 8 位，且不能为纯数字")
        return value


class UpdatePasswordResetSecurityRequest(StrictRequestModel):
    current_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)
    password_reset_question: str = Field(min_length=1, max_length=MAX_PASSWORD_RESET_QUESTION_LENGTH)
    password_reset_answer: str = Field(min_length=1, max_length=MAX_PASSWORD_RESET_ANSWER_LENGTH)

    @field_validator("password_reset_question", "password_reset_answer", mode="before")
    @classmethod
    def normalize_required_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class UpdateUserProfileRequest(StrictRequestModel):
    nickname: str | None = Field(max_length=MAX_NICKNAME_LENGTH)
    gender: UserGender | None = None
    birthday: date | None = None

    @field_validator("nickname", mode="before")
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        return normalized or None

    @field_validator("birthday")
    @classmethod
    def validate_optional_birthday_range(cls, value: date | None) -> date | None:
        if value is None:
            return None
        message = birthday_policy_message(value)
        if message:
            raise ValueError(message)
        return value


class UserAstroProfileResponse(BaseModel):
    system: Literal["tropical_western"]
    sun_sign: WesternSunSign
    sun_sign_label: str
    element: ZodiacElement
    element_label: str
    source: Literal["computed_from_birthday"]


class UserMeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    account: str
    nickname: str | None = None
    gender: UserGender | None = None
    birthday: date | None = None
    avatar_url: str | None = None
    last_login_at: datetime | None = None
    created_at: datetime
    updated_at: datetime

    @computed_field
    @property
    def astro(self) -> UserAstroProfileResponse | None:
        """由生日现场推导星座快照，不从用户表读取派生列。"""
        snapshot = resolve_user_astro(self.birthday)
        if snapshot is None:
            return None
        return UserAstroProfileResponse.model_validate(asdict(snapshot))


class AuthSessionResponse(BaseModel):
    result: Literal["success"]
    user: UserMeResponse


class AuthActionResponse(BaseModel):
    result: Literal["success"]
