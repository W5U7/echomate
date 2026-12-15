from __future__ import annotations

from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")


class ApiMeta(BaseModel):
    trace_id: str | None = None

class ApiSuccessResponse(BaseModel, Generic[T]):
    success: Literal[True] = True
    message: str = "success"
    data: T
    meta: ApiMeta = Field(default_factory=ApiMeta)
