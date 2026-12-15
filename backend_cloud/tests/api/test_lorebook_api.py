from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.api.v1 import lorebook
from app.api.v1.router import api_router
from app.schemas.lorebook_model import LorebookEntryResponse, LorebookPreviewResponse


def make_response_entry() -> LorebookEntryResponse:
    now = datetime(2026, 6, 2, 12, 0, tzinfo=timezone.utc)
    return LorebookEntryResponse(
        id=7,
        character_id=3,
        title="住址细节",
        content="追问台北哪一区时才回答中山區。",
        trigger_type="keyword",
        keys=["哪區"],
        regex_pattern=None,
        priority=90,
        token_budget=120,
        enabled=True,
        created_at=now,
        updated_at=now,
    )


def test_lorebook_router_registered() -> None:
    paths = {route.path for route in api_router.routes}

    assert "/characters/{character_id}/lorebook" in paths
    assert "/characters/{character_id}/lorebook/preview" in paths
    assert "/lorebook/{entry_id}" in paths


@pytest.mark.asyncio
async def test_read_character_lorebook_entries_uses_current_user(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, object]] = []

    async def fake_list_lorebook_entries(**kwargs):  # type: ignore[no-untyped-def]
        calls.append(kwargs)
        return [make_response_entry()]

    monkeypatch.setattr(lorebook, "list_lorebook_entries", fake_list_lorebook_entries)
    current_user = SimpleNamespace(id=2)
    db = object()

    response = await lorebook.read_character_lorebook_entries(
        character_id=3,
        limit=20,
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
    )

    assert calls == [{"db": db, "current_user": current_user, "character_id": 3, "limit": 20}]
    assert response["data"][0]["title"] == "住址细节"  # type: ignore[index]


@pytest.mark.asyncio
async def test_create_character_lorebook_entry_wraps_response(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, object]] = []

    async def fake_create_lorebook_entry(**kwargs):  # type: ignore[no-untyped-def]
        calls.append(kwargs)
        return make_response_entry()

    monkeypatch.setattr(lorebook, "create_lorebook_entry", fake_create_lorebook_entry)
    payload = lorebook.LorebookEntryCreateRequest(
        title="住址细节",
        content="追问台北哪一区时才回答中山區。",
        keys=["哪區"],
    )

    response = await lorebook.create_character_lorebook_entry(
        character_id=3,
        payload=payload,
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls[0]["character_id"] == 3
    assert calls[0]["payload"] is payload
    assert response["data"]["keys"] == ["哪區"]  # type: ignore[index]


@pytest.mark.asyncio
async def test_preview_character_lorebook_entries_wraps_response(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, object]] = []

    async def fake_preview_lorebook_entries(**kwargs):  # type: ignore[no-untyped-def]
        calls.append(kwargs)
        return LorebookPreviewResponse(text=kwargs["text"], matched_entries=[])

    monkeypatch.setattr(lorebook, "preview_lorebook_entries", fake_preview_lorebook_entries)
    payload = lorebook.LorebookPreviewRequest(text="今天想喝奶茶")
    db = object()
    current_user = SimpleNamespace(id=2)

    response = await lorebook.preview_character_lorebook_entries(
        character_id=3,
        payload=payload,
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
    )

    assert calls == [{"db": db, "current_user": current_user, "character_id": 3, "text": "今天想喝奶茶"}]
    assert response["data"]["matched_entries"] == []  # type: ignore[index]
