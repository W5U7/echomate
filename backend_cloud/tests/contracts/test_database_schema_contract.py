"""冻结 ORM 目标结构与 Alembic 修订图，不验证实库一致性或空库重放。"""

from __future__ import annotations

import json
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import (
    CheckConstraint,
    Enum,
    ForeignKeyConstraint,
    PrimaryKeyConstraint,
    UniqueConstraint,
)
from sqlalchemy.dialects import postgresql

from app.db.base import Base
from app.db.database import import_models


BACKEND_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_SNAPSHOT_PATH = Path(__file__).with_name("orm_metadata_schema_snapshot.json")
ALEMBIC_GRAPH_SNAPSHOT_PATH = Path(__file__).with_name("alembic_revision_graph_snapshot.json")
NONE_VALUE = "<none>"


def _dialect_options(item: object) -> str:
    dialect_kwargs = getattr(item, "dialect_kwargs", {})
    options = {
        key: str(value)
        for key, value in sorted(dict(dialect_kwargs).items())
    }
    if not options:
        return NONE_VALUE
    return json.dumps(options, ensure_ascii=True, separators=(",", ":"), sort_keys=True)


def _orm_detail_records() -> list[str]:
    import_models()
    dialect = postgresql.dialect()
    records = [
        "naming_convention|"
        + "|".join(
            f"{key}={value}"
            for key, value in sorted(Base.metadata.naming_convention.items())
            if isinstance(value, str)
        )
    ]

    for table in sorted(Base.metadata.tables.values(), key=lambda item: item.name):
        records.append(f"table|{table.name}|schema={table.schema or NONE_VALUE}")
        for column in sorted(table.columns, key=lambda item: item.name):
            column_type = column.type
            enum_name = column_type.name if isinstance(column_type, Enum) else None
            enum_values = ",".join(column_type.enums) if isinstance(column_type, Enum) else None
            server_default = (
                str(column.server_default.arg)
                if column.server_default is not None
                else None
            )
            records.append(
                "|".join(
                    (
                        "column",
                        table.name,
                        column.name,
                        column_type.compile(dialect=dialect),
                        f"nullable={str(column.nullable).lower()}",
                        f"primary_key={str(column.primary_key).lower()}",
                        f"autoincrement={column.autoincrement}",
                        f"server_default={server_default or NONE_VALUE}",
                        "server_onupdate="
                        + (
                            str(column.server_onupdate.arg)
                            if column.server_onupdate is not None
                            else NONE_VALUE
                        ),
                        f"identity={column.identity or NONE_VALUE}",
                        f"computed={column.computed or NONE_VALUE}",
                        f"enum_name={enum_name or NONE_VALUE}",
                        f"enum_values={enum_values or NONE_VALUE}",
                    )
                )
            )

        for constraint in sorted(
            table.constraints,
            key=lambda item: (type(item).__name__, item.name or ""),
        ):
            if isinstance(constraint, PrimaryKeyConstraint):
                records.append(
                    f"primary_key|{table.name}|{constraint.name or NONE_VALUE}|"
                    + ",".join(column.name for column in constraint.columns)
                    + f"|dialect_options={_dialect_options(constraint)}"
                )
            elif isinstance(constraint, ForeignKeyConstraint):
                records.append(
                    f"foreign_key|{table.name}|{constraint.name or NONE_VALUE}|"
                    + ",".join(column.name for column in constraint.columns)
                    + "|"
                    + ",".join(element.target_fullname for element in constraint.elements)
                    + f"|ondelete={constraint.ondelete or NONE_VALUE}"
                    + f"|onupdate={constraint.onupdate or NONE_VALUE}"
                    + f"|deferrable={constraint.deferrable or NONE_VALUE}"
                    + f"|initially={constraint.initially or NONE_VALUE}"
                    + f"|use_alter={str(constraint.use_alter).lower()}"
                    + f"|match={constraint.match or NONE_VALUE}"
                    + f"|dialect_options={_dialect_options(constraint)}"
                )
            elif isinstance(constraint, UniqueConstraint):
                records.append(
                    f"unique|{table.name}|{constraint.name or NONE_VALUE}|"
                    + ",".join(column.name for column in constraint.columns)
                    + f"|deferrable={constraint.deferrable or NONE_VALUE}"
                    + f"|initially={constraint.initially or NONE_VALUE}"
                    + f"|dialect_options={_dialect_options(constraint)}"
                )
            elif isinstance(constraint, CheckConstraint):
                records.append(
                    f"check|{table.name}|{constraint.name or NONE_VALUE}|"
                    f"{constraint.sqltext}"
                    + f"|deferrable={constraint.deferrable or NONE_VALUE}"
                    + f"|initially={constraint.initially or NONE_VALUE}"
                    + f"|dialect_options={_dialect_options(constraint)}"
                )

        for index in sorted(table.indexes, key=lambda item: item.name or ""):
            records.append(
                f"index|{table.name}|{index.name or NONE_VALUE}|"
                + ",".join(column.name for column in index.columns)
                + f"|unique={str(index.unique).lower()}"
                + f"|dialect_options={_dialect_options(index)}"
            )

    return records


def test_orm_target_schema_matches_reviewed_snapshot() -> None:
    expected = json.loads(SCHEMA_SNAPSHOT_PATH.read_text(encoding="utf-8"))

    assert {"version": 2, "records": _orm_detail_records()} == expected


def test_alembic_revision_graph_matches_reviewed_snapshot() -> None:
    config = Config()
    config.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    scripts = ScriptDirectory.from_config(config)

    revisions = list(scripts.walk_revisions())
    revision_graph = {}
    for revision in revisions:
        down_revision = revision.down_revision
        if down_revision is None:
            parents: list[str] = []
        elif isinstance(down_revision, str):
            parents = [down_revision]
        else:
            parents = sorted(down_revision)
        revision_graph[revision.revision] = parents

    actual = {
        "version": 1,
        "bases": sorted(scripts.get_bases()),
        "heads": sorted(scripts.get_heads()),
        "revisions": dict(sorted(revision_graph.items())),
    }
    expected = json.loads(ALEMBIC_GRAPH_SNAPSHOT_PATH.read_text(encoding="utf-8"))

    assert actual == expected
