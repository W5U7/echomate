from __future__ import annotations

import asyncio
import json
import socket
from types import SimpleNamespace

import httpx
import pytest

from app.core.errors import ValidationError
from app.llm_settings.probe import probe_llm_endpoint
from app.llm_settings.security import SSRFBlockedError
from app.llm_settings.service import (
    LLMSettingsService,
    LlmSlotTestRequest,
    LlmSlotUpsertRequest,
)
from app.models.llm_settings import UserLLMSlotConfig


def _sample_key(tag: str = "a8f2") -> str:
    return "sk-" + "probe-demo-key-" + tag


class _InMemorySettingsRepo:
    def __init__(self) -> None:
        self.slots: dict[tuple[int, str], UserLLMSlotConfig] = {}

    async def list_slot_configs(self, db, *, user_id: int):  # type: ignore[no-untyped-def]
        return [v for (uid, _), v in sorted(self.slots.items()) if uid == user_id]

    async def get_slot_config(self, db, *, user_id: int, slot: str):  # type: ignore[no-untyped-def]
        return self.slots.get((user_id, slot))

    async def save_slot_config(self, db, *, record: UserLLMSlotConfig):  # type: ignore[no-untyped-def]
        self.slots[(int(record.user_id), str(record.slot))] = record
        return record

    async def delete_slot_config(self, db, *, user_id: int, slot: str) -> bool:  # type: ignore[no-untyped-def]
        return self.slots.pop((user_id, slot), None) is not None


class _FakeDb:
    def __init__(self) -> None:
        self.commits = 0
        self.rollbacks = 0

    async def commit(self) -> None:
        self.commits += 1

    async def rollback(self) -> None:
        self.rollbacks += 1


@pytest.mark.asyncio
async def test_probe_respects_compat_flags_and_succeeds() -> None:
    captured: list[dict[str, object]] = []
    secret = _sample_key("ok11")

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == f"Bearer {secret}"
        captured.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": '{"ok":true}'}}]},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res_deepseek = await probe_llm_endpoint(
            slot="text_primary",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-v4-flash",
            api_key=secret,
            compat_send_thinking=True,
            compat_json_object=True,
            http_client=client,
            allow_private_network=True,
        )
        res_openai = await probe_llm_endpoint(
            slot="text_primary",
            base_url="https://api.openai.com/v1",
            model="gpt-4o-mini",
            api_key=secret,
            compat_send_thinking=False,
            compat_json_object=False,
            http_client=client,
            allow_private_network=True,
        )

    assert res_deepseek.ok is True
    assert res_deepseek.latency_ms is not None and res_deepseek.latency_ms >= 1
    assert captured[0]["thinking"] == {"type": "disabled"}
    assert captured[0]["response_format"] == {"type": "json_object"}

    assert res_openai.ok is True
    assert "thinking" not in captured[1]
    assert "response_format" not in captured[1]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status_code", "expected_code"),
    [
        (401, "AUTH_FAILED"),
        (403, "AUTH_FAILED"),
        (402, "UPSTREAM_QUOTA_EXCEEDED"),
        (404, "MODEL_OR_ENDPOINT_NOT_FOUND"),
        (400, "UNSUPPORTED_PARAMS"),
        (422, "UNSUPPORTED_PARAMS"),
        (429, "RATE_LIMITED"),
        (302, "REDIRECT_BLOCKED"),
        (503, "NETWORK_ERROR"),
    ],
)
async def test_probe_maps_upstream_errors_and_never_leaks_secret(
    status_code: int,
    expected_code: str,
) -> None:
    secret = _sample_key("leak")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code,
            text=f"failed with Authorization: Bearer {secret}",
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res = await probe_llm_endpoint(
            slot="text_primary",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-v4-flash",
            api_key=secret,
            http_client=client,
            allow_private_network=True,
        )

    assert res.ok is False
    assert res.error_code == expected_code
    assert secret not in res.message


