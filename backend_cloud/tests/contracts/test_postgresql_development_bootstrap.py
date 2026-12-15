"""Verify the temporary development bootstrap against a disposable PostgreSQL database."""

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
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.errors import ConflictError
from app.crud.character import get_owned_character
from app.db.base import Base
from app.db.database import import_models
from app.screen_observation.public import (
    ScreenObservationAnalysisClaim,
    begin_screen_observation_analysis,
    cancel_screen_observation_analysis,
    complete_screen_observation_analysis,
    prepare_screen_observation_image_deletion,
    renew_screen_observation_analysis_claim,
)
from app.services import screen_observation_service
from app.services.screen_observation_analyzer import ScreenObservationAnalysis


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
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "upgrade", "009"],
            environment=child_environment,
        )

        target_connection = await _connect(target_url)
        assert await _alembic_versions(target_connection) == ["009"]
        legacy_observation_ids = await _seed_pre_010_screen_observation_rows(target_connection)
        await target_connection.close()
        target_connection = None

        _run_child(
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "upgrade", "011"],
            environment=child_environment,
        )

        target_connection = await _connect(target_url)
        assert await _alembic_versions(target_connection) == ["011"]
        legacy_exact_fingerprint = await _simulate_historical_011_shape(
            target_connection,
            observation_id=legacy_observation_ids[1],
        )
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
        await _assert_reconciled_012_shape(target_connection)
        await _assert_screen_observation_comments_match_orm(target_connection)
        await _assert_pre_010_screen_observations_migrated(
            target_connection,
            observation_ids=legacy_observation_ids,
            legacy_exact_fingerprint=legacy_exact_fingerprint,
        )
        await target_connection.close()
        target_connection = None

        await _verify_screen_observation_claim_concurrency(target_url)
        await _verify_screen_observation_image_deletion_fencing(target_url)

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
        await _assert_reconciled_012_shape(target_connection)
        await _assert_screen_observation_comments_match_orm(target_connection)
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


async def _seed_pre_010_screen_observation_rows(
    connection: asyncpg.Connection,
) -> tuple[str, str]:
    """在 009 schema 中写入存量执行中/成功行，覆盖真实增量升级。"""
    user_id = int(
        await connection.fetchval(
            "INSERT INTO users (account, password_hash) VALUES ($1, $2) RETURNING id",
            f"migration-test-{uuid4().hex}",
            "test-password-hash",
        )
    )
    character_id = int(
        await connection.fetchval(
            "INSERT INTO characters (user_id, name) VALUES ($1, $2) RETURNING id",
            user_id,
            "Migration Test Character",
        )
    )
    conversation_id = int(
        await connection.fetchval(
            "INSERT INTO conversations (user_id, character_id, channel) "
            "VALUES ($1, $2, 'live2d') RETURNING id",
            user_id,
            character_id,
        )
    )
    analyzing_id = f"legacy-analyzing-{uuid4().hex}"
    success_id = f"legacy-success-{uuid4().hex}"
    for observation_id, status, should_comment in (
        (analyzing_id, "analyzing", None),
        (success_id, "success", True),
    ):
        await connection.execute(
            "INSERT INTO screen_observation_debug_records "
            "(observation_id, user_id, character_id, conversation_id, file_url, content_type, "
            "size, captured_at, model_name, base_url, request_json, response_json, raw_text, "
            "status, should_comment) "
            "VALUES ($1, $2, $3, $4, $5, 'image/png', 128, CURRENT_TIMESTAMP, "
            "'vision-model', 'https://example.test/v1', '{}'::jsonb, '{}'::jsonb, '', $6, $7)",
            observation_id,
            user_id,
            character_id,
            conversation_id,
            f"/debug/{observation_id}",
            status,
            should_comment,
        )
    return analyzing_id, success_id


