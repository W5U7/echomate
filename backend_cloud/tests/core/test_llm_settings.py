from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.core.config import BACKEND_ROOT, EXAMPLE_SECRET_KEY, Settings, resolve_cors_policy


def _settings(**overrides: object) -> Settings:
    params: dict[str, object] = {
        "_env_file": None,
        "ENV": "test",
        "SECRET_KEY": "s" * 32,
        "DATABASE_URL": "postgresql+asyncpg://localhost/test",
    }
    params.update(overrides)
    return Settings(**params)  # type: ignore[arg-type]


def test_settings_only_expose_environment_specific_values() -> None:
    settings = _settings()

    assert set(Settings.model_fields) == {
        "ENV",
        "SECRET_KEY",
        "DATABASE_URL",
        "REDIS_URL",
        "CORS_ALLOW_ORIGINS",
        "CORS_ALLOW_ORIGIN_REGEX",
        "COOKIE_SECURE",
        "DEEPSEEK_API_KEY",
        "DEEPSEEK_BASE_URL",
        "DEEPSEEK_CHAT_MODEL",
        "QWEN_VL_API_KEY",
        "QWEN_VL_BASE_URL",
        "QWEN_VL_MODEL",
    }
    assert settings.REDIS_URL == "redis://127.0.0.1:6379/0"
    assert settings.CORS_ALLOW_ORIGINS == []
    assert settings.CORS_ALLOW_ORIGIN_REGEX is None
    assert settings.COOKIE_SECURE is None
    assert settings.cookie_secure_effective is False
    assert settings.DEEPSEEK_API_KEY == ""
    assert settings.DEEPSEEK_BASE_URL == "https://api.deepseek.com/v1"
    assert settings.DEEPSEEK_CHAT_MODEL == "deepseek-v4-flash"
    assert settings.QWEN_VL_API_KEY == ""
    assert settings.QWEN_VL_BASE_URL == "https://dashscope.aliyuncs.com/compatible-mode/v1"
    assert settings.QWEN_VL_MODEL == "qwen3-vl-flash"


def test_settings_reject_unknown_environment_options() -> None:
    with pytest.raises(ValidationError):
        _settings(UNKNOWN_SETTING="unexpected")


