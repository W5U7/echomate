from __future__ import annotations

import re


INTERNAL_LINE_PREFIXES: tuple[str, ...] = (
    "system:",
    "developer:",
    "tool:",
    "debug:",
    "trace:",
)

INTERNAL_FENCE_LANGUAGES: tuple[str, ...] = (
    "internal",
    "debug",
    "trace",
)

TIME_METADATA_PATTERN = re.compile(
    r"(历史记录消息时间|歷史記錄訊息時間|历史消息时间|歷史訊息時間|当前消息时间|當前訊息時間|current message time|history message time)",
    re.IGNORECASE,
)

# 仅匹配非 Markdown 链接 `[label](url)` 的普通方括号片段。
BRACKET_SEGMENT_PATTERN = re.compile(r"\[([^\]\n]*)\](?!\()")
LEAKED_HEADER_BRACKET_PATTERN = re.compile(
    r"^(历史消息|歷史消息|当前消息|當前消息|CONTACT_USER\s*->\s*SELF_BOT|SELF_BOT\s*->\s*CONTACT_USER|时间=|時間=|time=)",
    re.IGNORECASE,
)
# 短舞台动作/表情标签上限（例如 `[笑]`、`[微笑]`、`[叹气]`）
_MAX_STAGE_TAG_CHARS = 6


class ReplySanitizer:
    def sanitize(self, full_reply_text: str) -> str:
        normalized = full_reply_text.replace("\r\n", "\n").replace("\r", "\n")
        normalized = self._remove_tagged_block(normalized, "think")
        lines = self._remove_internal_fences(normalized.splitlines())
        lines = self._remove_time_metadata_lines(lines)
        visible_lines: list[str] = []
        in_code_fence = False
        for line in lines:
            stripped = line.strip()
            if stripped.startswith("```"):
                in_code_fence = not in_code_fence
                visible_lines.append(stripped)
                continue
            if in_code_fence:
                visible_lines.append(line)
                continue
            cleaned = self._strip_bracket_content(line).strip()
            if cleaned and not self._is_internal_line(cleaned):
                visible_lines.append(cleaned)
        return "\n".join(visible_lines)

    @staticmethod
    def _is_internal_line(line: str) -> bool:
        lowered = line.strip().lower()
        return any(lowered.startswith(prefix) for prefix in INTERNAL_LINE_PREFIXES)

    @staticmethod
    def _is_time_metadata_line(line: str) -> bool:
        return TIME_METADATA_PATTERN.search(line) is not None

    @staticmethod
    def _strip_bracket_content(line: str) -> str:
        """剥离泄露的消息头标签和短舞台动作标签，保护 Markdown 链接与长正文内容。"""

        def _replace(match: re.Match[str]) -> str:
            inner = match.group(1).strip()
            if not inner:
                return ""
            if LEAKED_HEADER_BRACKET_PATTERN.search(inner):
                return ""
            if len(inner) <= _MAX_STAGE_TAG_CHARS and not _contains_code_or_sentence_punctuation(inner):
                return ""
            # 长方括号片段多为正文引用或模型误包整句，剥离括号保留实质文本，避免整轮被洗空进死信。
            return inner

        return BRACKET_SEGMENT_PATTERN.sub(_replace, line)

    @staticmethod
    def _remove_tagged_block(text: str, tag_name: str) -> str:
        open_tag = f"<{tag_name}>"
        close_tag = f"</{tag_name}>"
        output = text
        while True:
            lowered = output.lower()
            start = lowered.find(open_tag)
            if start < 0:
                return output
            end = lowered.find(close_tag, start + len(open_tag))
            if end < 0:
                return output[:start]
            output = output[:start] + output[end + len(close_tag):]

    @staticmethod
    def _remove_time_metadata_lines(lines: list[str]) -> list[str]:
        visible: list[str] = []
        in_code_fence = False

        for line in lines:
            stripped = line.strip()
            if stripped.startswith("```"):
                in_code_fence = not in_code_fence
                visible.append(line)
                continue
            if in_code_fence:
                visible.append(line)
                continue
            if ReplySanitizer._is_time_metadata_line(line):
                continue
            visible.append(line)

        return visible

    @staticmethod
    def _remove_internal_fences(lines: list[str]) -> list[str]:
        visible: list[str] = []
        skipping = False

        for line in lines:
            stripped = line.strip()
            lowered = stripped.lower()
            if lowered.startswith("```"):
                language = lowered.removeprefix("```").strip()
                if skipping:
                    skipping = False
                    continue
                if language in INTERNAL_FENCE_LANGUAGES:
                    skipping = True
                    continue
            if not skipping:
                visible.append(line)

        return visible


def _contains_code_or_sentence_punctuation(text: str) -> bool:
    return any(ch in text for ch in (",", "，", "。", ".", ":", "：", ";", "；", "=", "/", "(", ")"))