async def _assert_pre_010_screen_observations_migrated(
    connection: asyncpg.Connection,
    *,
    observation_ids: tuple[str, str],
    legacy_exact_fingerprint: str,
) -> None:
    analyzing_id, success_id = observation_ids
    rows = await connection.fetch(
        "SELECT observation_id, status, should_comment, error_code, analysis_token, "
        "analysis_expires_at, exact_fingerprint, perceptual_fingerprint, comparison_anchor_observation_id, "
        "provider_reference_observation_id, "
        "similar_streak, semantic_reuse_count, change_level FROM screen_observation_debug_records "
        "WHERE observation_id = ANY($1::varchar[]) ORDER BY observation_id",
        list(observation_ids),
    )
    by_id = {str(row["observation_id"]): row for row in rows}
    migrated = by_id[analyzing_id]
    assert migrated["status"] == "failed"
    assert migrated["should_comment"] is False
    assert migrated["error_code"] == "SCREEN_OBSERVATION_ANALYSIS_LEASE_MIGRATED"
    assert migrated["analysis_token"] is None
    assert migrated["analysis_expires_at"] is None
    assert migrated["exact_fingerprint"] is None
    assert migrated["perceptual_fingerprint"] is None
    assert migrated["comparison_anchor_observation_id"] is None
    assert migrated["provider_reference_observation_id"] is None
    assert migrated["similar_streak"] == 0
    assert migrated["semantic_reuse_count"] == 0
    assert migrated["change_level"] is None

    success = by_id[success_id]
    assert success["status"] == "success"
    assert success["should_comment"] is True
    assert success["error_code"] is None
    assert success["exact_fingerprint"] == legacy_exact_fingerprint
    assert success["perceptual_fingerprint"] is None
    assert success["comparison_anchor_observation_id"] is None
    assert success["provider_reference_observation_id"] is None
    assert success["similar_streak"] == 0
    assert success["semantic_reuse_count"] == 0


async def _simulate_historical_011_shape(
    connection: asyncpg.Connection,
    *,
    observation_id: str,
) -> str:
    """Turn the complete 011 schema into the earlier deployed 011 shape."""
    legacy_exact_fingerprint = "f" * 96
    await connection.execute(
        "ALTER TABLE screen_observation_debug_records "
        "DROP COLUMN comparison_anchor_observation_id"
    )
    await connection.execute(
        "ALTER TABLE screen_observation_debug_records "
        "DROP COLUMN provider_reference_observation_id"
    )
    await connection.execute(
        "ALTER TABLE screen_observation_debug_records "
        "ALTER COLUMN exact_fingerprint TYPE VARCHAR(96)"
    )
    await connection.execute(
        "UPDATE screen_observation_debug_records SET exact_fingerprint = $1 "
        "WHERE observation_id = $2",
        legacy_exact_fingerprint,
        observation_id,
    )
    await connection.execute(
        "COMMENT ON COLUMN screen_observation_debug_records.change_summary IS "
        "'相对参考语义锚点可观察变化摘要'"
    )

    columns = await _screen_observation_column_lengths(connection)
    assert columns == {
        "exact_fingerprint": 96,
    }
    return legacy_exact_fingerprint


async def _assert_reconciled_012_shape(connection: asyncpg.Connection) -> None:
    assert await _screen_observation_column_lengths(connection) == {
        "comparison_anchor_observation_id": 64,
        "exact_fingerprint": 128,
        "provider_reference_observation_id": 64,
    }


async def _assert_screen_observation_comments_match_orm(
    connection: asyncpg.Connection,
) -> None:
    table = Base.metadata.tables["screen_observation_debug_records"]
    expected = {column.name: column.comment for column in table.columns}
    rows = await connection.fetch(
        """
        SELECT attribute.attname AS column_name,
               col_description(attribute.attrelid, attribute.attnum) AS comment
        FROM pg_catalog.pg_attribute AS attribute
        JOIN pg_catalog.pg_class AS relation
          ON relation.oid = attribute.attrelid
        JOIN pg_catalog.pg_namespace AS namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = 'screen_observation_debug_records'
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped
        ORDER BY attribute.attname
        """
    )
    actual = {
        str(row["column_name"]): row["comment"]
        for row in rows
    }
    assert actual == expected


