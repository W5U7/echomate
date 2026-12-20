"""业务模块公共面与契约边界护栏。"""

from __future__ import annotations

import ast
from importlib import import_module
from pathlib import Path

import pytest


APP_ROOT = Path(__file__).resolve().parents[2] / "app"
PUBLIC_MODULES = (
    "app.character_config.public",
    "app.live2d_proactive.public",
    "app.llm_gateway.public",
    "app.message.public",
    "app.screen_observation.public",
)


@pytest.mark.parametrize("module_name", PUBLIC_MODULES)
def test_business_public_modules_declare_valid_all_exports(module_name: str) -> None:
    module = import_module(module_name)
    exported = getattr(module, "__all__", None)
    assert exported, f"{module_name} must define non-empty __all__"
    for name in exported:
        assert hasattr(module, name), f"{module_name}.__all__ references missing symbol {name}"


@pytest.mark.parametrize(
    "relative_path",
    (
        Path("conversation/contracts.py"),
        Path("live2d_proactive/contracts.py"),
        Path("llm_gateway/contracts.py"),
        Path("screen_observation/contracts.py"),
    ),
)
def test_contract_modules_only_define_contract_shapes(relative_path: Path) -> None:
    source_path = APP_ROOT / relative_path
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))

    public_functions = [
        node.name
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        and not node.name.startswith("_")
    ]
    policy_constants = [
        target.id
        for node in tree.body
        if isinstance(node, (ast.Assign, ast.AnnAssign))
        for target in _assignment_targets(node)
        if target.id.isupper() and target.id != "__all__"
    ]

    assert public_functions == []
    assert policy_constants == []


@pytest.mark.parametrize(
    "relative_path",
    (
        Path("conversation/application/results.py"),
        Path("live2d_proactive/application/results.py"),
    ),
)
def test_public_results_do_not_expose_orm_or_internal_batches(relative_path: Path) -> None:
    source_path = APP_ROOT / relative_path
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))
    imported_modules = {
        node.module
        for node in tree.body
        if isinstance(node, ast.ImportFrom) and node.module is not None
    }
    result_fields = {
        node.target.id
        for class_node in tree.body
        if isinstance(class_node, ast.ClassDef)
        for node in class_node.body
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name)
    }

    assert not any(module.startswith("app.models") for module in imported_modules)
    assert "app.contracts.message" not in imported_modules
    assert "batch" not in result_fields


def _assignment_targets(node: ast.Assign | ast.AnnAssign) -> list[ast.Name]:
    targets = node.targets if isinstance(node, ast.Assign) else [node.target]
    return [target for target in targets if isinstance(target, ast.Name)]
