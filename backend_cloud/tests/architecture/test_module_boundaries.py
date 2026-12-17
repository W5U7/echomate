"""渐进式模块边界与已删除兼容路径护栏。"""

from __future__ import annotations

import ast
from importlib.util import resolve_name
from pathlib import Path
import re
import tomllib


APP_ROOT = Path(__file__).resolve().parents[2] / "app"
BACKEND_ROOT = APP_ROOT.parent
TEST_ROOT = BACKEND_ROOT / "tests"
PYPROJECT_PATH = BACKEND_ROOT / "pyproject.toml"
LOCK_PATH = BACKEND_ROOT / "uv.lock"
MANAGED_BUSINESS_MODULES = frozenset(
    (
        "conversation",
        "live2d_proactive",
        "llm_gateway",
        "message",
        "runtime_observability",
        "screen_observation",
    )
)
DOMAIN_FORBIDDEN_PREFIXES = (
    "fastapi",
    "redis",
    "sqlalchemy",
    "app.api",
    "app.crud",
    "app.db",
    "app.models",
    "app.services",
)
INFRASTRUCTURE_FORBIDDEN_PREFIXES = (
    "app.api",
    "app.crud",
    "app.services",
)
MANAGED_MODULE_FORBIDDEN_PREFIXES = ("app.services",)
LLM_GATEWAY_FORBIDDEN_PREFIXES = (
    "redis",
    "sqlalchemy",
    "app.character_runtime",
    "app.db",
    "app.memory",
    "app.message",
    "app.models",
    "app.prompting",
    "app.runtime_observability",
)
LLM_GATEWAY_CONTRACT_FORBIDDEN_PREFIXES = (
    "fastapi",
    "httpx",
    "langchain",
    "langgraph",
    "redis",
    "sqlalchemy",
    "app.db",
    "app.models",
)
LLM_FACTORY_NAMES = frozenset(("build_llm_runtime",))
LLM_FACTORY_ALLOWED_FILES = frozenset(
    (
        Path("main.py"),
        Path("app/llm_gateway/public.py"),
        Path("app/llm_gateway/runtime.py"),
        Path("app/message/worker/runner.py"),
    )
)
FORBIDDEN_LLM_ECOSYSTEM_DISTRIBUTION_PREFIXES = ("langchain", "langgraph")
FORBIDDEN_LLM_ECOSYSTEM_DISTRIBUTIONS = frozenset(("langsmith",))
REMOVED_PACKAGE_DIRECTORIES = frozenset((Path("aichat"), Path("relationship")))
REMOVED_TEST_DIRECTORIES = frozenset((Path("aichat"), Path("relationship")))
REMOVED_MODULES = frozenset(
    (
        "app.aichat",
        "app.api.v1.aichat",
        "app.api.v1.debug",
        "app.api.v1.uploads",
        "app.aichat.graphs.summary_graph",
        "app.aichat.graphs.summary_graph.__init__",
        "app.aichat.graphs.summary_graph.builder",
        "app.aichat.graphs.summary_graph.documents",
        "app.aichat.graphs.summary_graph.nodes",
        "app.aichat.graphs.summary_graph.runner",
        "app.aichat.graphs.summary_graph.types",
        "app.aichat.infrastructure.llm",
        "app.aichat.infrastructure.llm.__init__",
        "app.aichat.infrastructure.llm.client",
        "app.aichat.infrastructure.llm.factory",
        "app.crud.debug",
        "app.llm_gateway.infrastructure.langchain_bridge",
        "app.llm_output.content",
        "app.live2d_proactive._persistence_policy",
        "app.live2d_proactive.application._ports",
        "app.live2d_proactive.application._transaction",
        "app.live2d_proactive.application.decision_ticket",
        "app.live2d_proactive.application.preflight",
        "app.live2d_proactive.domain.types",
        "app.message.chunking.plans",
        "app.message.chunking.timing",
        "app.message.factory.commands",
        "app.message.processor.results",
        "app.message.window.batches",
        "app.message.window.cache",
        "app.models.live2d_proactive_types",
        "app.character_config.relationship_stage",
        "app.relationship.evaluator",
        "app.relationship.resolver",
        "app.services.character_config_validation",
        "app.services.emotion_stage_service",
        "app.services.live2d_proactive_decider",
        "app.services.live2d_proactive_frequency_service",
        "app.services.proactive_reply_guard",
        "app.services.reply_strategy_service",
        "app.services.screen_observation_analyzer",
        "app.services.screen_observation_service",
        "app.services.screen_observation_storage",
    )
)


