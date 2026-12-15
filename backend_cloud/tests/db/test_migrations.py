from __future__ import annotations

import subprocess
import sys

import pytest

from app.db import migrations


def test_alembic_upgrade_preserves_existing_uvicorn_loggers() -> None:
    script = """
import io
import logging

from alembic import command

from app.db.migrations import build_alembic_config


logger_names = ("uvicorn.error", "uvicorn.access")
for logger_name in logger_names:
    logging.getLogger(logger_name).disabled = False

config = build_alembic_config()
config.output_buffer = io.StringIO()
command.upgrade(config, "head", sql=True)

disabled_loggers = [
    logger_name
    for logger_name in logger_names
    if logging.getLogger(logger_name).disabled
]
if disabled_loggers:
    raise SystemExit(f"Alembic disabled existing loggers: {disabled_loggers}")

print("uvicorn-loggers-preserved")
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=migrations.BACKEND_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr or result.stdout
    assert "uvicorn-loggers-preserved" in result.stdout


@pytest.mark.asyncio
async def test_prepare_database_upgrades_development_before_revision_check(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []

    def fake_upgrade() -> None:
        events.append("upgrade")

    def fake_expected() -> frozenset[str]:
        events.append("expected")
        return frozenset({"008"})

    async def fake_current() -> frozenset[str]:
        events.append("current")
        return frozenset({"008"})

    monkeypatch.setattr(migrations, "upgrade_database_to_head", fake_upgrade)
    monkeypatch.setattr(migrations, "expected_database_revisions", fake_expected)
    monkeypatch.setattr(migrations, "current_database_revisions", fake_current)

    await migrations.prepare_database(auto_upgrade=True)

    assert events == ["upgrade", "expected", "current"]


@pytest.mark.asyncio
async def test_prepare_database_only_checks_revision_when_auto_upgrade_is_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    upgrade_calls = 0

    def fake_upgrade() -> None:
        nonlocal upgrade_calls
        upgrade_calls += 1

    monkeypatch.setattr(migrations, "upgrade_database_to_head", fake_upgrade)
    monkeypatch.setattr(
        migrations,
        "expected_database_revisions",
        lambda: frozenset({"008"}),
    )

    async def fake_current() -> frozenset[str]:
        return frozenset({"008"})

    monkeypatch.setattr(migrations, "current_database_revisions", fake_current)

    await migrations.prepare_database(auto_upgrade=False)

    assert upgrade_calls == 0


@pytest.mark.asyncio
async def test_prepare_database_rejects_unversioned_or_outdated_schema(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        migrations,
        "expected_database_revisions",
        lambda: frozenset({"008"}),
    )

    async def fake_current() -> frozenset[str]:
        return frozenset()

    monkeypatch.setattr(migrations, "current_database_revisions", fake_current)

    with pytest.raises(migrations.DatabaseRevisionError) as exc_info:
        await migrations.prepare_database(auto_upgrade=False)

    assert "expected [008], actual [<none>]" in str(exc_info.value)
    assert "uv run alembic upgrade head" in str(exc_info.value)
