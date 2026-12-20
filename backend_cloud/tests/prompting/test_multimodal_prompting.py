from __future__ import annotations

import json

from app.llm_gateway.contracts import LLMImagePart, LLMMessage, LLMTextPart
from app.prompting.assembler import PromptAssembler
from app.prompting.token_counter import estimate_message_tokens, estimate_text_tokens


def test_serialize_message_content_redacts_base64_image_data_urls() -> None:
    raw_base64 = "A" * 400
    data_url = f"data:image/webp;base64,{raw_base64}"
    content = (
        LLMTextPart(text="请对比两张屏幕截图"),
        LLMImagePart(url=data_url, detail="high"),
        LLMImagePart(url="data:image/jpeg;base64,BBBB", detail="low"),
    )

    serialized = PromptAssembler._serialize_message_content(content)  # noqa: SLF001
    dumped = json.dumps(serialized, ensure_ascii=False)

    assert isinstance(serialized, list)
    assert serialized[0] == {"type": "text", "text": "请对比两张屏幕截图"}
    assert serialized[1]["type"] == "image_summary"
    assert serialized[1]["detail"] == "high"
    assert serialized[1]["bytes_approx"] == 300
    assert serialized[2]["type"] == "image_summary"
    assert serialized[2]["detail"] == "low"
    assert raw_base64 not in dumped
    assert "data:image/" not in dumped


def test_estimate_message_tokens_supports_text_and_multimodal_image_parts() -> None:
    plain_message = LLMMessage(role="user", content="hello world")
    assert estimate_message_tokens([plain_message]) == estimate_text_tokens("hello world")

    multimodal_message = LLMMessage(
        role="user",
        content=(
            LLMTextPart(text="hello world"),
            LLMImagePart(url="data:image/webp;base64,AAAA", detail="low"),
            LLMImagePart(url="data:image/webp;base64,BBBB", detail="high"),
        ),
    )
    expected = estimate_text_tokens("hello world") + 256 + 768
    assert estimate_message_tokens([multimodal_message]) == expected