def test_new_modules_respect_dependency_boundaries() -> None:
    violations: list[str] = []
    for module_name in sorted(MANAGED_BUSINESS_MODULES):
        module_root = APP_ROOT / module_name
        assert module_root.is_dir(), f"受管模块目录不存在：{module_root}"
        for source_path in sorted(module_root.rglob("*.py")):
            relative_path = source_path.relative_to(APP_ROOT)
            is_domain_file = "domain" in relative_path.parts or source_path.name == "contracts.py"
            is_infrastructure_file = "infrastructure" in relative_path.parts
            for imported_name, line_number in _read_imports(source_path):
                if module_name == "llm_gateway" and _matches_prefix(
                    imported_name,
                    LLM_GATEWAY_FORBIDDEN_PREFIXES,
                ):
                    violations.append(
                        f"{relative_path}:{line_number} llm_gateway 不得反向依赖 {imported_name}"
                    )
                if (
                    module_name == "llm_gateway"
                    and source_path.name == "contracts.py"
                    and _matches_prefix(
                        imported_name,
                        LLM_GATEWAY_CONTRACT_FORBIDDEN_PREFIXES,
                    )
                ):
                    violations.append(
                        f"{relative_path}:{line_number} llm_gateway contracts 不得导入 "
                        f"{imported_name}"
                    )
                if _matches_prefix(imported_name, MANAGED_MODULE_FORBIDDEN_PREFIXES):
                    violations.append(
                        f"{relative_path}:{line_number} 受管业务模块不得反向依赖 {imported_name}"
                    )
                if is_domain_file and _matches_prefix(imported_name, DOMAIN_FORBIDDEN_PREFIXES):
                    violations.append(
                        f"{relative_path}:{line_number} domain/contracts 不得导入 {imported_name}"
                    )
                if is_domain_file and _matches_prefix(
                    imported_name,
                    (f"app.{module_name}.infrastructure",),
                ):
                    violations.append(
                        f"{relative_path}:{line_number} domain/contracts 不得依赖自身 infrastructure："
                        f"{imported_name}"
                    )
                if is_infrastructure_file and _matches_prefix(
                    imported_name,
                    INFRASTRUCTURE_FORBIDDEN_PREFIXES,
                ):
                    violations.append(
                        f"{relative_path}:{line_number} infrastructure 不得反向导入 {imported_name}"
                    )
                violation = _cross_module_deep_import_violation(
                    owner_module=module_name,
                    imported_name=imported_name,
                )
                if violation:
                    violations.append(f"{relative_path}:{line_number} {violation}")

    assert not violations, "模块边界违规：\n" + "\n".join(violations)


def test_production_does_not_import_langchain() -> None:
    actual_files = {
        source_path.relative_to(APP_ROOT)
        for source_path in sorted(APP_ROOT.rglob("*.py"))
        if any(
            _matches_prefix(imported_name, ("langchain", "langchain_deepseek"))
            for imported_name, _ in _read_imports(source_path)
        )
    }

    assert not actual_files


def test_production_does_not_import_langgraph() -> None:
    source_paths = [*APP_ROOT.rglob("*.py"), BACKEND_ROOT / "main.py"]
    actual_files = {
        source_path.relative_to(BACKEND_ROOT)
        for source_path in sorted(source_paths)
        if any(
            _matches_prefix(imported_name, ("langgraph",))
            for imported_name, _ in _read_imports(source_path)
        )
    }

    assert not actual_files


def test_production_does_not_import_langsmith() -> None:
    source_paths = [*APP_ROOT.rglob("*.py"), BACKEND_ROOT / "main.py"]
    actual_files = {
        source_path.relative_to(BACKEND_ROOT)
        for source_path in sorted(source_paths)
        if any(
            _matches_prefix(imported_name, ("langsmith",))
            for imported_name, _ in _read_imports(source_path)
        )
    }

    assert not actual_files


