from __future__ import annotations

import pytest

from app.core.errors import ValidationError
from app.llm_gateway.contracts import LLMMessage, StructuredLLMResponse
from app.memory.llm_extractor import MemoryLLMExtractor
from app.memory.types import MemoryCandidateKind


class FakeLLMClient:
    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []

class FakeStructuredLLMClient(FakeLLMClient):
    def __init__(self, structured_responses: list[object]) -> None:
        super().__init__()
        self.structured_responses = structured_responses
        self.structured_calls: list[dict[str, object]] = []

    async def complete_structured(
        self,
        messages: list[LLMMessage],
        *,
        schema: object,
        context: object,
        options: object | None = None,
    ) -> StructuredLLMResponse:
        self.structured_calls.append(
            {
                "messages": messages,
                "schema": schema,
                "context": context,
                "options": options,
            }
        )
        return StructuredLLMResponse(
            parsed=self.structured_responses.pop(0),  # type: ignore[type-var]
            raw_content='{"candidates":[]}',
        )


async def test_memory_llm_extractor_parses_profile_fact() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "user_profile_fact",
                        "fact_type": "preference",
                        "content": "CONTACT_USER usually drinks iced americano",
                        "confidence": 86,
                        "salience": 70,
                    }
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(
        user_text="I usually drink iced americano.",
        assistant_text="I will remember that.",
    )

    assert len(result) == 1
    assert result[0].kind == MemoryCandidateKind.USER_PROFILE_FACT
    assert result[0].fact_type == "preference"
    assert result[0].content == "CONTACT_USER usually drinks iced americano"
    assert result[0].confidence == 86
    assert client.calls == []
    context = client.structured_calls[0]["context"]
    assert context.purpose == "memory_extraction"
    messages = client.structured_calls[0]["messages"]
    assert all(isinstance(message, LLMMessage) for message in messages)
    assert [message.role for message in messages] == ["system", "user"]


async def test_memory_llm_extractor_prefers_structured_output() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "user_profile_fact",
                        "fact_type": "occupation",
                        "content": "CONTACT_USER recently works on UI design",
                        "confidence": 90,
                        "salience": 75,
                    }
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(
        user_text="I changed jobs and now work on UI design.",
    )

    assert len(result) == 1
    assert result[0].kind == MemoryCandidateKind.USER_PROFILE_FACT
    assert result[0].fact_type == "occupation"
    assert result[0].content == "CONTACT_USER recently works on UI design"
    assert result[0].confidence == 90
    assert client.calls == []
    context = client.structured_calls[0]["context"]
    assert context.purpose == "memory_extraction"


async def test_memory_llm_extractor_parses_structured_payload() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "user_profile_fact",
                        "fact_type": "preference",
                        "content": "CONTACT_USER prefers a quieter chat rhythm",
                        "confidence": 81,
                        "salience": 64,
                    }
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(user_text="I prefer a quieter chat rhythm.")

    assert len(result) == 1
    assert result[0].kind == MemoryCandidateKind.USER_PROFILE_FACT
    assert result[0].content == "CONTACT_USER prefers a quieter chat rhythm"


async def test_memory_llm_extractor_rejects_fractional_scores() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "user_profile_fact",
                        "fact_type": "preference",
                        "content": "CONTACT_USER prefers mature partners",
                        "confidence": 0.8,
                        "salience": 0.6,
                    }
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    with pytest.raises(ValidationError) as exc_info:
        await extractor.extract(user_text="I prefer mature partners.")

    assert exc_info.value.code == "MEMORY_LLM_OUTPUT_INVALID"


async def test_memory_llm_extractor_invokes_for_short_direct_fact() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "user_profile_fact",
                        "fact_type": "name",
                        "content": "CONTACT_USER name is Nagi",
                        "confidence": 88,
                        "salience": 70,
                    }
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(user_text="My name is Nagi.")

    assert len(result) == 1
    assert result[0].fact_type == "name"
    assert result[0].content == "CONTACT_USER name is Nagi"
    assert len(client.structured_calls) == 1


async def test_memory_llm_extractor_returns_empty_when_small_talk_has_no_candidates() -> None:
    client = FakeStructuredLLMClient([{"candidates": []}])
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(user_text="Good evening.", assistant_text="Good evening.")

    assert result == []
    assert len(client.structured_calls) == 1


def test_memory_llm_extractor_rejects_client_without_structured_output() -> None:
    client = FakeLLMClient()

    with pytest.raises(ValidationError) as exc_info:
        MemoryLLMExtractor(llm_client=client)  # type: ignore[arg-type]

    assert exc_info.value.code == "MEMORY_LLM_STRUCTURED_OUTPUT_UNSUPPORTED"
    assert client.calls == []


async def test_memory_llm_extractor_parses_explicit_note_and_relationship_event() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "explicit_note",
                        "note_type": "boundary",
                        "content": "CONTACT_USER wants chat to stay informal",
                        "confidence": 82,
                        "salience": 65,
                    },
                    {
                        "type": "relationship_event",
                        "event_type": "important_share",
                        "content": "CONTACT_USER shared a recent job change",
                        "confidence": 78,
                        "salience": 60,
                    },
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(user_text="I changed jobs recently. Please keep our chat informal.")

    assert [item.kind for item in result] == [
        MemoryCandidateKind.EXPLICIT_NOTE,
        MemoryCandidateKind.RELATIONSHIP_EVENT,
    ]
    assert result[0].note_type == "boundary"
    assert result[0].content == "CONTACT_USER wants chat to stay informal"
    assert result[1].event_type == "important_share"
    assert result[1].content == "CONTACT_USER shared a recent job change"


