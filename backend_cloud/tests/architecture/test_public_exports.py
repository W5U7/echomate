"""业务模块稳定公共面的回归护栏。"""

from __future__ import annotations

import ast
from importlib import import_module
from pathlib import Path

import pytest


APP_ROOT = Path(__file__).resolve().parents[2] / "app"
EXPECTED_PUBLIC_EXPORTS = {
    "app.character_config.public": {
        "default_reply_strategy_for_persist",
        "normalize_reply_strategy_for_persist",
        "validate_reply_strategy_for_runtime",
    },
    "app.live2d_proactive.public": {
        "CHAT_ACTIVE_SUPPRESS_SECONDS",
        "Live2DProactiveDecider",
        "ProactiveMessageAttemptResult",
        "ProactiveReplyGuard",
        "apply_feedback_signal",
        "as_aware_utc",
        "enqueue_live2d_proactive_message",
        "get_latest_live2d_frequency_task",
        "get_live2d_proactive_debug_task",
        "is_daily_bubble_budget_exhausted",
        "list_live2d_proactive_debug_tasks",
        "normalize_policy_state",
        "record_screen_dispatch",
        "resolve_live2d_proactive_frequency",
    },
    "app.llm_gateway.public": {
        "JSONValue",
        "LLMAuthenticationError",
        "LLMCallContext",
        "LLMClient",
        "LLMClientError",
        "LLMConfigurationError",
        "LLMContentPart",
        "LLMEmptyResponseError",
        "LLMImageDetail",
        "LLMImagePart",
        "LLMIncompleteResponseError",
        "LLMInvocationError",
        "LLMJSONDecodeError",
        "LLMMessage",
        "LLMMessageContent",
        "LLMOptions",
        "LLMOutputMode",
        "LLMPurposePolicy",
        "LLMQuotaError",
        "LLMRateLimitError",
        "LLMResponse",
        "LLMResponseShapeError",
        "LLMRole",
        "LLMRuntime",
        "LLMRuntimeState",
        "LLMRuntimeStateError",
        "LLMSchemaValidationError",
        "LLMTextPart",
        "LLMTimeoutError",
        "LLMTransportError",
        "LLMUsage",
        "StructuredLLMResponse",
        "build_llm_runtime",
    },
    "app.message.public": {
        "InboundMessageFactory",
        "MessageEventPublisherPort",
        "MessageEventStream",
        "MessageProcessor",
        "MessageSender",
        "RedisMessageWindowCache",
        "ReplyChunker",
        "ReplySanitizer",
        "SSEEventPublisher",
        "build_error_payload",
        "resolve_chunk_timing",
        "resolve_merge_window_seconds",
    },
    "app.screen_observation.public": {
        "ImageFeatures",
        "SCREEN_OBSERVATION_MAX_BYTES",
        "ScreenObservationAnalysisClaim",
        "ScreenObservationImageError",
        "ScreenWorkingMemoryNode",
        "ScreenWorkingMemoryStore",
        "begin_screen_observation_analysis",
        "cancel_screen_observation_analysis",
        "changed_pixel_ratio",
        "classify_change",
        "complete_direct_screen_observation_analysis",
        "complete_screen_observation_analysis",
        "create_direct_screen_observation_analysis",
        "create_exact_fingerprint",
        "create_screen_observation_analysis",
        "create_screen_working_memory_store",
        "delete_screen_observation_image",
        "dhash_similarity",
        "exact_fingerprints_equal",
        "extract_image_features",
        "fail_direct_screen_observation_analysis",
        "fail_screen_observation_analysis",
        "fingerprints_compatible",
        "format_working_memory_lines",
        "get_screen_observation_analysis",
        "get_screen_observation_prior_similar_streak",
        "is_semantic_topic_duplicate",
        "list_screen_observation_analyses",
        "load_screen_observation",
        "prepare_screen_observation_image_deletion",
        "recent_bubble_topic_tags",
        "resolve_screen_observation_image_state",
        "renew_screen_observation_analysis_claim",
        "run_screen_observation_image_task",
        "save_screen_observation_upload",
        "validate_capture_session_id",
        "validate_captured_at",
        "validate_screen_observation_bytes",
        "validate_source_name",
    },
}


@pytest.mark.parametrize("module_name", sorted(EXPECTED_PUBLIC_EXPORTS))
def test_business_public_exports_are_intentional(module_name: str) -> None:
    module = import_module(module_name)

    assert set(module.__all__) == EXPECTED_PUBLIC_EXPORTS[module_name]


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
    forbidden_typing_helpers = {
        alias.name
        for node in tree.body
        if isinstance(node, (ast.Import, ast.ImportFrom))
        for alias in node.names
        if alias.name in {"Callable", "Final", "TypeAlias"}
    }

    assert public_functions == []
    assert policy_constants == []
    assert forbidden_typing_helpers == set()


@pytest.mark.parametrize("module_name", sorted(EXPECTED_PUBLIC_EXPORTS))
def test_public_modules_do_not_reexport_repository_functions(module_name: str) -> None:
    source_path = APP_ROOT.joinpath(*module_name.split(".")[1:]).with_suffix(".py")
    tree = ast.parse(source_path.read_text(encoding="utf-8"), filename=str(source_path))
    repository_imports = [
        node.module
        for node in tree.body
        if isinstance(node, ast.ImportFrom)
        and node.module is not None
        and node.module.endswith("_repository")
    ]

    assert repository_imports == []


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