@pytest.mark.asyncio
async def test_probe_blocks_ssrf_in_production_mode() -> None:
    res = await probe_llm_endpoint(
        slot="text_primary",
        base_url="http://127.0.0.1:11434/v1",
        model="llama3",
        api_key=_sample_key("ssrf"),
        allow_private_network=False,
    )
    assert res.ok is False
    assert res.error_code == "SSRF_BLOCKED"


@pytest.mark.asyncio
async def test_service_create_atomic_replace_test_then_save_disable_and_delete() -> None:
    repo = _InMemorySettingsRepo()
    service = LLMSettingsService(repository=repo)  # type: ignore[arg-type]
    db = _FakeDb()

    # 1. Empty overview shows both slots with reveal-never defaults
    overview = await service.get_overview(db=db, user_id=10)  # type: ignore[arg-type]
    assert [s.slot for s in overview.slots] == ["text_primary", "vision_observation"]
    assert all(not s.has_custom_key for s in overview.slots)

    # 2. First save without api_key fails
    with pytest.raises(ValidationError):
        await service.upsert_slot(
            db=db,  # type: ignore[arg-type]
            user_id=10,
            slot="text_primary",
            payload=LlmSlotUpsertRequest(
                provider_preset="deepseek",
                base_url="https://api.deepseek.com/v1",
                model="deepseek-v4-flash",
                api_key=None,
            ),
        )

    # 3. Save writes unverified -> test verifies slot directly without verification_token
    secret1 = _sample_key("11aa")

    def ok_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": '{"ok":true}'}}]},
        )

    saved = await service.upsert_slot(
        db=db,  # type: ignore[arg-type]
        user_id=10,
        slot="text_primary",
        payload=LlmSlotUpsertRequest(
            provider_preset="deepseek",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-v4-flash",
            api_key=secret1,
            compat_send_thinking=True,
            compat_json_object=True,
        ),
    )
    serialized = json.dumps(saved.model_dump(mode="json"))
    assert secret1 not in serialized
    assert saved.masked_key == "sk-••••••11aa"
    assert saved.verification_status == "unverified"
    assert saved.enabled is True

    async with httpx.AsyncClient(transport=httpx.MockTransport(ok_handler)) as client:
        test_res = await service.test_slot(
            db=db,  # type: ignore[arg-type]
            user_id=10,
            slot="text_primary",
            payload=None,
            http_client=client,
        )
    assert test_res.ok is True
    assert test_res.slot_config is not None
    assert test_res.slot_config.verification_status == "verified"

    # 4. Disable without changing params preserves verification_status="verified"
    disabled = await service.upsert_slot(
        db=db,  # type: ignore[arg-type]
        user_id=10,
        slot="text_primary",
        payload=LlmSlotUpsertRequest(
            enabled=False,
            provider_preset="deepseek",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-v4-flash",
            api_key=None,
            compat_send_thinking=True,
            compat_json_object=True,
        ),
    )
    assert disabled.enabled is False
    assert disabled.verification_status == "verified"
    assert disabled.masked_key == "sk-••••••11aa"

    # 5. Atomic edit changing model with api_key=None preserves stored key, resets to unverified
    edited = await service.upsert_slot(
        db=db,  # type: ignore[arg-type]
        user_id=10,
        slot="text_primary",
        payload=LlmSlotUpsertRequest(
            enabled=True,
            provider_preset="deepseek",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-chat",
            api_key=None,
            compat_send_thinking=False,
            compat_json_object=True,
        ),
    )
    assert edited.model == "deepseek-chat"
    assert edited.masked_key == "sk-••••••11aa"
    assert edited.verification_status == "unverified"

    # 6. Retest saved slot without sending api_key updates DB verification_status to verified
    async with httpx.AsyncClient(transport=httpx.MockTransport(ok_handler)) as client:
        retest = await service.test_slot(
            db=db,  # type: ignore[arg-type]
            user_id=10,
            slot="text_primary",
            payload=None,
            http_client=client,
        )
    assert retest.ok is True
    assert retest.slot_config is not None
    assert retest.slot_config.verification_status == "verified"

    # 7. Delete slot clears config completely
    deleted = await service.delete_slot(db=db, user_id=10, slot="text_primary")  # type: ignore[arg-type]
    assert deleted.cleared is True
    assert deleted.slot_config.has_custom_key is False
    assert deleted.slot_config.masked_key is None


