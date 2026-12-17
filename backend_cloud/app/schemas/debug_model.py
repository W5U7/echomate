from __future__ import annotations

from typing import TypeAlias

from pydantic import BaseModel, Field, JsonValue


JSONObject: TypeAlias = dict[str, JsonValue]


class PromptMessageResponse(BaseModel):
    index: int
    role: str
    type: str
    content: JsonValue
    tokens: int | None = None


class IncludedPromptBlockResponse(BaseModel):
    name: str
    tokens: int
    role: str | None = None


class IncludedMemoryRefResponse(BaseModel):
    memory_type: str
    memory_id: int
    score: float | None = None
    salience: int | None = None
    content: str | None = None
    keyword_score: float | None = None
    salience_score: float | None = None
    recency_score: float | None = None
    matched_terms: list[str] = Field(default_factory=list)
    reason: str | None = None


class IncludedLorebookRefResponse(BaseModel):
    entry_id: int
    title: str = ""
    trigger_type: str = ""
    priority: int | None = None
    token_budget: int | None = None
    matched_keys: list[str] = Field(default_factory=list)
    content_preview: str | None = None


class LLMTokenUsageResponse(BaseModel):
    input_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None
    reasoning_tokens: int | None = None
    raw: JSONObject = Field(default_factory=dict)


class PromptAssemblyReportResponse(BaseModel):
    id: int
    trace_id: str | None = None
    user_id: int
    character_id: int
    conversation_id: int
    input_message_id: int | None = None
    model_name: str | None = None
    total_input_tokens: int
    total_output_tokens: int | None = None
    prompt_messages: list[PromptMessageResponse]
    included_blocks: list[IncludedPromptBlockResponse]
    included_memory_refs: list[IncludedMemoryRefResponse]
    included_lorebook_refs: list[IncludedLorebookRefResponse] = Field(default_factory=list)
    recent_history_count: int
    created_at: str | None = None


class LLMRawOutputResponse(BaseModel):
    id: int
    trace_id: str | None = None
    user_id: int
    character_id: int
    conversation_id: int
    raw_text: str
    parsed_json: JSONObject | None = None
    visible_text: str
    response_type: str | None = None
    response_metadata: JSONObject
    additional_kwargs: JSONObject = Field(default_factory=dict)
    usage_metadata: JSONObject = Field(default_factory=dict)
    token_usage: LLMTokenUsageResponse | None = None
    reasoning_content: str | None = None
    created_at: str | None = None


class ScreenObservationDebugResponse(BaseModel):
    id: int
    observation_id: str
    trace_id: str | None = None
    user_id: int
    character_id: int
    conversation_id: int
    file_url: str | None = None
    image_available: bool = False
    content_type: str
    size: int
    width: int | None = None
    height: int | None = None
    source_name: str | None = None
    app_name: str | None = None
    captured_at: str | None = None
    model_name: str
    base_url: str
    request_json: JSONObject
    response_json: JSONObject
    raw_text: str
    parsed_json: JSONObject | None = None
    action: str | None = None
    summary: str | None = None
    activity: str | None = None
    visual_evidence: str | None = None
    compact_text: str | None = None
    topic_tag: str | None = None
    app_category: str | None = None
    confidence: int | None = None
    suggested_topic: str | None = None
    should_comment: bool | None = None
    exact_fingerprint: str | None = None
    perceptual_fingerprint: str | None = None
    reference_observation_id: str | None = None
    comparison_anchor_observation_id: str | None = None
    provider_reference_observation_id: str | None = None
    semantic_anchor_observation_id: str | None = None
    hash_similarity: float | None = None
    changed_pixel_ratio: float | None = None
    max_block_changed_ratio: float | None = None
    local_suppressed_count: int = 0
    anchor_hash_similarity: float | None = None
    anchor_changed_pixel_ratio: float | None = None
    change_level: str | None = None
    similar_streak: int = 0
    semantic_reuse_count: int = 0
    analysis_mode: str | None = None
    change_summary: str | None = None
    status: str
    error_code: str | None = None
    error_message: str | None = None
    latency_ms: int | None = None
    created_at: str | None = None
    updated_at: str | None = None


class ScreenObservationImageBatchDeleteRequest(BaseModel):
    observation_ids: list[str] = Field(min_length=1, max_length=100)


class ScreenObservationImageDeleteResult(BaseModel):
    observation_id: str
    deleted: bool
    error_code: str | None = None


class Live2DProactiveTaskSummaryResponse(BaseModel):
    id: int
    task_id: str
    candidate_id: str
    user_id: int
    character_id: int
    conversation_id: int
    status: str
    source: str
    trigger_type: str
    observation_id: str | None = None
    trace_id: str | None = None
    merge_history_id: int | None = None
    last_error_type: str | None = None
    last_error_message: str | None = None
    skip_reason: str | None = None
    skip_similarity: float | None = None
    skip_matched_merge_history_id: int | None = None
    processing_started_at: str | None = None
    completed_at: str | None = None
    failed_at: str | None = None
    created_at: str | None = None
    updated_at: str | None = None


class Live2DProactiveTaskDebugResponse(BaseModel):
    task_id: str
    status: str
    updated_at: str | None = None
    failed_at: str | None = None
    last_error_type: str | None = None
    last_error_message: str | None = None
    skip_reason: str | None = None
    skip_similarity: float | None = None
    skip_matched_merge_history_id: int | None = None
    has_screen_observation: bool = False
    screen_observation: ScreenObservationDebugResponse | None = None
    prompt_report: PromptAssemblyReportResponse | None = None
    llm_output: LLMRawOutputResponse | None = None