async def _verify_screen_observation_claim_concurrency(target_url: URL) -> None:
    """用两个真实 AsyncSession 验证 observation claim、序列阻塞和 fencing CAS。"""
    connection = await _connect(target_url)
    capture_session_id = "11111111-1111-4111-8111-111111111111"
    try:
        user_id = int(
            await connection.fetchval(
                "INSERT INTO users (account, password_hash) VALUES ($1, $2) RETURNING id",
                f"claim-test-{uuid4().hex}",
                "test-password-hash",
            )
        )
        character_id = int(
            await connection.fetchval(
                "INSERT INTO characters (user_id, name) VALUES ($1, $2) RETURNING id",
                user_id,
                "Claim Test Character",
            )
        )
        conversation_id = int(
            await connection.fetchval(
                "INSERT INTO conversations (user_id, character_id, channel) "
                "VALUES ($1, $2, 'live2d') RETURNING id",
                user_id,
                character_id,
            )
        )
        observation_ids = (
            f"claim-a-{uuid4().hex}",
            f"claim-b-{uuid4().hex}",
            f"claim-c-{uuid4().hex}",
        )
        for observation_id in observation_ids:
            await connection.execute(
                "INSERT INTO screen_observation_debug_records "
                "(observation_id, capture_session_id, user_id, character_id, conversation_id, "
                "file_url, content_type, size, captured_at, model_name, base_url, request_json, "
                "response_json, raw_text, status) "
                "VALUES ($1, $2, $3, $4, $5, $6, 'image/png', 128, CURRENT_TIMESTAMP, "
                "'vision-model', 'https://example.test/v1', '{}'::jsonb, '{}'::jsonb, '', 'uploaded')",
                observation_id,
                capture_session_id,
                user_id,
                character_id,
                conversation_id,
                f"/debug/{observation_id}",
            )
    finally:
        await connection.close()

    sqlalchemy_url = target_url.set(drivername="postgresql+asyncpg")
    engine = create_async_engine(sqlalchemy_url.render_as_string(hide_password=False))
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def claim(observation_id: str) -> ScreenObservationAnalysisClaim | str:
        async with session_factory() as db:
            try:
                await get_owned_character(
                    db=db,
                    user_id=user_id,
                    character_id=character_id,
                    for_update=True,
                )
                result = await begin_screen_observation_analysis(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    observation_id=observation_id,
                    trace_id=f"trace-{uuid4().hex}",
                    model_name="vision-model",
                    base_url="https://example.test/v1",
                )
                await db.commit()
                return result
            except ConflictError as exc:
                await db.rollback()
                return exc.code

    async def complete(observation_id: str, token: str) -> bool:
        async with session_factory() as db:
            row = await complete_screen_observation_analysis(
                db,
                record_id=await _screen_observation_record_id(db, observation_id),
                user_id=user_id,
                character_id=character_id,
                analysis_token=token,
                model_name="vision-model",
                base_url="https://example.test/v1",
                request_json={"request": True},
                response_json={"response": True},
                raw_text='{"summary":"coding"}',
                parsed_json={"summary": "coding"},
                summary="coding",
                activity="work",
                confidence=90,
                suggested_topic="task",
                should_comment=True,
                exact_fingerprint=f"rgbhmac256-v1:k1:{'1' * 64}",
                perceptual_fingerprint=f"dhash256-v1:{'2' * 64}",
                reference_observation_id=None,
                comparison_anchor_observation_id=None,
                provider_reference_observation_id=None,
                semantic_anchor_observation_id=observation_id,
                hash_similarity=None,
                changed_pixel_ratio=None,
                anchor_hash_similarity=None,
                anchor_changed_pixel_ratio=None,
                change_level="initial",
                similar_streak=0,
                semantic_reuse_count=0,
                analysis_mode="initial",
                change_summary=None,
                latency_ms=10,
            )
            if row is None:
                await db.rollback()
                return False
            await db.commit()
            return True

    async def cancel(observation_id: str) -> str:
        async with session_factory() as db:
            await get_owned_character(
                db=db,
                user_id=user_id,
                character_id=character_id,
                for_update=True,
            )
            row = await cancel_screen_observation_analysis(
                db,
                user_id=user_id,
                character_id=character_id,
                observation_id=observation_id,
            )
            await db.commit()
            return row.status

    try:
        concurrent_results = await asyncio.wait_for(
            asyncio.gather(
                claim(observation_ids[0]),
                claim(observation_ids[0]),
            ),
            timeout=5,
        )
        claims = [item for item in concurrent_results if isinstance(item, ScreenObservationAnalysisClaim)]
        conflicts = [item for item in concurrent_results if isinstance(item, str)]
        assert len(claims) == 1
        assert conflicts == ["SCREEN_OBSERVATION_ANALYSIS_IN_PROGRESS"]
        first_claim = claims[0]
        assert first_claim.analysis_token is not None

        assert await claim(observation_ids[1]) == "SCREEN_OBSERVATION_SEQUENCE_BUSY"
        assert await cancel(observation_ids[1]) == "superseded"
        assert await complete(observation_ids[0], first_claim.analysis_token)

        second_claim = await claim(observation_ids[2])
        assert isinstance(second_claim, ScreenObservationAnalysisClaim)
        assert second_claim.analysis_token is not None
        assert not await complete(observation_ids[2], "wrong-token")
        assert await complete(observation_ids[2], second_claim.analysis_token)
    finally:
        await engine.dispose()


