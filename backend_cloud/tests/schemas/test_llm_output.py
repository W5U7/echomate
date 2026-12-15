from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.contracts.runtime import RuntimeReplyResult
from app.llm_output.schemas import StructuredReply


def test_structured_reply_requires_emotion() -> None:
    with pytest.raises(ValidationError) as exc_info:
        StructuredReply.model_validate({"visible_text": "hello"})

    assert any(
        error["loc"] == ("emotion",) and error["type"] == "missing"
        for error in exc_info.value.errors()
    )


def test_runtime_reply_result_requires_emotion() -> None:
    with pytest.raises(TypeError, match="emotion"):
        RuntimeReplyResult(  # type: ignore[call-arg]
            raw_output_text='{"visible_text": "hello", "emotion": "calm"}',
            visible_text="hello",
        )
