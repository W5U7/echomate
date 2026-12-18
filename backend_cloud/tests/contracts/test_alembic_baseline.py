from __future__ import annotations

import ast
import importlib.util
from pathlib import Path
from types import ModuleType

from app.db.base import Base
from app.db.database import import_models


BACKEND_ROOT = Path(__file__).resolve().parents[2]
MIGRATION_PATH = BACKEND_ROOT / "alembic" / "versions" / "001_initial.py"


def _load_migration_module() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "echomate_alembic_001",
        MIGRATION_PATH,
    )
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _operation_table_names(tree: ast.Module, operation_name: str) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
            continue
        if not isinstance(node.func.value, ast.Name) or node.func.value.id != "op":
            continue
        if node.func.attr != operation_name or not node.args:
            continue
        table_name = node.args[0]
        if isinstance(table_name, ast.Constant) and isinstance(table_name.value, str):
            names.add(table_name.value)
    return names


def test_001_is_the_complete_static_database_baseline() -> None:
    import_models()
    expected_tables = set(Base.metadata.tables)
    versions_dir = MIGRATION_PATH.parent
    tree_001 = ast.parse(MIGRATION_PATH.read_text(encoding="utf-8"))
    baseline_created = _operation_table_names(tree_001, "create_table")
    baseline_dropped = _operation_table_names(tree_001, "drop_table")
    assert baseline_created == baseline_dropped
    assert baseline_created <= expected_tables

    all_created: set[str] = set()
    all_dropped: set[str] = set()
    for path in sorted(versions_dir.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        all_created |= _operation_table_names(tree, "create_table")
        all_dropped |= _operation_table_names(tree, "drop_table")

    assert all_created == expected_tables
    assert all_dropped == expected_tables


def test_001_does_not_depend_on_runtime_models_or_create_all() -> None:
    source = MIGRATION_PATH.read_text(encoding="utf-8")
    tree = ast.parse(source)
    imported_modules = {
        node.module
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom) and node.module is not None
    }

    assert not {name for name in imported_modules if name == "app" or name.startswith("app.")}
    assert "create_all" not in source
    assert "Base.metadata" not in source


def test_001_preserves_the_published_revision_identity() -> None:
    module = _load_migration_module()

    assert module.revision == "001"
    assert module.down_revision is None
    assert module.branch_labels is None
    assert module.depends_on is None
