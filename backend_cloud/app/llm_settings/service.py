from __future__ import annotations

from datetime import datetime, timezone
from typing import cast

import httpx
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ValidationError
from app.llm_settings.crypto import (
    compute_key_fingerprint,
    decrypt_api_key,
    encrypt_api_key,
    mask_api_key,
)
from app.llm_settings.presets import (
    LlmProviderPreset,
    LlmSlotKey,
    LlmVerificationStatus,
    VALID_PRESETS,
    VALID_SLOTS,
)
from app.llm_settings.probe import probe_llm_endpoint
from app.llm_settings.repository import LLMSettingsRepository
from app.llm_settings.security import (
    allow_private_llm_endpoints,
    sanitize_and_validate_api_key,
    validate_custom_base_url_ssrf_async,
)
from app.models.llm_settings import UserLLMSlotConfig


class LlmSlotConfigView(BaseModel):
    slot: LlmSlotKey
    enabled: bool
    has_custom_key: bool
    provider_preset: LlmProviderPreset | None
    base_url: str | None
    model: str | None
    masked_key: str | None
    compat_send_thinking: bool
    compat_json_object: bool
    verification_status: LlmVerificationStatus
    last_verified_at: datetime | None
    last_latency_ms: int | None
    last_error_code: str | None
    last_error_message: str | None
    updated_at: datetime | None


class LlmSettingsOverview(BaseModel):
    allow_private_endpoints: bool
    slots: list[LlmSlotConfigView]


class LlmSlotUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = True
    provider_preset: LlmProviderPreset = "custom"
    base_url: str = Field(min_length=1, max_length=512)
    model: str = Field(min_length=1, max_length=128)
    api_key: str | None = Field(default=None, max_length=512)
    compat_send_thinking: bool = True
    compat_json_object: bool = True

    @field_validator("base_url", "model", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("api_key", mode="before")
    @classmethod
    def normalize_optional_key(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value


class LlmSlotTestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider_preset: LlmProviderPreset | None = None
    base_url: str | None = Field(default=None, max_length=512)
    model: str | None = Field(default=None, max_length=128)
    api_key: str | None = Field(default=None, max_length=512)
    compat_send_thinking: bool | None = None
    compat_json_object: bool | None = None

    @field_validator("base_url", "model", "api_key", mode="before")
    @classmethod
    def normalize_optional_str(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value


class LlmSlotTestResponse(BaseModel):
    ok: bool
    latency_ms: int | None
    error_code: str | None
    message: str
    slot_config: LlmSlotConfigView | None = None


class LlmSlotDeleteResponse(BaseModel):
    slot: LlmSlotKey
    cleared: bool
    slot_config: LlmSlotConfigView


def validate_slot_key(slot: str) -> LlmSlotKey:
    if slot not in VALID_SLOTS:
        raise ValidationError(
            f"不支持的模型槽位：{slot}",
            code="INVALID_LLM_SLOT",
        )
    return cast(LlmSlotKey, slot)


def _build_slot_view(
    slot: LlmSlotKey,
    record: UserLLMSlotConfig | None,
) -> LlmSlotConfigView:
    if record is None:
        return LlmSlotConfigView(
            slot=slot,
            enabled=False,
            has_custom_key=False,
            provider_preset=None,
            base_url=None,
            model=None,
            masked_key=None,
            compat_send_thinking=(slot == "text_primary"),
            compat_json_object=True,
            verification_status="unverified",
            last_verified_at=None,
            last_latency_ms=None,
            last_error_code=None,
            last_error_message=None,
            updated_at=None,
        )

    preset = (
        cast(LlmProviderPreset, record.provider_preset)
        if record.provider_preset in VALID_PRESETS
        else "custom"
    )
    verification_status = (
        cast(LlmVerificationStatus, record.verification_status)
        if record.verification_status in {"unverified", "verified", "failed"}
        else "unverified"
    )

    return LlmSlotConfigView(
        slot=slot,
        enabled=bool(record.enabled),
        has_custom_key=True,
        provider_preset=preset,
        base_url=record.base_url,
        model=record.model,
        masked_key=record.masked_key,
        compat_send_thinking=bool(record.compat_send_thinking),
        compat_json_object=bool(record.compat_json_object),
        verification_status=verification_status,
        last_verified_at=record.last_verified_at,
        last_latency_ms=record.last_latency_ms,
        last_error_code=record.last_error_code,
        last_error_message=record.last_error_message,
        updated_at=record.updated_at,
    )


class LLMSettingsService:
    def __init__(self, *, repository: LLMSettingsRepository | None = None) -> None:
        self._repository = repository or LLMSettingsRepository()

    async def get_overview(
        self,
        *,
        db: AsyncSession,
        user_id: int,
    ) -> LlmSettingsOverview:
        records = await self._repository.list_slot_configs(db, user_id=user_id)
        by_slot = {row.slot: row for row in records}
        return LlmSettingsOverview(
            allow_private_endpoints=allow_private_llm_endpoints(),
            slots=[_build_slot_view(slot, by_slot.get(slot)) for slot in VALID_SLOTS],
        )

    async def upsert_slot(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        slot: str,
        payload: LlmSlotUpsertRequest,
    ) -> LlmSlotConfigView:
        slot_key = validate_slot_key(slot)
        normalized_base_url = await validate_custom_base_url_ssrf_async(payload.base_url)
        normalized_model = payload.model.strip()
        if not normalized_model:
            raise ValidationError("模型名称不能为空", code="INVALID_MODEL")

        compat_send_thinking = (
            bool(payload.compat_send_thinking) if slot_key == "text_primary" else False
        )
        compat_json_object = bool(payload.compat_json_object)

        existing = await self._repository.get_slot_config(db, user_id=user_id, slot=slot_key)
        now = datetime.now(timezone.utc)

        if payload.api_key is not None:
            cleaned_key = sanitize_and_validate_api_key(payload.api_key)
            encrypted_key = encrypt_api_key(cleaned_key, user_id=user_id, slot=slot_key)
            masked_key = mask_api_key(cleaned_key)
            key_fingerprint = compute_key_fingerprint(cleaned_key)
            key_changed = existing is None or existing.key_fingerprint != key_fingerprint
        else:
            if existing is None:
                raise ValidationError(
                    "首次配置自定义槽位时必须填写 API Key",
                    code="API_KEY_REQUIRED",
                )
            encrypted_key = existing.encrypted_api_key
            masked_key = existing.masked_key
            key_fingerprint = existing.key_fingerprint
            key_changed = False

        config_params_changed = (
            existing is None
            or key_changed
            or existing.provider_preset != payload.provider_preset
            or existing.base_url != normalized_base_url
            or existing.model != normalized_model
            or bool(existing.compat_send_thinking) != compat_send_thinking
            or bool(existing.compat_json_object) != compat_json_object
        )

        if not config_params_changed and existing is not None:
            next_verification_status: LlmVerificationStatus = (
                cast(LlmVerificationStatus, existing.verification_status)
                if existing.verification_status in {"unverified", "verified", "failed"}
                else "unverified"
            )
            next_verified_at: datetime | None = existing.last_verified_at
            next_latency_ms: int | None = existing.last_latency_ms
            next_error_code: str | None = existing.last_error_code
            next_error_message: str | None = existing.last_error_message
        else:
            next_verification_status = "unverified"
            next_verified_at = None
            next_latency_ms = None
            next_error_code = None
            next_error_message = None

        try:
            if existing is None:
                record = UserLLMSlotConfig(
                    user_id=user_id,
                    slot=slot_key,
                    enabled=bool(payload.enabled),
                    provider_preset=payload.provider_preset,
                    base_url=normalized_base_url,
                    model=normalized_model,
                    encrypted_api_key=encrypted_key,
                    masked_key=masked_key,
                    key_fingerprint=key_fingerprint,
                    compat_send_thinking=compat_send_thinking,
                    compat_json_object=compat_json_object,
                    verification_status=next_verification_status,
                    last_verified_at=next_verified_at,
                    last_latency_ms=next_latency_ms,
                    last_error_code=next_error_code,
                    last_error_message=next_error_message,
                    updated_at=now,
                )
            else:
                record = existing
                record.enabled = bool(payload.enabled)
                record.provider_preset = payload.provider_preset
                record.base_url = normalized_base_url
                record.model = normalized_model
                record.encrypted_api_key = encrypted_key
                record.masked_key = masked_key
                record.key_fingerprint = key_fingerprint
                record.compat_send_thinking = compat_send_thinking
                record.compat_json_object = compat_json_object
                record.verification_status = next_verification_status
                record.last_verified_at = next_verified_at
                record.last_latency_ms = next_latency_ms
                record.last_error_code = next_error_code
                record.last_error_message = next_error_message
                record.updated_at = now

            saved = await self._repository.save_slot_config(db, record=record)
            await db.commit()
            return _build_slot_view(slot_key, saved)
        except Exception:
            await db.rollback()
            raise

    async def test_slot(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        slot: str,
        payload: LlmSlotTestRequest | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> LlmSlotTestResponse:
        slot_key = validate_slot_key(slot)
        existing = await self._repository.get_slot_config(db, user_id=user_id, slot=slot_key)
        req = payload or LlmSlotTestRequest()

        is_empty_retest = (
            existing is not None
            and req.provider_preset is None
            and req.api_key is None
            and req.base_url is None
            and req.model is None
            and req.compat_send_thinking is None
            and req.compat_json_object is None
        )

        if req.api_key is not None:
            plaintext_key = sanitize_and_validate_api_key(req.api_key)
            key_fingerprint = compute_key_fingerprint(plaintext_key)
        else:
            if existing is None:
                raise ValidationError(
                    "尚未保存该槽位密钥，请先输入 API Key 再进行测试",
                    code="API_KEY_REQUIRED",
                )
            try:
                plaintext_key = decrypt_api_key(
                    existing.encrypted_api_key,
                    user_id=user_id,
                    slot=slot_key,
                )
            except Exception as exc:
                raise ValidationError(
                    "已保存的密钥无法解密，请重新输入并替换密钥",
                    code="STORED_KEY_DECRYPT_FAILED",
                ) from exc
            key_fingerprint = existing.key_fingerprint

        raw_base_url = req.base_url or (existing.base_url if existing is not None else "")
        raw_model = req.model or (existing.model if existing is not None else "")
        if not raw_base_url.strip():
            raise ValidationError("请填写接口地址（Base URL）", code="INVALID_BASE_URL")
        if not raw_model.strip():
            raise ValidationError("请填写模型名称（Model ID）", code="INVALID_MODEL")

        compat_send_thinking = (
            bool(req.compat_send_thinking)
            if req.compat_send_thinking is not None
            else (
                bool(existing.compat_send_thinking)
                if existing is not None
                else (slot_key == "text_primary")
            )
        )
        if slot_key != "text_primary":
            compat_send_thinking = False
        compat_json_object = (
            bool(req.compat_json_object)
            if req.compat_json_object is not None
            else (bool(existing.compat_json_object) if existing is not None else True)
        )

        result = await probe_llm_endpoint(
            slot=slot_key,
            base_url=raw_base_url,
            model=raw_model,
            api_key=plaintext_key,
            compat_send_thinking=compat_send_thinking,
            compat_json_object=compat_json_object,
            http_client=http_client,
        )

        matches_saved = is_empty_retest
        if not matches_saved and existing is not None:
            normalized_input_url = raw_base_url.strip().rstrip("/")
            effective_preset = req.provider_preset or existing.provider_preset
            matches_saved = (
                existing.provider_preset == effective_preset
                and existing.base_url == normalized_input_url
                and existing.model == raw_model.strip()
                and existing.key_fingerprint == key_fingerprint
                and bool(existing.compat_send_thinking) == compat_send_thinking
                and bool(existing.compat_json_object) == compat_json_object
            )

        should_update_db = is_empty_retest or (matches_saved and result.ok)
        updated_view: LlmSlotConfigView | None = None
        if should_update_db and existing is not None:
            now = datetime.now(timezone.utc)
            try:
                existing.verification_status = "verified" if result.ok else "failed"
                existing.last_verified_at = now
                existing.last_latency_ms = result.latency_ms
                existing.last_error_code = None if result.ok else result.error_code
                existing.last_error_message = None if result.ok else result.message[:512]
                existing.updated_at = now
                await self._repository.save_slot_config(db, record=existing)
                await db.commit()
                updated_view = _build_slot_view(slot_key, existing)
            except Exception:
                await db.rollback()
                raise

        return LlmSlotTestResponse(
            ok=result.ok,
            latency_ms=result.latency_ms,
            error_code=result.error_code,
            message=result.message,
            slot_config=updated_view,
        )

    async def delete_slot(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        slot: str,
    ) -> LlmSlotDeleteResponse:
        slot_key = validate_slot_key(slot)
        try:
            cleared = await self._repository.delete_slot_config(
                db,
                user_id=user_id,
                slot=slot_key,
            )
            await db.commit()
        except Exception:
            await db.rollback()
            raise
        return LlmSlotDeleteResponse(
            slot=slot_key,
            cleared=cleared,
            slot_config=_build_slot_view(slot_key, None),
        )


llm_settings_service = LLMSettingsService()
