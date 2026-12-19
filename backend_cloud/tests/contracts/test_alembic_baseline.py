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


def _function_operation_table_names(
    tree: ast.Module,
    function_name: str,
    operation_name: str,
) -> set[str]:
    names: set[str] = set()
    for node in tree.body:
        if not isinstance(node, ast.FunctionDef) or node.name != function_name:
            continue
        for child in ast.walk(node):
            if not isinstance(child, ast.Call) or not isinstance(child.func, ast.Attribute):
                continue
            if not isinstance(child.func.value, ast.Name) or child.func.value.id != "op":
                continue
            if child.func.attr != operation_name or not child.args:
                continue
            table_name = child.args[0]
            if isinstance(table_name, ast.Constant) and isinstance(table_name.value, str):
                names.add(table_name.value)
    return names


def test_001_is_the_complete_static_database_baseline() -> None:
    import_models()
    expected_tables = set(Base.metadata.tables)
    versions_dir = MIGRATION_PATH.parent
    tree_001 = ast.parse(MIGRATION_PATH.read_text(encoding="utf-8"))
    baseline_created = _function_operation_table_names(tree_001, "upgrade", "create_table")
    baseline_dropped = _function_operation_table_names(tree_001, "downgrade", "drop_table")
    assert baseline_created == baseline_dropped
    assert baseline_created <= expected_tables

    active_tables: set[str] = set()
    for path in sorted(versions_dir.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        up_created = _function_operation_table_names(tree, "upgrade", "create_table")
        up_dropped = _function_operation_table_names(tree, "upgrade", "drop_table")
        down_created = _function_operation_table_names(tree, "downgrade", "create_table")
        down_dropped = _function_operation_table_names(tree, "downgrade", "drop_table")
        assert up_created == down_dropped, f"{path.name} downgrade must drop tables created in upgrade"
        assert up_dropped == down_created, f"{path.name} downgrade must recreate tables dropped in upgrade"
        active_tables |= up_created
        active_tables -= up_dropped

    assert active_tables == expected_tables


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