def test_cors_allow_origins_parses_env_comma_separated_and_json_values(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("SECRET_KEY", "p" * 32)
    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://localhost/prod")
    monkeypatch.setenv(
        "CORS_ALLOW_ORIGINS",
        " https://app.example.com , http://localhost:5173 , ",
    )

    comma_settings = Settings(_env_file=None)
    assert comma_settings.CORS_ALLOW_ORIGINS == [
        "https://app.example.com",
        "http://localhost:5173",
    ]

    monkeypatch.setenv(
        "CORS_ALLOW_ORIGINS",
        '["https://one.example.com", "https://two.example.com"]',
    )
    json_settings = Settings(_env_file=None)
    assert json_settings.CORS_ALLOW_ORIGINS == [
        "https://one.example.com",
        "https://two.example.com",
    ]

    monkeypatch.setenv("CORS_ALLOW_ORIGINS", "   ")
    empty_settings = Settings(_env_file=None)
    assert empty_settings.CORS_ALLOW_ORIGINS == []


def test_cors_allow_origin_regex_normalizes_blank_and_validates_syntax() -> None:
    assert _settings(CORS_ALLOW_ORIGIN_REGEX="   ").CORS_ALLOW_ORIGIN_REGEX is None
    assert (
        _settings(CORS_ALLOW_ORIGIN_REGEX=r" ^https://.*\.example\.com$ ").CORS_ALLOW_ORIGIN_REGEX
        == r"^https://.*\.example\.com$"
    )
    with pytest.raises(ValidationError):
        _settings(CORS_ALLOW_ORIGIN_REGEX="[unclosed")


def test_production_settings_reject_example_secret_and_wildcard_cors() -> None:
    with pytest.raises(ValidationError):
        _settings(ENV="production", SECRET_KEY=EXAMPLE_SECRET_KEY)

    with pytest.raises(ValidationError):
        _settings(ENV="production", CORS_ALLOW_ORIGINS=["*"])

    with pytest.raises(ValidationError):
        _settings(ENV="production", CORS_ALLOW_ORIGINS="https://app.example.com,*")

    for wildcard_regex in (".*", ".+", "^.*$", "^.+$", "*"):
        with pytest.raises(ValidationError):
            _settings(ENV="production", CORS_ALLOW_ORIGIN_REGEX=wildcard_regex)


def test_resolve_cors_policy_tightens_production_and_preserves_dev_test_defaults() -> None:
    unconfigured_prod = _settings(ENV="production")
    assert unconfigured_prod.cors_middleware_kwargs() == {
        "allow_origins": [],
        "allow_origin_regex": None,
        "allow_credentials": False,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
    }

    configured_prod = _settings(
        ENV="production",
        CORS_ALLOW_ORIGINS=["https://app.example.com"],
    )
    assert resolve_cors_policy(configured_prod) == {
        "allow_origins": ["https://app.example.com"],
        "allow_origin_regex": None,
        "allow_credentials": True,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
    }

    default_test = _settings(ENV="test")
    assert default_test.cors_middleware_kwargs() == {
        "allow_origins": [],
        "allow_origin_regex": r".*",
        "allow_credentials": True,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
    }

    default_dev = _settings(ENV="development")
    assert default_dev.cors_middleware_kwargs() == {
        "allow_origins": [],
        "allow_origin_regex": r".*",
        "allow_credentials": True,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
    }

    explicit_dev = _settings(
        ENV="development",
        CORS_ALLOW_ORIGINS=["http://localhost:5173"],
    )
    assert explicit_dev.cors_middleware_kwargs() == {
        "allow_origins": ["http://localhost:5173"],
        "allow_origin_regex": None,
        "allow_credentials": True,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
    }


def test_llm_override_settings_validate_urls_and_reject_empty_values() -> None:
    overridden = _settings(
        DEEPSEEK_BASE_URL=" https://deepseek.proxy.example/v1/ ",
        DEEPSEEK_CHAT_MODEL=" deepseek-custom ",
        QWEN_VL_BASE_URL=" http://127.0.0.1:8080/v1/ ",
        QWEN_VL_MODEL=" qwen-custom ",
    )
    assert overridden.DEEPSEEK_BASE_URL == "https://deepseek.proxy.example/v1"
    assert overridden.DEEPSEEK_CHAT_MODEL == "deepseek-custom"
    assert overridden.QWEN_VL_BASE_URL == "http://127.0.0.1:8080/v1"
    assert overridden.QWEN_VL_MODEL == "qwen-custom"

    for invalid_url in ("", "   ", "ftp://example.com/v1", "/relative/path", "https:///no-host"):
        with pytest.raises(ValidationError):
            _settings(DEEPSEEK_BASE_URL=invalid_url)
        with pytest.raises(ValidationError):
            _settings(QWEN_VL_BASE_URL=invalid_url)

    for empty_model in ("", "   "):
        with pytest.raises(ValidationError):
            _settings(DEEPSEEK_CHAT_MODEL=empty_model)
        with pytest.raises(ValidationError):
            _settings(QWEN_VL_MODEL=empty_model)


def test_cookie_secure_effective_defaults_and_override() -> None:
    assert _settings(ENV="development").cookie_secure_effective is False
    assert _settings(ENV="test").cookie_secure_effective is False
    assert _settings(ENV="production", SECRET_KEY="p" * 32).cookie_secure_effective is True
    assert (
        _settings(ENV="production", SECRET_KEY="p" * 32, COOKIE_SECURE="   ").cookie_secure_effective
        is True
    )
    assert (
        _settings(ENV="production", SECRET_KEY="p" * 32, COOKIE_SECURE=False).cookie_secure_effective
        is False
    )
    assert _settings(ENV="development", COOKIE_SECURE=True).cookie_secure_effective is True


def test_env_example_files_secret_key_placeholders_are_rejected_in_production() -> None:
    env_example_paths = [
        BACKEND_ROOT / ".env.example",
        BACKEND_ROOT.parent / ".env.example",
    ]
    for env_path in env_example_paths:
        assert env_path.is_file(), f"Missing {env_path}"
        secret_value: str | None = None
        for line in env_path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped.startswith("SECRET_KEY="):
                secret_value = stripped.split("=", 1)[1].strip().strip('"').strip("'")
                break
        assert secret_value is not None, f"SECRET_KEY missing from {env_path}"
        with pytest.raises(ValidationError):
            _settings(ENV="production", SECRET_KEY=secret_value)
