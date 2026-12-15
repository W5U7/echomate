from __future__ import annotations

import ast
from pathlib import Path

import pytest


API_ROOT = Path(__file__).resolve().parents[2] / "app" / "api" / "v1"
THIN_ROUTERS = (
    "characters.py",
    "conversations.py",
    "login.py",
    "lorebook.py",
    "memory.py",
    "screen_observations.py",
)
FORBIDDEN_IMPORT_PREFIXES = (
    "app.crud",
    "app.memory",
    "app.screen_observation.public",
    "app.services.screen_observation_analyzer",
)
FORBIDDEN_SESSION_CALLS = {"commit", "refresh", "rollback"}


@pytest.mark.parametrize("filename", THIN_ROUTERS)
def test_business_routers_do_not_own_persistence_or_internal_orchestration(
    filename: str,
) -> None:
    source_path = API_ROOT / filename
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))
    forbidden_imports = [
        (module_name, node.lineno)
        for node in ast.walk(tree)
        if isinstance(node, (ast.Import, ast.ImportFrom))
        for module_name in _imported_modules(node)
        if _is_forbidden_import(module_name)
    ]
    session_calls = [
        (node.func.attr, node.lineno)
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in FORBIDDEN_SESSION_CALLS
    ]

    assert forbidden_imports == []
    assert session_calls == []


def _imported_modules(node: ast.Import | ast.ImportFrom) -> list[str]:
    if isinstance(node, ast.Import):
        return [alias.name for alias in node.names]
    if node.module is None:
        return []
    return [node.module]


def _is_forbidden_import(module_name: str) -> bool:
    if any(
        module_name == prefix or module_name.startswith(f"{prefix}.")
        for prefix in FORBIDDEN_IMPORT_PREFIXES
    ):
        return True
    if ".repository" in module_name or ".infrastructure" in module_name:
        return True
    return module_name.startswith("app.models.") and module_name != "app.models.auth"
