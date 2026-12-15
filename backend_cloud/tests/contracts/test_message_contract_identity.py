"""Message 稳定契约的纯依赖边界测试。"""

from __future__ import annotations

import ast
from pathlib import Path

from app.contracts import message as message_contracts


def test_message_contracts_only_import_python_standard_library() -> None:
    """稳定契约不得反向加载运行时框架或项目实现模块。"""
    source_path = Path(message_contracts.__file__ or "")
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))
    imported_roots: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported_roots.update(alias.name.split(".", 1)[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported_roots.add(node.module.split(".", 1)[0])

    assert imported_roots <= {
        "__future__",
        "abc",
        "dataclasses",
        "datetime",
        "typing",
    }
