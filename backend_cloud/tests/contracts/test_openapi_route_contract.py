"""冻结模块拆分期间不可变化的 HTTP method/path 表面。"""

from __future__ import annotations

import hashlib
import json

from main import app


HTTP_METHODS = frozenset(("delete", "get", "patch", "post", "put"))
EXPECTED_OPERATIONS = {
    ("DELETE", "/api/aichat/conversations/by-character/{character_id}/screen-observations/images"),
    ("DELETE", "/api/aichat/conversations/by-character/{character_id}/messages"),
    ("DELETE", "/api/characters/{character_id}"),
    ("DELETE", "/api/characters/{character_id}/avatar"),
    ("DELETE", "/api/lorebook/{entry_id}"),
    ("DELETE", "/api/me/avatar"),
    ("DELETE", "/api/memory/explicit_notes/{note_id}"),
    ("DELETE", "/api/memory/relationship_events/{event_id}"),
    ("DELETE", "/api/memory/user_profile_facts/{fact_id}"),
    ("DELETE", "/api/debug/screen-observations/{observation_id}/image"),
    ("GET", "/api/aichat/conversations/by-character/{character_id}/messages"),
    ("GET", "/api/aichat/events/stream"),
    ("GET", "/api/characters"),
    ("GET", "/api/characters/chat-list"),
    ("GET", "/api/characters/{character_id}"),
    ("GET", "/api/characters/{character_id}/lorebook"),
    ("GET", "/api/debug/characters/{character_id}/live2d-proactive-tasks"),
    ("GET", "/api/debug/characters/{character_id}/live2d-proactive-tasks/{task_id}"),
    ("GET", "/api/debug/characters/{character_id}/prompt-reports"),
    ("GET", "/api/debug/characters/{character_id}/screen-observations"),
    ("GET", "/api/debug/llm-outputs/{trace_id}"),
    ("GET", "/api/debug/prompts/{trace_id}"),
    ("GET", "/api/debug/screen-observations/{observation_id}"),
    ("GET", "/api/debug/screen-observations/{observation_id}/image"),
    ("GET", "/api/me"),
    ("GET", "/api/memory/characters/{character_id}"),
    ("GET", "/api/system/ready"),
    ("PATCH", "/api/auth/password-reset/security"),
    ("PATCH", "/api/characters/{character_id}"),
    ("PATCH", "/api/lorebook/{entry_id}"),
    ("PATCH", "/api/me"),
    ("PATCH", "/api/memory/explicit_notes/{note_id}"),
    ("PATCH", "/api/memory/relationship_events/{event_id}"),
    ("PATCH", "/api/memory/user_profile_facts/{fact_id}"),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/live2d/proactive"),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/live2d/proactive-preflight"),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/live2d/proactive-signals"),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/messages"),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/screen-observations"),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/analyze"),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/cancel"),
    ("POST", "/api/auth/change-password"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/logout"),
    ("POST", "/api/auth/password-reset/confirm"),
    ("POST", "/api/auth/password-reset/question"),
    ("POST", "/api/auth/refresh"),
    ("POST", "/api/auth/register"),
    ("POST", "/api/characters"),
    ("POST", "/api/characters/{character_id}/avatar"),
    ("POST", "/api/characters/{character_id}/lorebook"),
    ("POST", "/api/characters/{character_id}/lorebook/preview"),
    ("POST", "/api/debug/screen-observations/images/delete"),
    ("POST", "/api/me/avatar"),
    ("POST", "/api/memory/{memory_type}/{memory_id}/status"),
}
EXPECTED_AFFECTED_OPERATION_CONTRACTS = {
    (
        "DELETE",
        "/api/aichat/conversations/by-character/{character_id}/screen-observations/images",
    ): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_ScreenObservationPrivacyCleanupResponse_",
    ),
    ("GET", "/api/aichat/conversations/by-character/{character_id}/messages"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_ConversationMessagesResponse_",
    ),
    ("DELETE", "/api/aichat/conversations/by-character/{character_id}/messages"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_ConversationClearResponse_",
    ),
    ("GET", "/api/debug/characters/{character_id}/prompt-reports"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_list_PromptAssemblyReportResponse__",
    ),
    ("GET", "/api/debug/prompts/{trace_id}"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_PromptAssemblyReportResponse_",
    ),
    ("GET", "/api/debug/llm-outputs/{trace_id}"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_LLMRawOutputResponse_",
    ),
    ("GET", "/api/debug/characters/{character_id}/screen-observations"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_list_ScreenObservationDebugResponse__",
    ),
    ("GET", "/api/debug/screen-observations/{observation_id}"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_ScreenObservationDebugResponse_",
    ),
    ("DELETE", "/api/debug/screen-observations/{observation_id}/image"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_ScreenObservationImageDeleteResult_",
    ),
    ("POST", "/api/debug/screen-observations/images/delete"): (
        "200",
        "application/json",
        "#/components/schemas/ScreenObservationImageBatchDeleteRequest",
        "#/components/schemas/ApiSuccessResponse_list_ScreenObservationImageDeleteResult__",
    ),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/messages"): (
        "202",
        "application/json",
        "#/components/schemas/ConversationChatRequest",
        "#/components/schemas/ApiSuccessResponse_ConversationQueuedResponse_",
    ),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/live2d/proactive"): (
        "202",
        "application/json",
        "#/components/schemas/Live2DProactiveMessageRequest",
        "#/components/schemas/ApiSuccessResponse_Live2DProactiveAttemptResponse_",
    ),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/live2d/proactive-preflight"): (
        "202",
        "application/json",
        "#/components/schemas/Live2DProactivePreflightRequest",
        "#/components/schemas/ApiSuccessResponse_Live2DProactivePreflightResponse_",
    ),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/live2d/proactive-signals"): (
        "202",
        "application/json",
        "#/components/schemas/Live2DProactiveSignalRequest",
        "#/components/schemas/ApiSuccessResponse_Live2DProactiveAttemptResponse_",
    ),
    ("GET", "/api/aichat/events/stream"): (
        "200",
        None,
        None,
        {},
    ),
    ("POST", "/api/aichat/conversations/by-character/{character_id}/screen-observations"): (
        "200",
        "multipart/form-data",
        "#/components/schemas/Body_upload_screen_observation_api_aichat_conversations_by_character__character_id__screen_observations_post",
        "#/components/schemas/ApiSuccessResponse_ScreenObservationResponse_",
    ),
    (
        "POST",
        "/api/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/analyze",
    ): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_ScreenObservationAnalysisResponse_",
    ),
    (
        "POST",
        "/api/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/cancel",
    ): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_ScreenObservationCancelResponse_",
    ),
    ("GET", "/api/debug/screen-observations/{observation_id}/image"): (
        "200",
        None,
        None,
        None,
    ),
    ("GET", "/api/debug/characters/{character_id}/live2d-proactive-tasks"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_list_Live2DProactiveTaskSummaryResponse__",
    ),
    ("GET", "/api/debug/characters/{character_id}/live2d-proactive-tasks/{task_id}"): (
        "200",
        None,
        None,
        "#/components/schemas/ApiSuccessResponse_Live2DProactiveTaskDebugResponse_",
    ),
}

