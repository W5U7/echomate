"""Verify clean Alembic upgrade/check/downgrade parity against a disposable PostgreSQL database."""

from __future__ import annotations

import asyncio
import os
import re
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

import asyncpg
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy.engine import URL, make_url

from app.db.base import Base
from app.db.database import import_models


BACKEND_ROOT = Path(__file__).resolve().parents[2]
ALEMBIC_INI = BACKEND_ROOT / "alembic.ini"
POSTGRES_ADMIN_URL_ENV = "POSTGRES_ADMIN_URL"
DISPOSABLE_DATABASE_PREFIX = "echomate_bootstrap_"
SAFE_DATABASE_NAME = re.compile(r"^[a-z][a-z0-9_]{0,62}$")


def test_disposable_postgresql_upgrade_head_builds_current_orm_schema(
    pytestconfig: pytest.Config,
) -> None:
    if not pytestconfig.getoption("--require-postgres"):
        pytest.skip("use --require-postgres to run the disposable PostgreSQL bootstrap contract")

    admin_url_value = os.getenv(POSTGRES_ADMIN_URL_ENV)
    if not admin_url_value:
        pytest.fail(
            f"{POSTGRES_ADMIN_URL_ENV} is required when --require-postgres is enabled",
            pytrace=False,
        )

    admin_url = make_url(admin_url_value)
    if admin_url.get_backend_name() != "postgresql" or not admin_url.database:
        pytest.fail(
            f"{POSTGRES_ADMIN_URL_ENV} must be a PostgreSQL URL with an admin database",
            pytrace=False,
        )

    database_name = f"{DISPOSABLE_DATABASE_PREFIX}{uuid4().hex}"
    target_url = admin_url.set(database=database_name)

    import_models()
    expected_tables = set(Base.metadata.tables)
    expected_columns = {
        (table.name, column.name)
        for table in Base.metadata.tables.values()
        for column in table.columns
    }
    expected_heads = _migration_heads()

    asyncio.run(
        _verify_disposable_database(
            admin_url=admin_url,
            target_url=target_url,
            expected_tables=expected_tables,
            expected_columns=expected_columns,
            expected_heads=expected_heads,
        )
    )


async def _verify_disposable_database(
    *,
    admin_url: URL,
    target_url: URL,
    expected_tables: set[str],
    expected_columns: set[tuple[str, str]],
    expected_heads: list[str],
) -> None:
    database_name = target_url.database
    assert database_name is not None
    quoted_database_name = _quote_database_name(database_name)
    admin_connection = await _connect(admin_url)
    target_connection: asyncpg.Connection | None = None
    create_attempted = False

    try:
        create_attempted = True
        await admin_connection.execute(f"CREATE DATABASE {quoted_database_name}")

        target_connection = await _connect(target_url)
        assert await _public_tables(target_connection) == set()
        await target_connection.close()
        target_connection = None

        child_environment = _child_environment(target_url)
        _run_child(
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "upgrade", "head"],
            environment=child_environment,
        )

        target_connection = await _connect(target_url)
        assert await _business_tables(target_connection) == expected_tables
        assert await _public_columns(target_connection, include_alembic=False) == expected_columns
        assert await _alembic_versions(target_connection) == expected_heads
        await target_connection.close()
        target_connection = None

        _run_child(
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "check"],
            environment=child_environment,
        )
        _run_child(
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "downgrade", "base"],
            environment=child_environment,
        )

        target_connection = await _connect(target_url)
        assert await _business_tables(target_connection) == set()
        assert await _alembic_versions(target_connection) == []
        await target_connection.close()
        target_connection = None

        _run_child(
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "upgrade", "head"],
            environment=child_environment,
        )

        target_connection = await _connect(target_url)
        assert await _business_tables(target_connection) == expected_tables
        assert await _public_columns(target_connection, include_alembic=False) == expected_columns
        assert await _alembic_versions(target_connection) == expected_heads
    finally:
        try:
            if target_connection is not None and not target_connection.is_closed():
                await target_connection.close()
        finally:
            try:
                if create_attempted:
                    await admin_connection.execute(
                        f"DROP DATABASE IF EXISTS {quoted_database_name} WITH (FORCE)"
                    )
            finally:
                await admin_connection.close()


async def _connect(url: URL) -> asyncpg.Connection:
    return await asyncpg.connect(
        user=url.username,
        password=url.password,
        host=url.host,
        port=url.port or 5432,
        database=url.database,
    )


async def _public_tables(connection: asyncpg.Connection) -> set[str]:
    rows = await connection.fetch(
        """
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        """
    )
    return {str(row["table_name"]) for row in rows}


async def _business_tables(connection: asyncpg.Connection) -> set[str]:
    return (await _public_tables(connection)) - {"alembic_version"}


async def _public_columns(
    connection: asyncpg.Connection,
    *,
    include_alembic: bool = True,
) -> set[tuple[str, str]]:
    rows = await connection.fetch(
        """
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
        """
    )
    columns = {(str(row["table_name"]), str(row["column_name"])) for row in rows}
    if include_alembic:
        return columns
    return {item for item in columns if item[0] != "alembic_version"}


async def _alembic_versions(connection: asyncpg.Connection) -> list[str]:
    rows = await connection.fetch("SELECT version_num FROM alembic_version ORDER BY version_num")
    return [str(row["version_num"]) for row in rows]


def _migration_heads() -> list[str]:
    script = ScriptDirectory.from_config(Config(str(ALEMBIC_INI)))
    heads = sorted(script.get_heads())
    assert heads, "Alembic migration graph must have at least one head"
    return heads


def _child_environment(target_url: URL) -> dict[str, str]:
    environment = os.environ.copy()
    environment["DATABASE_URL"] = target_url.render_as_string(hide_password=False)
    environment["ENV"] = "test"
    environment["PYTHONUTF8"] = "1"
    environment.setdefault("SECRET_KEY", "ci-only-secret-key-00000000000000000000000000000000")
    environment.setdefault("REDIS_URL", "redis://127.0.0.1:6379/0")
    return environment


def _run_child(command: list[str], *, environment: dict[str, str]) -> None:
    result = subprocess.run(
        command,
        cwd=BACKEND_ROOT,
        env=environment,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, (
        f"command failed ({result.returncode}): {' '.join(command)}\n"
        f"stdout:\n{result.stdout}\nstderr:\n{result.stderr}"
    )


def _quote_database_name(database_name: str) -> str:
    assert database_name.startswith(DISPOSABLE_DATABASE_PREFIX)
    assert SAFE_DATABASE_NAME.fullmatch(database_name)
    return f'"{database_name}"'
