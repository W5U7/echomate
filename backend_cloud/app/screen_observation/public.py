"""屏幕观察模块对其他业务模块公开的稳定入口。"""

from __future__ import annotations

from app.screen_observation.application.observations import (
    delete_screen_observation_image as _delete_screen_observation_image,
    load_screen_observation as _load_screen_observation,
    resolve_screen_observation_image_state as _resolve_screen_observation_image_state,
    validate_screen_observation_bytes,
)
from app.screen_observation.application.debug_records import (
    cancel_screen_observation_analysis,
    complete_direct_screen_observation_analysis,
    create_direct_screen_observation_analysis,
    fail_direct_screen_observation_analysis,
    get_screen_observation_analysis,
    get_screen_observation_prior_similar_streak,
    list_screen_observation_analyses,
    prepare_screen_observation_image_deletion,
)
from app.screen_observation.application.validation import (
    SCREEN_OBSERVATION_MAX_BYTES,
    validate_capture_session_id,
    validate_captured_at,
    validate_source_name,
)
from app.screen_observation.application.image_processing import (
    run_screen_observation_image_task,
)
from app.screen_observation.application.working_memory import (
    create_screen_working_memory_store,
    format_working_memory_lines,
    is_semantic_topic_duplicate,
    recent_bubble_topic_tags,
)
from app.screen_observation.contracts import (
    LoadedScreenObservation as _LoadedScreenObservation,
    ScreenObservationImageState as _ScreenObservationImageState,
    ScreenObservationStorageGateway as _ScreenObservationStorageGateway,
    ScreenWorkingMemoryNode,
    ScreenWorkingMemoryStore,
)
from app.screen_observation.domain.image_similarity import (
    ImageFeatures,
    ScreenObservationImageError,
    changed_pixel_ratio,
    classify_change,
    create_exact_fingerprint,
    dhash_similarity,
    exact_fingerprints_equal,
    extract_image_features,
    fingerprints_compatible,
)
from app.screen_observation.infrastructure.storage import (
    FileSystemScreenObservationStorage as _FileSystemScreenObservationStorage,
)


_STORAGE: _ScreenObservationStorageGateway = _FileSystemScreenObservationStorage()


def load_screen_observation(
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> _LoadedScreenObservation:
    """读取一张归属于用户和角色的截图。"""
    return _load_screen_observation(
        storage=_STORAGE,
        user_id=user_id,
        character_id=character_id,
        observation_id=observation_id,
    )


def delete_screen_observation_image(
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> bool:
    """删除一张归属于用户和角色的截图原图。"""
    return _delete_screen_observation_image(
        storage=_STORAGE,
        user_id=user_id,
        character_id=character_id,
        observation_id=observation_id,
    )


def resolve_screen_observation_image_state(
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> _ScreenObservationImageState:
    """返回截图原图当前是否仍然可访问。"""
    return _resolve_screen_observation_image_state(
        storage=_STORAGE,
        user_id=user_id,
        character_id=character_id,
        observation_id=observation_id,
    )


__all__ = (
    "ImageFeatures",
    "SCREEN_OBSERVATION_MAX_BYTES",
    "ScreenObservationImageError",
    "ScreenWorkingMemoryNode",
    "ScreenWorkingMemoryStore",
    "cancel_screen_observation_analysis",
    "changed_pixel_ratio",
    "classify_change",
    "complete_direct_screen_observation_analysis",
    "create_direct_screen_observation_analysis",
    "create_exact_fingerprint",
    "create_screen_working_memory_store",
    "delete_screen_observation_image",
    "dhash_similarity",
    "exact_fingerprints_equal",
    "extract_image_features",
    "fail_direct_screen_observation_analysis",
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
    "run_screen_observation_image_task",
    "validate_capture_session_id",
    "validate_captured_at",
    "validate_screen_observation_bytes",
    "validate_source_name",
)