async def test_memory_llm_extractor_rejects_question_like_candidate_content() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "user_profile_fact",
                        "fact_type": "like",
                        "content": "CONTACT_USER likes what drink?",
                        "confidence": 90,
                        "salience": 80,
                    }
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(user_text="Please remember what drink I like?")

    assert result == []
    assert len(client.structured_calls) == 1


async def test_memory_llm_extractor_drops_unusable_candidate_without_discarding_valid_siblings() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "user_profile_fact",
                        "fact_type": "like",
                        "content": "CONTACT_USER 可能喜欢什么茶？",
                        "confidence": 85,
                        "salience": 70,
                    },
                    {
                        "type": "user_profile_fact",
                        "fact_type": "like",
                        "content": "CONTACT_USER 平时喜欢喝冰美式",
                        "confidence": 90,
                        "salience": 75,
                    },
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(user_text="我平时喜欢喝冰美式，对了你记得我喜欢什么茶吗？")

    assert len(result) == 1
    assert result[0].content == "CONTACT_USER 平时喜欢喝冰美式"


@pytest.mark.parametrize(
    "small_talk",
    ("嗯", "好的！", "晚安~", "哈哈哈", "ok", "hi!", "👍😀", "..."),
)
async def test_memory_llm_extractor_skips_short_phatic_messages_without_calling_llm(
    small_talk: str,
) -> None:
    client = FakeStructuredLLMClient([])
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(user_text=small_talk, assistant_text="嗯嗯")

    assert result == []
    assert client.structured_calls == []


async def test_memory_llm_extractor_returns_empty_when_question_has_no_candidates() -> None:
    client = FakeStructuredLLMClient([{"candidates": []}])
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract(user_text="What drink do I like?")

    assert result == []
    assert len(client.structured_calls) == 1


async def test_memory_llm_extractor_uses_screen_observation_prompt() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "relationship_event",
                        "event_type": "screen_observation",
                        "content": "CONTACT_USER 正在使用代码编辑器",
                        "confidence": 70,
                        "salience": 55,
                    }
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    result = await extractor.extract_screen_observation(
        observation_text="屏幕观察事实：画面摘要：VS Code 正在编辑 Python 文件",
        assistant_text="写到哪了？",
    )

    assert len(result) == 1
    assert result[0].kind == MemoryCandidateKind.RELATIONSHIP_EVENT
    assert result[0].event_type == "screen_observation"
    messages = client.structured_calls[0]["messages"]
    assert "每日纪要" in messages[0].content
    assert "最新屏幕观察：" in messages[1].content
    assert "用户消息：" not in messages[1].content


async def test_memory_llm_extractor_includes_existing_daily_digest() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "relationship_event",
                        "event_type": "screen_observation",
                        "content": "CONTACT_USER 今天先写代码，后来改去看文档",
                        "confidence": 70,
                        "salience": 55,
                    }
                ]
            }
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    await extractor.extract_screen_observation(
        observation_text="屏幕观察事实：画面摘要：浏览器打开着文档",
        existing_digest="CONTACT_USER 今天主要在使用代码编辑器",
    )

    user_message = client.structured_calls[0]["messages"][1].content
    assert "今日已有纪要：" in user_message
    assert "CONTACT_USER 今天主要在使用代码编辑器" in user_message
    assert "最新屏幕观察：" in user_message


def test_memory_llm_extractor_requires_composition_root_injection() -> None:
    with pytest.raises(TypeError, match="llm_client"):
        MemoryLLMExtractor()  # type: ignore[call-arg]


async def test_memory_llm_extractor_allows_numeric_age_and_filters_digest_candidates_per_item() -> None:
    client = FakeStructuredLLMClient(
        [
            {
                "candidates": [
                    {
                        "type": "user_profile_fact",
                        "fact_type": "general",
                        "content": "CONTACT_USER 今年 23 岁",
                        "confidence": 90,
                        "salience": 70,
                    }
                ]
            },
            {
                "candidates": [
                    {
                        "type": "relationship_event",
                        "event_type": "screen_observation",
                        "content": "可能不确定吧？",
                        "confidence": 70,
                        "salience": 55,
                    },
                    {
                        "type": "relationship_event",
                        "event_type": "screen_observation",
                        "content": "CONTACT_USER 正在阅读几何教材并在看贴吧。",
                        "confidence": 70,
                        "salience": 55,
                    },
                ]
            },
        ]
    )
    extractor = MemoryLLMExtractor(llm_client=client)

    age_result = await extractor.extract(user_text="23", assistant_text="你今年几岁？")
    assert len(age_result) == 1
    assert age_result[0].content == "CONTACT_USER 今年 23 岁"

    digest_result = await extractor.extract_screen_observation(
        observation_text="屏幕观察事实：正在阅读几何教材并在看贴吧"
    )
    assert len(digest_result) == 1
    assert "几何" in digest_result[0].content
    assert "贴吧" in digest_result[0].content

    from app.memory.llm_extractor import _is_unusable_memory_text

    assert _is_unusable_memory_text("CONTACT_USER 喜欢研究几何与几乎所有数学分支") is False
    assert _is_unusable_memory_text("CONTACT_USER 哪怕下雨也会去贴吧发帖") is False
    assert _is_unusable_memory_text("CONTACT_USER 今年几岁") is True
    assert _is_unusable_memory_text("CONTACT_USER 住在哪里") is True
    assert _is_unusable_memory_text("CONTACT_USER 去吧") is True