def test_project_dependencies_exclude_langchain_ecosystem() -> None:
    pyproject = tomllib.loads(PYPROJECT_PATH.read_text(encoding="utf-8"))
    project_dependencies = pyproject.get("project", {}).get("dependencies", [])
    dependency_groups = pyproject.get("dependency-groups", {})
    declared_dependencies = {
        _requirement_distribution_name(requirement)
        for requirement in (
            *project_dependencies,
            *(
                requirement
                for group_dependencies in dependency_groups.values()
                for requirement in group_dependencies
            ),
        )
    }
    forbidden = {
        name
        for name in declared_dependencies
        if _is_forbidden_llm_ecosystem_distribution(name)
    }

    assert not forbidden


def test_lock_file_excludes_langchain_ecosystem() -> None:
    lock_data = tomllib.loads(LOCK_PATH.read_text(encoding="utf-8"))
    locked_distributions = {
        str(package.get("name", "")).lower().replace("_", "-")
        for package in lock_data.get("package", [])
    }
    forbidden = {
        name
        for name in locked_distributions
        if _is_forbidden_llm_ecosystem_distribution(name)
    }

    assert not forbidden


def test_llm_runtime_factory_remains_confined_to_composition_roots() -> None:
    source_paths = [*APP_ROOT.rglob("*.py"), BACKEND_ROOT / "main.py"]
    violations = [
        f"{source_path.relative_to(BACKEND_ROOT)}:{line_number} 引用 {factory_name}"
        for source_path in sorted(source_paths)
        if source_path.relative_to(BACKEND_ROOT) not in LLM_FACTORY_ALLOWED_FILES
        for factory_name, line_number in _read_llm_factory_references(source_path)
    ]

    assert not violations, "业务模块不得构建 LLM Client 或 Runtime：\n" + "\n".join(violations)


def test_external_consumers_use_managed_module_public_apis() -> None:
    violations: list[str] = []
    for source_path in sorted(APP_ROOT.rglob("*.py")):
        relative_path = source_path.relative_to(APP_ROOT)
        owner_module = relative_path.parts[0]
        for imported_name, line_number in _read_imports(source_path):
            parts = imported_name.split(".")
            if len(parts) < 2 or parts[0] != "app":
                continue
            target_module = parts[1]
            if target_module not in MANAGED_BUSINESS_MODULES or target_module == owner_module:
                continue
            allowed_modules = {
                f"app.{target_module}.contracts",
                f"app.{target_module}.public",
            }
            if imported_name not in allowed_modules:
                violations.append(
                    f"{relative_path}:{line_number} 外部消费者只能通过 public.py/contracts.py 访问 "
                    f"{target_module}，当前导入 {imported_name}"
                )

    assert not violations, "业务模块公共入口违规：\n" + "\n".join(violations)


def test_managed_business_module_direct_dependency_graph_is_acyclic() -> None:
    graph = _managed_module_dependency_graph()
    cycle = _find_dependency_cycle(graph)

    assert cycle is None, "受管业务模块存在直接循环依赖：" + " -> ".join(cycle or ())


def test_managed_modules_do_not_participate_in_transitive_cycles() -> None:
    cyclic_components = _cyclic_dependency_components(_app_top_level_dependency_graph())
    managed_components = {
        component
        for component in cyclic_components
        if component & MANAGED_BUSINESS_MODULES
    }

    assert not managed_components, (
        "受管业务模块不得参与任何传递循环依赖：\n"
        f"actual={sorted(map(sorted, managed_components))}"
    )


def test_dependency_cycle_detectors_cover_direct_and_transitive_cycles() -> None:
    direct_graph = {
        "conversation": {"message"},
        "message": {"conversation"},
    }
    graph = {
        "conversation": {"core"},
        "core": {"services"},
        "services": {"conversation"},
    }

    assert _find_dependency_cycle(direct_graph) == (
        "conversation",
        "message",
        "conversation",
    )
    assert _cyclic_dependency_components(graph) == {
        frozenset(("conversation", "core", "services"))
    }