@pytest.mark.asyncio
async def test_probe_vision_slot_respects_compat_json_object_and_omits_thinking() -> None:
    captured: list[dict[str, object]] = []
    secret = _sample_key("vis1")

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": '{"ok":true}'}}]},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res_json_on = await probe_llm_endpoint(
            slot="vision_observation",
            base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
            model="qwen3-vl-flash",
            api_key=secret,
            compat_send_thinking=True,
            compat_json_object=True,
            http_client=client,
            allow_private_network=True,
        )
        res_json_off = await probe_llm_endpoint(
            slot="vision_observation",
            base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
            model="qwen3-vl-flash",
            api_key=secret,
            compat_send_thinking=True,
            compat_json_object=False,
            http_client=client,
            allow_private_network=True,
        )

    assert res_json_on.ok is True
    assert captured[0]["response_format"] == {"type": "json_object"}
    assert "thinking" not in captured[0]

    assert res_json_off.ok is True
    assert "response_format" not in captured[1]
    assert "thinking" not in captured[1]


@pytest.mark.asyncio
async def test_draft_test_failure_does_not_overwrite_existing_verified_slot() -> None:
    repo = _InMemorySettingsRepo()
    service = LLMSettingsService(repository=repo)  # type: ignore[arg-type]
    db = _FakeDb()
    secret = _sample_key("keep")

    def ok_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": '{"ok":true}'}}]},
        )

    def fail_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, text="upstream down")

    saved = await service.upsert_slot(
        db=db,  # type: ignore[arg-type]
        user_id=20,
        slot="text_primary",
        payload=LlmSlotUpsertRequest(
            provider_preset="deepseek",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-v4-flash",
            api_key=secret,
            compat_send_thinking=True,
            compat_json_object=True,
        ),
    )
    assert saved.verification_status == "unverified"
    async with httpx.AsyncClient(transport=httpx.MockTransport(ok_handler)) as ok_client:
        test_ok = await service.test_slot(
            db=db,  # type: ignore[arg-type]
            user_id=20,
            slot="text_primary",
            payload=None,
            http_client=ok_client,
        )
    assert test_ok.ok is True
    assert test_ok.slot_config is not None
    assert test_ok.slot_config.verification_status == "verified"

    # Explicit draft test (with form fields submitted, even matching saved params) must NOT mutate DB!
    async with httpx.AsyncClient(transport=httpx.MockTransport(fail_handler)) as fail_client:
        draft_fail = await service.test_slot(
            db=db,  # type: ignore[arg-type]
            user_id=20,
            slot="text_primary",
            payload=LlmSlotTestRequest(
                provider_preset="deepseek",
                base_url="https://api.deepseek.com/v1",
                model="deepseek-v4-flash",
                api_key=None,
                compat_send_thinking=True,
                compat_json_object=True,
            ),
            http_client=fail_client,
        )
    assert draft_fail.ok is False
    assert draft_fail.slot_config is None
    assert repo.slots[(20, "text_primary")].verification_status == "verified"


