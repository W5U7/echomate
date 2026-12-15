from __future__ import annotations

from app.db.base import Base
from app.db.database import import_models


def test_all_model_tables_have_comments() -> None:
    import_models()

    missing = sorted(table.name for table in Base.metadata.sorted_tables if not table.comment)

    assert missing == []


def test_all_model_columns_have_comments() -> None:
    import_models()

    missing = sorted(
        f"{table.name}.{column.name}"
        for table in Base.metadata.sorted_tables
        for column in table.columns
        if not column.comment
    )

    assert missing == []