def test_removed_module_files_do_not_reappear() -> None:
    existing_paths = [
        APP_ROOT / relative_path
        for relative_path in sorted(REMOVED_PACKAGE_DIRECTORIES)
        if (APP_ROOT / relative_path).exists()
    ]
    existing_paths.extend(
        [
            TEST_ROOT / relative_path
            for relative_path in sorted(REMOVED_TEST_DIRECTORIES)
            if (TEST_ROOT / relative_path).exists()
        ]
    )
    existing_paths.extend(
        [
            _module_source_path(module_name)
            for module_name in sorted(REMOVED_MODULES)
            if _module_source_path(module_name).exists()
        ]
    )

    assert not existing_paths, "已删除模块重新出现：\n" + "\n".join(map(str, existing_paths))


def test_production_does_not_import_removed_modules() -> None:
    source_paths = [*APP_ROOT.rglob("*.py"), BACKEND_ROOT / "main.py"]
    violations = [
        violation
        for source_path in sorted(source_paths)
        for violation in _removed_import_violations(source_path)
    ]

    assert not violations, "生产代码仍导入已删除模块：\n" + "\n".join(violations)


def _read_imports(source_path: Path) -> list[tuple[str, int]]:
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))
    imports: list[tuple[str, int]] = []
    current_package = _resolve_current_package(source_path)
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imports.extend((alias.name, node.lineno) for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imported_module = _resolve_import_from_module(node, current_package=current_package)
            if not imported_module:
                continue
            module_parts = imported_module.split(".")
            if imported_module == "app" or (len(module_parts) == 2 and module_parts[0] == "app"):
                imports.extend((f"{imported_module}.{alias.name}", node.lineno) for alias in node.names)
            else:
                imports.append((imported_module, node.lineno))
    return imports


def _read_llm_factory_references(source_path: Path) -> list[tuple[str, int]]:
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))
    references: list[tuple[str, int]] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            references.extend(
                (alias.name, node.lineno)
                for alias in node.names
                if alias.name in LLM_FACTORY_NAMES
            )
        elif isinstance(node, ast.Import):
            references.extend(
                (alias.name.rsplit(".", 1)[-1], node.lineno)
                for alias in node.names
                if alias.name.rsplit(".", 1)[-1] in LLM_FACTORY_NAMES
            )
        elif isinstance(node, ast.Call):
            called_name = _called_name(node.func)
            if called_name in LLM_FACTORY_NAMES:
                references.append((called_name, node.lineno))
    return references


def _called_name(node: ast.expr) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return node.attr
    return None


def _resolve_current_package(source_path: Path) -> str:
    try:
        relative_path = source_path.relative_to(APP_ROOT).with_suffix("")
    except ValueError:
        return "app"
    return ".".join(("app", *relative_path.parts[:-1]))


def _resolve_import_from_module(node: ast.ImportFrom, *, current_package: str) -> str | None:
    if node.level == 0:
        return node.module
    relative_name = f"{'.' * node.level}{node.module or ''}"
    return resolve_name(relative_name, current_package)


def _matches_prefix(imported_name: str, prefixes: tuple[str, ...]) -> bool:
    return any(imported_name == prefix or imported_name.startswith(f"{prefix}.") for prefix in prefixes)


def _requirement_distribution_name(requirement: object) -> str:
    if not isinstance(requirement, str):
        return ""
    match = re.match(r"^[A-Za-z0-9_.-]+", requirement.strip())
    return match.group(0).lower().replace("_", "-") if match is not None else ""


def _is_forbidden_llm_ecosystem_distribution(name: str) -> bool:
    return name in FORBIDDEN_LLM_ECOSYSTEM_DISTRIBUTIONS or name.startswith(
        FORBIDDEN_LLM_ECOSYSTEM_DISTRIBUTION_PREFIXES
    )


def _cross_module_deep_import_violation(*, owner_module: str, imported_name: str) -> str | None:
    parts = imported_name.split(".")
    if len(parts) < 2 or parts[0] != "app":
        return None
    target_module = parts[1]
    if target_module == owner_module or target_module not in MANAGED_BUSINESS_MODULES:
        return None
    allowed_modules = {
        f"app.{target_module}.contracts",
        f"app.{target_module}.public",
    }
    if imported_name in allowed_modules:
        return None
    return f"跨业务模块只能通过 public.py/contracts.py，当前导入 {imported_name}"


