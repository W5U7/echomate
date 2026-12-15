from __future__ import annotations

import asyncio
from collections.abc import Collection

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text

from app.core.config import BACKEND_ROOT
from app.db.database import engine


ALEMBIC_INI_PATH = BACKEND_ROOT / "alembic.ini"


class DatabaseRevisionError(RuntimeError):
    """数据库结构没有迁移到应用要求的 revision。"""


def build_alembic_config() -> Config:
    return Config(str(ALEMBIC_INI_PATH))


def expected_database_revisions() -> frozenset[str]:
    script = ScriptDirectory.from_config(build_alembic_config())
    return frozenset(script.get_heads())


def upgrade_database_to_head() -> None:
    """通过独立 Alembic 连接把数据库升级到最新 revision。"""
    command.upgrade(build_alembic_config(), "head")


async def current_database_revisions() -> frozenset[str]:
    """读取数据库记录的 Alembic revisions；未初始化时返回空集合。"""
    async with engine.connect() as connection:
        version_table = (
            await connection.execute(text("SELECT to_regclass('public.alembic_version')"))
        ).scalar_one_or_none()
        if version_table is None:
            return frozenset()
        revisions = (
            await connection.execute(text("SELECT version_num FROM alembic_version"))
        ).scalars()
        return frozenset(str(revision) for revision in revisions)


async def prepare_database(*, auto_upgrade: bool) -> None:
    """开发环境可自动迁移；其他环境只验证数据库已经处于 head。"""
    if auto_upgrade:
        await asyncio.to_thread(upgrade_database_to_head)

    expected = expected_database_revisions()
    actual = await current_database_revisions()
    if actual != expected:
        raise DatabaseRevisionError(_revision_error_message(expected=expected, actual=actual))


def _revision_error_message(
    *,
    expected: Collection[str],
    actual: Collection[str],
) -> str:
    expected_label = ", ".join(sorted(expected)) or "<none>"
    actual_label = ", ".join(sorted(actual)) or "<none>"
    return (
        "Database schema revision is not ready: "
        f"expected [{expected_label}], actual [{actual_label}]. "
        "Run `uv run alembic upgrade head` before starting the API."
    )


__all__ = [
    "DatabaseRevisionError",
    "build_alembic_config",
    "current_database_revisions",
    "expected_database_revisions",
    "prepare_database",
    "upgrade_database_to_head",
]
