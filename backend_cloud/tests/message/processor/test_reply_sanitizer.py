from __future__ import annotations

from app.message.processor.reply_sanitizer import ReplySanitizer


def test_sanitize_strips_empty_lines_and_whitespace() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize("  hello  \r\n\r\n  world  \n")

    assert result == "hello\nworld"


def test_sanitize_removes_internal_prefix_lines() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize(
        "\n".join(
            [
                "system: hidden instruction",
                "Visible reply",
                "DEBUG: temporary state",
                "trace: trace-id",
                "Another visible line",
            ]
        )
    )

    assert result == "Visible reply\nAnother visible line"


def test_sanitize_removes_think_blocks() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize("Before\n<think>private reasoning</think>\nAfter")

    assert result == "Before\nAfter"


def test_sanitize_keeps_parenthetical_action_text() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize("（眼睛亮起来，语气带着自豪）诶？你没听说过鼓浪屿呀！ (smiles) Come on.")

    assert result == "（眼睛亮起来，语气带着自豪）诶？你没听说过鼓浪屿呀！ (smiles) Come on."


def test_sanitize_removes_time_metadata_but_keeps_normal_text() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize(
        "(历史记录消息时间：2026-05-17T19:29:25.253138+08:00）\n\n"
        "好健康喔你\n\n"
        "我現在只想吃那種罪惡的東西QQ"
    )

    assert result == "好健康喔你\n我現在只想吃那種罪惡的東西QQ"


def test_sanitize_removes_leaked_time_metadata_lines() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize(
        "(歷史記錄訊息時間:(當前訊息時間)\n"
        "哈哈想得美喔～\n\n"
        "美甲照可以 本人就隨緣XD\n\n"
        "看來你很會討福利耶～寶貝"
    )

    assert result == "哈哈想得美喔～\n美甲照可以 本人就隨緣XD\n看來你很會討福利耶～寶貝"


def test_sanitize_removes_bracket_content_lines() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize(
        "[历史消息][SELF_BOT -> CONTACT_USER][时间=2026-06-20T16:48:55.656347+08:00]\n"
        "對啊我吃肉粽～北部粽那種，超愛但糯米好難消化😂 吃完直接癱在沙發上"
    )

    assert result == "對啊我吃肉粽～北部粽那種，超愛但糯米好難消化😂 吃完直接癱在沙發上"


def test_sanitize_removes_inline_bracket_content() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize("[当前消息][CONTACT_USER -> SELF_BOT][时间=2026-06-20T16:49:00+08:00] 好啦我知道")

    assert result == "好啦我知道"


def test_sanitize_removes_visible_bracket_text() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize("[笑] 好啦我知道")

    assert result == "好啦我知道"


def test_sanitize_removes_internal_fenced_blocks() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize(
        "\n".join(
            [
                "Visible",
                "```internal",
                "hidden state",
                "```",
                "```python",
                "print('visible code')",
                "```",
                "Done",
            ]
        )
    )

    assert result == "Visible\n```python\nprint('visible code')\n```\nDone"


def test_sanitize_preserves_code_fence_brackets_markdown_links_and_substantive_bracketed_text() -> None:
    sanitizer = ReplySanitizer()

    result = sanitizer.sanitize(
        "\n".join(
            [
                "先看这个 [官方文档](https://example.com/docs) 吧",
                "```python",
                "items = [1, 2, 3]",
                "first = items[0]",
                "```",
                "[好吧那我明天再提醒你记得早点休息]",
            ]
        )
    )

    assert result == "\n".join(
        [
            "先看这个 [官方文档](https://example.com/docs) 吧",
            "```python",
            "items = [1, 2, 3]",
            "first = items[0]",
            "```",
            "好吧那我明天再提醒你记得早点休息",
        ]
    )