def _app_top_level_dependency_graph() -> dict[str, set[str]]:
    graph: dict[str, set[str]] = {}
    for source_path in sorted(APP_ROOT.rglob("*.py")):
        relative_path = source_path.relative_to(APP_ROOT)
        owner_module = relative_path.parts[0]
        if owner_module == "__init__.py":
            continue
        if len(relative_path.parts) == 1:
            owner_module = source_path.stem
        graph.setdefault(owner_module, set())
        for imported_name, _ in _read_imports(source_path):
            parts = imported_name.split(".")
            if len(parts) < 2 or parts[0] != "app":
                continue
            target_module = parts[1]
            graph.setdefault(target_module, set())
            if target_module != owner_module:
                graph[owner_module].add(target_module)
    return graph


def _managed_module_dependency_graph() -> dict[str, set[str]]:
    full_graph = _app_top_level_dependency_graph()
    return {
        module_name: {
            dependency
            for dependency in full_graph.get(module_name, set())
            if dependency in MANAGED_BUSINESS_MODULES
        }
        for module_name in MANAGED_BUSINESS_MODULES
    }


def _find_dependency_cycle(graph: dict[str, set[str]]) -> tuple[str, ...] | None:
    visited: set[str] = set()
    active_path: list[str] = []
    active_nodes: set[str] = set()

    def visit(node: str) -> tuple[str, ...] | None:
        if node in active_nodes:
            cycle_start = active_path.index(node)
            return (*active_path[cycle_start:], node)
        if node in visited:
            return None

        active_path.append(node)
        active_nodes.add(node)
        for dependency in sorted(graph.get(node, set())):
            cycle = visit(dependency)
            if cycle is not None:
                return cycle
        active_nodes.remove(node)
        active_path.pop()
        visited.add(node)
        return None

    for module_name in sorted(graph):
        cycle = visit(module_name)
        if cycle is not None:
            return cycle
    return None


def _cyclic_dependency_components(graph: dict[str, set[str]]) -> set[frozenset[str]]:
    next_index = 0
    indices: dict[str, int] = {}
    low_links: dict[str, int] = {}
    stack: list[str] = []
    stacked: set[str] = set()
    components: set[frozenset[str]] = set()

    def visit(node: str) -> None:
        nonlocal next_index
        indices[node] = next_index
        low_links[node] = next_index
        next_index += 1
        stack.append(node)
        stacked.add(node)

        for dependency in sorted(graph.get(node, set())):
            if dependency not in indices:
                visit(dependency)
                low_links[node] = min(low_links[node], low_links[dependency])
            elif dependency in stacked:
                low_links[node] = min(low_links[node], indices[dependency])

        if low_links[node] != indices[node]:
            return

        component: set[str] = set()
        while stack:
            member = stack.pop()
            stacked.remove(member)
            component.add(member)
            if member == node:
                break
        if len(component) > 1 or node in graph.get(node, set()):
            components.add(frozenset(component))

    for module_name in sorted(graph):
        if module_name not in indices:
            visit(module_name)
    return components


def _module_source_path(module_name: str) -> Path:
    return APP_ROOT.joinpath(*module_name.split(".")[1:]).with_suffix(".py")


def _removed_import_violations(source_path: Path) -> list[str]:
    relative_path = source_path.relative_to(BACKEND_ROOT)
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))
    current_package = _resolve_current_package(source_path)
    violations: list[str] = []
    for node in ast.walk(tree):
        imported_names: list[str] = []
        if isinstance(node, ast.Import):
            imported_names.extend(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imported_module = _resolve_import_from_module(node, current_package=current_package)
            if not imported_module:
                continue
            imported_names.append(imported_module)
            imported_names.extend(f"{imported_module}.{alias.name}" for alias in node.names)
        for imported_name in imported_names:
            if _matches_prefix(imported_name, tuple(sorted(REMOVED_MODULES))):
                violations.append(f"{relative_path}:{node.lineno} 导入 {imported_name}")
    return violations
