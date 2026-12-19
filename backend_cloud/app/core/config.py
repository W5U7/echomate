from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


BACKEND_ROOT = Path(__file__).resolve().parents[2]
EXAMPLE_SECRET_KEY = "change-me-generate-with-openssl-rand-hex-32"

_WILDCARD_ORIGIN_REGEX_TOKENS = frozenset(
    {
        "*",
        ".*",
        ".*?",
        ".+",
        ".+?",
        "(.*)",
        "(.+)",
        "(?:.*)",
        "(?:.+)",
    }
)


def _is_wildcard_origin_regex(pattern: str) -> bool:
    stripped = pattern.strip()
    if stripped in {"*", ".*", ".+", "^.*$", "^.+$"}:
        return True
    core = stripped
    while core.startswith("^"):
        core = core[1:]
    while core.endswith("$"):
        core = core[:-1]
    return core.strip() in _WILDCARD_ORIGIN_REGEX_TOKENS


class Settings(BaseSettings):
    ENV: Literal["development", "test", "production"]

    SECRET_KEY: str = Field(min_length=32)
    DATABASE_URL: str = Field(min_length=1)
    REDIS_URL: str = "redis://127.0.0.1:6379/0"

    CORS_ALLOW_ORIGINS: Annotated[list[str], NoDecode] = Field(default_factory=list)
    CORS_ALLOW_ORIGIN_REGEX: str | None = None
    COOKIE_SECURE: bool | None = None
    DEBUG_LLM_TRACE: bool = False
    LLM_ALLOW_PRIVATE_ENDPOINTS: bool = True

    model_config = SettingsConfigDict(env_file=BACKEND_ROOT / ".env", extra="forbid")

    @field_validator(
        "SECRET_KEY",
        "DATABASE_URL",
        "REDIS_URL",
        mode="before",
    )
    @classmethod
    def strip_required_strings(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("CORS_ALLOW_ORIGINS", mode="before")
    @classmethod
    def parse_cors_allow_origins(cls, value: object) -> list[str]:
        if value is None:
            return []
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return []
            if raw.startswith("["):
                try:
                    parsed = json.loads(raw)
                except json.JSONDecodeError as exc:
                    raise ValueError(
                        "CORS_ALLOW_ORIGINS must be valid JSON or comma-separated origins"
                    ) from exc
                if not isinstance(parsed, list):
                    raise ValueError("CORS_ALLOW_ORIGINS JSON value must be a list of strings")
                items = parsed
            else:
                items = raw.split(",")
        elif isinstance(value, (list, tuple, set)):
            items = list(value)
        else:
            raise ValueError(
                "CORS_ALLOW_ORIGINS must be a list of strings or a comma-separated string"
            )

        origins: list[str] = []
        for item in items:
            if not isinstance(item, str):
                raise ValueError("CORS_ALLOW_ORIGINS entries must be strings")
            cleaned = item.strip()
            if cleaned:
                origins.append(cleaned)
        return origins

    @field_validator("CORS_ALLOW_ORIGIN_REGEX", mode="before")
    @classmethod
    def normalize_cors_allow_origin_regex(cls, value: object) -> object:
        if value is None:
            return None
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("COOKIE_SECURE", mode="before")
    @classmethod
    def normalize_optional_cookie_secure(cls, value: object) -> object:
        if value is None:
            return None
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @model_validator(mode="after")
    def validate_production_settings(self) -> "Settings":
        if self.ENV == "production":
            if self.SECRET_KEY == EXAMPLE_SECRET_KEY:
                raise ValueError("production SECRET_KEY must not use the example value")
            if "*" in self.CORS_ALLOW_ORIGINS:
                raise ValueError("production CORS_ALLOW_ORIGINS must not contain '*'")
            if self.CORS_ALLOW_ORIGIN_REGEX is not None and _is_wildcard_origin_regex(
                self.CORS_ALLOW_ORIGIN_REGEX
            ):
                raise ValueError("production CORS_ALLOW_ORIGIN_REGEX must not be a wildcard")

        if self.CORS_ALLOW_ORIGIN_REGEX is not None:
            if self.CORS_ALLOW_ORIGIN_REGEX == "*":
                raise ValueError("CORS_ALLOW_ORIGIN_REGEX must be a valid regular expression")
            try:
                re.compile(self.CORS_ALLOW_ORIGIN_REGEX)
            except re.error as exc:
                raise ValueError("CORS_ALLOW_ORIGIN_REGEX must be a valid regular expression") from exc
        return self

    @property
    def cookie_secure_effective(self) -> bool:
        if self.COOKIE_SECURE is not None:
            return self.COOKIE_SECURE
        return self.ENV == "production"

    def cors_middleware_kwargs(self) -> dict[str, Any]:
        return resolve_cors_policy(self)


def resolve_cors_policy(app_settings: Settings) -> dict[str, Any]:
    if app_settings.ENV == "production":
        allow_origins = list(app_settings.CORS_ALLOW_ORIGINS)
        allow_origin_regex = app_settings.CORS_ALLOW_ORIGIN_REGEX
        allow_credentials = bool(allow_origins or allow_origin_regex)
    elif app_settings.CORS_ALLOW_ORIGINS or app_settings.CORS_ALLOW_ORIGIN_REGEX:
        allow_origins = list(app_settings.CORS_ALLOW_ORIGINS)
        allow_origin_regex = app_settings.CORS_ALLOW_ORIGIN_REGEX
        allow_credentials = True
    else:
        allow_origins = []
        allow_origin_regex = r".*"
        allow_credentials = True

    return {
        "allow_origins": allow_origins,
        "allow_origin_regex": allow_origin_regex,
        "allow_credentials": allow_credentials,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
    }


settings = Settings()