AFFECTED_OPENAPI_PATHS = (
    "/api/aichat/conversations/by-character/{character_id}/messages",
    "/api/aichat/conversations/by-character/{character_id}/live2d/proactive",
    "/api/aichat/conversations/by-character/{character_id}/live2d/proactive-preflight",
    "/api/aichat/conversations/by-character/{character_id}/live2d/proactive-signals",
    "/api/aichat/events/stream",
    "/api/aichat/conversations/by-character/{character_id}/screen-observations",
    "/api/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/analyze",
    "/api/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/cancel",
    "/api/aichat/conversations/by-character/{character_id}/screen-observations/images",
    "/api/debug/characters/{character_id}/prompt-reports",
    "/api/debug/prompts/{trace_id}",
    "/api/debug/llm-outputs/{trace_id}",
    "/api/debug/characters/{character_id}/screen-observations",
    "/api/debug/screen-observations/{observation_id}",
    "/api/debug/screen-observations/{observation_id}/image",
    "/api/debug/screen-observations/images/delete",
    "/api/debug/characters/{character_id}/live2d-proactive-tasks",
    "/api/debug/characters/{character_id}/live2d-proactive-tasks/{task_id}",
)
AFFECTED_OPENAPI_SHA256 = "8e5f3d25eafcefd78aab40766eacd0bf0faf47dc8b0b2be9bf1830f6b6790182"
AVATAR_AND_SCREEN_OBSERVATION_PATHS = (
    "/api/me/avatar",
    "/api/characters/{character_id}/avatar",
    "/api/aichat/conversations/by-character/{character_id}/screen-observations",
    "/api/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/analyze",
    "/api/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/cancel",
    "/api/aichat/conversations/by-character/{character_id}/screen-observations/images",
)
AVATAR_AND_SCREEN_OBSERVATION_OPENAPI_SHA256 = (
    "cb108eb711d7f3c4eedddf0044978c35d81da3805a339065c9021b1bc08dde4e"
)


def test_openapi_http_operation_surface_stays_stable() -> None:
    schema = app.openapi()
    actual_operations = {
        (method.upper(), path)
        for path, path_item in schema["paths"].items()
        for method in path_item
        if method in HTTP_METHODS
    }

    assert actual_operations == EXPECTED_OPERATIONS


def test_affected_operation_status_and_schema_contracts_stay_stable() -> None:
    schema = app.openapi()
    for (method, path), expected in EXPECTED_AFFECTED_OPERATION_CONTRACTS.items():
        expected_status, request_media_type, request_schema_ref, response_schema_ref = expected
        operation = schema["paths"][path][method.lower()]
        response = operation["responses"][expected_status]
        if response_schema_ref is None:
            assert "content" not in response
        else:
            response_schema = response["content"]["application/json"]["schema"]
            if isinstance(response_schema_ref, str):
                assert response_schema["$ref"] == response_schema_ref
            else:
                assert response_schema == response_schema_ref

        if request_media_type is None:
            assert "requestBody" not in operation
            continue
        request_schema = operation["requestBody"]["content"][request_media_type]["schema"]
        assert request_schema["$ref"] == request_schema_ref


def test_affected_openapi_paths_match_the_frozen_pre_split_hash() -> None:
    schema = app.openapi()
    affected_paths = {
        path: schema["paths"][path]
        for path in AFFECTED_OPENAPI_PATHS
    }
    serialized = json.dumps(
        affected_paths,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")

    assert len(affected_paths) == 18
    assert hashlib.sha256(serialized).hexdigest() == AFFECTED_OPENAPI_SHA256


def test_avatar_and_screen_observation_openapi_contract_matches_frozen_hash() -> None:
    schema = app.openapi()
    affected_paths = {
        path: schema["paths"][path]
        for path in AVATAR_AND_SCREEN_OBSERVATION_PATHS
    }
    serialized = json.dumps(
        affected_paths,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")

    assert len(affected_paths) == 6
    assert (
        hashlib.sha256(serialized).hexdigest()
        == AVATAR_AND_SCREEN_OBSERVATION_OPENAPI_SHA256
    )