async def _screen_observation_record_id(db: object, observation_id: str) -> int:
    from sqlalchemy import select

    from app.models.screen_observation_debug import ScreenObservationDebugRecord

    result = await db.execute(  # type: ignore[attr-defined]
        select(ScreenObservationDebugRecord.id).where(
            ScreenObservationDebugRecord.observation_id == observation_id
        )
    )
    return int(result.scalar_one())


async def _verify_screen_observation_image_deletion_fencing(target_url: URL) -> None:
    """用真实行锁验证续租与原图删除之间的双向 fencing。"""
    connection = await _connect(target_url)
    renew_session_id = "22222222-2222-4222-8222-222222222222"
    expired_session_id = "33333333-3333-4333-8333-333333333333"
    renew_token = f"renew-{uuid4().hex}"
    expired_token = f"expired-{uuid4().hex}"
    try:
        user_id = int(
            await connection.fetchval(
                "INSERT INTO users (account, password_hash) VALUES ($1, $2) RETURNING id",
                f"deletion-fencing-{uuid4().hex}",
                "test-password-hash",
            )
        )
        character_id = int(
            await connection.fetchval(
                "INSERT INTO characters (user_id, name) VALUES ($1, $2) RETURNING id",
                user_id,
                "Deletion Fencing Character",
            )
        )
        conversation_id = int(
            await connection.fetchval(
                "INSERT INTO conversations (user_id, character_id, channel) "
                "VALUES ($1, $2, 'live2d') RETURNING id",
                user_id,
                character_id,
            )
        )

        async def insert_record(
            observation_id: str,
            capture_session_id: str,
            status: str,
            *,
            analysis_token: str | None = None,
            lease_interval: str | None = None,
        ) -> int:
            return int(
                await connection.fetchval(
                    "INSERT INTO screen_observation_debug_records "
                    "(observation_id, capture_session_id, user_id, character_id, conversation_id, "
                    "file_url, content_type, size, captured_at, model_name, base_url, request_json, "
                    "response_json, raw_text, status, analysis_token, analysis_expires_at) "
                    "VALUES ($1, $2, $3, $4, $5, $6, 'image/png', 128, CURRENT_TIMESTAMP, "
                    "'vision-model', 'https://example.test/v1', '{}'::jsonb, '{}'::jsonb, '', "
                    "$7, $8, CASE WHEN $9::text IS NULL THEN NULL "
                    "ELSE CURRENT_TIMESTAMP + $9::interval END) RETURNING id",
                    observation_id,
                    capture_session_id,
                    user_id,
                    character_id,
                    conversation_id,
                    f"/debug/{observation_id}",
                    status,
                    analysis_token,
                    lease_interval,
                )
            )

        renew_target_id = f"renew-target-{uuid4().hex}"
        renew_active_id = f"renew-active-{uuid4().hex}"
        expired_target_id = f"expired-target-{uuid4().hex}"
        expired_active_id = f"expired-active-{uuid4().hex}"
        await insert_record(renew_target_id, renew_session_id, "success")
        renew_active_record_id = await insert_record(
            renew_active_id,
            renew_session_id,
            "analyzing",
            analysis_token=renew_token,
            lease_interval="30 seconds",
        )
        await insert_record(expired_target_id, expired_session_id, "success")
        expired_active_record_id = await insert_record(
            expired_active_id,
            expired_session_id,
            "analyzing",
            analysis_token=expired_token,
            lease_interval="-1 minute",
        )
    finally:
        await connection.close()

    sqlalchemy_url = target_url.set(drivername="postgresql+asyncpg")
    engine = create_async_engine(sqlalchemy_url.render_as_string(hide_password=False))
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def renew_while_holding_character_lock(
        renewed: asyncio.Event,
        allow_commit: asyncio.Event,
    ) -> None:
        async with session_factory() as db:
            await get_owned_character(
                db=db,
                user_id=user_id,
                character_id=character_id,
                for_update=True,
            )
            assert await renew_screen_observation_analysis_claim(
                db,
                record_id=renew_active_record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=renew_token,
            )
            renewed.set()
            await allow_commit.wait()
            await db.commit()

    async def prepare_deletion_after_renew(
        started: asyncio.Event,
        character_lock_acquired: asyncio.Event,
    ) -> str:
        async with session_factory() as db:
            started.set()
            try:
                await get_owned_character(
                    db=db,
                    user_id=user_id,
                    character_id=character_id,
                    for_update=True,
                )
                character_lock_acquired.set()
                await prepare_screen_observation_image_deletion(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    observation_id=renew_target_id,
                )
            except ConflictError as exc:
                await db.rollback()
                return exc.code
            await db.rollback()
            return "allowed"

    try:
        renewed = asyncio.Event()
        allow_renew_commit = asyncio.Event()
        deletion_started = asyncio.Event()
        deletion_lock_acquired = asyncio.Event()
        renew_task = asyncio.create_task(
            renew_while_holding_character_lock(renewed, allow_renew_commit)
        )
        await asyncio.wait_for(renewed.wait(), timeout=5)
        delete_task = asyncio.create_task(
            prepare_deletion_after_renew(deletion_started, deletion_lock_acquired)
        )
        await asyncio.wait_for(deletion_started.wait(), timeout=5)
        await asyncio.sleep(0.1)
        deletion_was_blocked = not deletion_lock_acquired.is_set() and not delete_task.done()
        allow_renew_commit.set()
        await asyncio.wait_for(renew_task, timeout=5)
        deletion_result = await asyncio.wait_for(delete_task, timeout=5)

        assert deletion_was_blocked
        assert deletion_lock_acquired.is_set()
        assert deletion_result == "SCREEN_OBSERVATION_IMAGE_IN_USE"

        provider_calls = 0
        provider_result = ScreenObservationAnalysis(
            base_url="https://example.test/v1",
            model="vision-model",
            summary="coding",
            activity="work",
            confidence=90,
            suggested_topic="task",
            request_json={},
            response_json={},
            raw_text='{"summary":"coding"}',
            parsed_json={"summary": "coding"},
        )

        async def provider_after_committed_renewal() -> ScreenObservationAnalysis:
            nonlocal provider_calls
            provider_calls += 1
            async with session_factory() as lock_probe:
                await asyncio.wait_for(
                    get_owned_character(
                        db=lock_probe,
                        user_id=user_id,
                        character_id=character_id,
                        for_update=True,
                    ),
                    timeout=5,
                )
                await lock_probe.rollback()
            return provider_result

        async with session_factory() as db:
            result = await asyncio.wait_for(
                screen_observation_service._run_provider_with_lease(
                    db=db,
                    record_id=renew_active_record_id,
                    user_id=user_id,
                    character_id=character_id,
                    analysis_token=renew_token,
                    provider=provider_after_committed_renewal,
                ),
                timeout=5,
            )
        assert result is provider_result
        assert provider_calls == 1

        deletion_prepared = asyncio.Event()
        allow_deletion_commit = asyncio.Event()

        async def prepare_expired_deletion_first() -> str:
            async with session_factory() as db:
                await get_owned_character(
                    db=db,
                    user_id=user_id,
                    character_id=character_id,
                    for_update=True,
                )
                record = await prepare_screen_observation_image_deletion(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    observation_id=expired_target_id,
                )
                deletion_prepared.set()
                await allow_deletion_commit.wait()
                await db.commit()
                return record.observation_id

        expired_provider_calls = 0

        async def expired_provider() -> ScreenObservationAnalysis:
            nonlocal expired_provider_calls
            expired_provider_calls += 1
            return provider_result

        async def run_expired_provider_after_deletion() -> str:
            async with session_factory() as db:
                try:
                    await screen_observation_service._run_provider_with_lease(
                        db=db,
                        record_id=expired_active_record_id,
                        user_id=user_id,
                        character_id=character_id,
                        analysis_token=expired_token,
                        provider=expired_provider,
                    )
                except ConflictError as exc:
                    return exc.code
            return "provider-called"

        deletion_task = asyncio.create_task(prepare_expired_deletion_first())
        await asyncio.wait_for(deletion_prepared.wait(), timeout=5)
        expired_provider_task = asyncio.create_task(run_expired_provider_after_deletion())
        await asyncio.sleep(0.1)
        expired_provider_was_blocked = not expired_provider_task.done()
        assert expired_provider_calls == 0
        allow_deletion_commit.set()
        assert await asyncio.wait_for(deletion_task, timeout=5) == expired_target_id
        expired_provider_result = await asyncio.wait_for(expired_provider_task, timeout=5)

        assert expired_provider_was_blocked
        assert expired_provider_result == "SCREEN_OBSERVATION_ANALYSIS_CLAIM_LOST"
        assert expired_provider_calls == 0

        async with session_factory() as db:
            completed = await complete_screen_observation_analysis(
                db,
                record_id=renew_active_record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=renew_token,
                model_name="vision-model",
                base_url="https://example.test/v1",
                request_json={"request": True},
                response_json={"response": True},
                raw_text='{"summary":"coding"}',
                parsed_json={"summary": "coding"},
                summary="coding",
                activity="work",
                confidence=90,
                suggested_topic="task",
                should_comment=True,
                exact_fingerprint=f"rgbhmac256-v1:k1:{'3' * 64}",
                perceptual_fingerprint=f"dhash256-v1:{'4' * 64}",
                reference_observation_id=renew_target_id,
                comparison_anchor_observation_id=renew_target_id,
                provider_reference_observation_id=renew_target_id,
                semantic_anchor_observation_id=renew_active_id,
                hash_similarity=0.5,
                changed_pixel_ratio=0.5,
                anchor_hash_similarity=0.5,
                anchor_changed_pixel_ratio=0.5,
                change_level="major",
                similar_streak=0,
                semantic_reuse_count=0,
                analysis_mode="dual",
                change_summary="task changed",
                latency_ms=10,
            )
            assert completed is not None
            await db.commit()

        async with session_factory() as db:
            await get_owned_character(
                db=db,
                user_id=user_id,
                character_id=character_id,
                for_update=True,
            )
            terminal_target = await prepare_screen_observation_image_deletion(
                db,
                user_id=user_id,
                character_id=character_id,
                observation_id=renew_target_id,
            )
            assert terminal_target.observation_id == renew_target_id
            await db.rollback()
    finally:
        await engine.dispose()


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


async def _screen_observation_column_lengths(
    connection: asyncpg.Connection,
) -> dict[str, int | None]:
    rows = await connection.fetch(
        """
        SELECT column_name, character_maximum_length
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'screen_observation_debug_records'
          AND column_name = ANY($1::varchar[])
        ORDER BY column_name
        """,
        [
            "comparison_anchor_observation_id",
            "exact_fingerprint",
            "provider_reference_observation_id",
        ],
    )
    return {
        str(row["column_name"]): row["character_maximum_length"]
        for row in rows
    }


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