@pytest.mark.asyncio
async def test_probe_and_upsert_block_dns_resolved_ssrf_bypass(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loop = asyncio.get_running_loop()

    async def fake_getaddrinfo(host: str, port: int, **_kwargs: object) -> list[tuple[object, ...]]:
        if host == "imds.nip.io":
            return [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("169.254.169.254", int(port)))]
        if host == "local.nip.io":
            return [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("127.0.0.1", int(port)))]
        raise socket.gaierror(socket.EAI_NONAME, "not found")

    monkeypatch.setattr(loop, "getaddrinfo", fake_getaddrinfo)

    # Probe blocks DNS -> cloud metadata even when private endpoints are enabled
    meta_probe = await probe_llm_endpoint(
        slot="text_primary",
        base_url="http://imds.nip.io/v1",
        model="gpt-4o-mini",
        api_key=_sample_key("dns1"),
        allow_private_network=True,
    )
    assert meta_probe.ok is False
    assert meta_probe.error_code == "SSRF_BLOCKED"

    # Probe blocks DNS -> loopback when allow_private_network=False
    local_probe = await probe_llm_endpoint(
        slot="text_primary",
        base_url="http://local.nip.io:11434/v1",
        model="llama3",
        api_key=_sample_key("dns2"),
        allow_private_network=False,
    )
    assert local_probe.ok is False
    assert local_probe.error_code == "SSRF_BLOCKED"

    # Saving a slot with a domain resolving to cloud metadata is rejected immediately
    repo = _InMemorySettingsRepo()
    service = LLMSettingsService(repository=repo)  # type: ignore[arg-type]
    with pytest.raises(SSRFBlockedError):
        await service.upsert_slot(
            db=_FakeDb(),  # type: ignore[arg-type]
            user_id=30,
            slot="text_primary",
            payload=LlmSlotUpsertRequest(
                provider_preset="custom",
                base_url="http://imds.nip.io/v1",
                model="gpt-4o-mini",
                api_key=_sample_key("dns3"),
            ),
        )


@pytest.mark.asyncio
async def test_upsert_and_test_slot_track_provider_preset_changes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemorySettingsRepo()
    service = LLMSettingsService(repository=repo)  # type: ignore[arg-type]
    db = _FakeDb()

    async def passthrough_url(url: str, *, allow_private_network: bool = False) -> str:
        _ = allow_private_network
        return url.rstrip("/")

    monkeypatch.setattr(
        "app.llm_settings.service.validate_custom_base_url_ssrf_async",
        passthrough_url,
    )
    monkeypatch.setattr(
        "app.llm_settings.probe.validate_custom_base_url_ssrf_async",
        passthrough_url,
    )

    def ok_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": '{"ok":true}'}}]},
        )

    await service.upsert_slot(
        db=db,  # type: ignore[arg-type]
        user_id=40,
        slot="text_primary",
        payload=LlmSlotUpsertRequest(
            provider_preset="deepseek",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-chat",
            api_key=_sample_key("pre1"),
            compat_send_thinking=False,
            compat_json_object=True,
        ),
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(ok_handler)) as client:
        verified = await service.test_slot(
            db=db,  # type: ignore[arg-type]
            user_id=40,
            slot="text_primary",
            payload=None,
            http_client=client,
        )
    assert verified.ok is True
    assert verified.slot_config is not None
    assert verified.slot_config.verification_status == "verified"

    # Changing ONLY provider_preset must invalidate verified status while keeping the saved key
    changed = await service.upsert_slot(
        db=db,  # type: ignore[arg-type]
        user_id=40,
        slot="text_primary",
        payload=LlmSlotUpsertRequest(
            enabled=True,
            provider_preset="openai_compat",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-chat",
            api_key=None,
            compat_send_thinking=False,
            compat_json_object=True,
        ),
    )
    assert changed.provider_preset == "openai_compat"
    assert changed.masked_key == "sk-••••••pre1"
    assert changed.verification_status == "unverified"
    assert changed.last_verified_at is None

    # Draft test with a different provider_preset must not overwrite the saved slot status
    async with httpx.AsyncClient(transport=httpx.MockTransport(ok_handler)) as client:
        draft_res = await service.test_slot(
            db=db,  # type: ignore[arg-type]
            user_id=40,
            slot="text_primary",
            payload=LlmSlotTestRequest(
                provider_preset="deepseek",
                base_url="https://api.deepseek.com/v1",
                model="deepseek-chat",
                api_key=None,
                compat_send_thinking=False,
                compat_json_object=True,
            ),
            http_client=client,
        )
    assert draft_res.ok is True
    assert draft_res.slot_config is None
    assert repo.slots[(40, "text_primary")].verification_status == "unverified"
