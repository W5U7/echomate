from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal, TypeAlias

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.models.enums import MemoryRecordStatus

JSONObject: TypeAlias = dict[str, JsonValue]
OptionalTitle: TypeAlias = (
    Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)] | None
)
OptionalScope: TypeAlias = (
    Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None
)
TopicTag: TypeAlias = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


class StrictRequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MemoryStatusUpdateRequest(StrictRequestModel):
    status: MemoryRecordStatus


class UserProfileFactMemoryResponse(BaseModel):
    id: int
    user_id: int
    character_id: int
    fact_type: str
    content: str
    normalized_value: str | None = None
    source_message_ids: list[int]
    confidence: int
    salience: int
    status: MemoryRecordStatus
    expires_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class RelationshipEventMemoryResponse(BaseModel):
    id: int
    user_id: int
    character_id: int
    conversation_id: int | None = None
    event_type: str
    content: str
    event_date: datetime | None = None
    source_message_ids: list[int]
    title: str | None = None
    confirmed: bool = False
    confirmed_at: datetime | None = None
    impact_scope: str | None = None
    topic_tags: list[str] | None = None
    confidence: int
    salience: int
    status: MemoryRecordStatus
    created_at: datetime | None = None
    updated_at: datetime | None = None


class RelationshipEventMetadataRequest(StrictRequestModel):
    title: OptionalTitle = None
    impact_scope: OptionalScope = None
    topic_tags: list[TopicTag] | None = Field(default=None, max_length=20)

    @field_validator("topic_tags")
    @classmethod
    def deduplicate_topic_tags(cls, value: list[str] | None) -> list[str] | None:
        return list(dict.fromkeys(value)) if value is not None else None


class RelationshipEventEditRequest(RelationshipEventMetadataRequest):
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)] | None = None

    @model_validator(mode="after")
    def require_update(self) -> "RelationshipEventEditRequest":
        if not self.model_fields_set:
            raise ValueError("at least one field must be supplied")
        if "content" in self.model_fields_set and self.content is None:
            raise ValueError("content cannot be null")
        return self


class RelationshipEventResponse(BaseModel):
    event: RelationshipEventMemoryResponse


class RelationshipEventDeleteResponse(BaseModel):
    result: Literal["deleted"]
    event_id: int


class UserProfileFactEditRequest(StrictRequestModel):
    fact_type: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None = None
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)] | None = None
    normalized_value: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)] | None = None

    @model_validator(mode="after")
    def require_update(self) -> "UserProfileFactEditRequest":
        if not self.model_fields_set:
            raise ValueError("at least one field must be supplied")
        if "fact_type" in self.model_fields_set and self.fact_type is None:
            raise ValueError("fact_type cannot be null")
        if "content" in self.model_fields_set and self.content is None:
            raise ValueError("content cannot be null")
        return self


class UserProfileFactResponse(BaseModel):
    fact: UserProfileFactMemoryResponse


class UserProfileFactDeleteResponse(BaseModel):
    result: Literal["deleted"]
    fact_id: int


class ExplicitNoteEditRequest(StrictRequestModel):
    note_type: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None = None
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)] | None = None

    @model_validator(mode="after")
    def require_update(self) -> "ExplicitNoteEditRequest":
        if not self.model_fields_set:
            raise ValueError("at least one field must be supplied")
        if "note_type" in self.model_fields_set and self.note_type is None:
            raise ValueError("note_type cannot be null")
        if "content" in self.model_fields_set and self.content is None:
            raise ValueError("content cannot be null")
        return self


class ExplicitNoteResponse(BaseModel):
    note: ExplicitNoteMemoryResponse


class ExplicitNoteDeleteResponse(BaseModel):
    result: Literal["deleted"]
    note_id: int


class ExplicitNoteMemoryResponse(BaseModel):
    id: int
    user_id: int
    character_id: int
    conversation_id: int | None = None
    content: str
    note_type: str
    source_message_id: int | None = None
    status: MemoryRecordStatus
    created_at: datetime | None = None
    updated_at: datetime | None = None


class UserProfileFactMemoryGroupsResponse(BaseModel):
    candidate: list[UserProfileFactMemoryResponse] = Field(default_factory=list)
    active: list[UserProfileFactMemoryResponse] = Field(default_factory=list)
    archived: list[UserProfileFactMemoryResponse] = Field(default_factory=list)
    contradicted: list[UserProfileFactMemoryResponse] = Field(default_factory=list)


class RelationshipEventMemoryGroupsResponse(BaseModel):
    candidate: list[RelationshipEventMemoryResponse] = Field(default_factory=list)
    active: list[RelationshipEventMemoryResponse] = Field(default_factory=list)
    archived: list[RelationshipEventMemoryResponse] = Field(default_factory=list)
    contradicted: list[RelationshipEventMemoryResponse] = Field(default_factory=list)


class ExplicitNoteMemoryGroupsResponse(BaseModel):
    candidate: list[ExplicitNoteMemoryResponse] = Field(default_factory=list)
    active: list[ExplicitNoteMemoryResponse] = Field(default_factory=list)
    archived: list[ExplicitNoteMemoryResponse] = Field(default_factory=list)
    contradicted: list[ExplicitNoteMemoryResponse] = Field(default_factory=list)


class ConversationSummaryMemoryResponse(BaseModel):
    id: int
    conversation_id: int
    user_id: int
    character_id: int
    summary_text: str
    open_threads: list[JSONObject]
    last_message_id: int | None = None
    covered_message_ids: list[int]
    token_estimate: int
    created_at: datetime | None = None
    updated_at: datetime | None = None


class CharacterMemorySnapshotResponse(BaseModel):
    user_id: int
    character_id: int
    conversation_id: int | None = None
    user_profile_facts: UserProfileFactMemoryGroupsResponse
    relationship_events: RelationshipEventMemoryGroupsResponse
    explicit_notes: ExplicitNoteMemoryGroupsResponse
    conversation_summary: ConversationSummaryMemoryResponse | None = None


MemoryRecordResponse = (
    UserProfileFactMemoryResponse | RelationshipEventMemoryResponse | ExplicitNoteMemoryResponse
)


class MemoryStatusUpdateResponse(BaseModel):
    memory_type: Literal["user_profile_fact", "relationship_event", "explicit_note"]
    record: MemoryRecordResponse
