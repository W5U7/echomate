"""Deterministic zero-dependency JSON extraction and light syntax repair for LLM outputs."""

from __future__ import annotations

import json
import re


_THINK_BLOCK_PATTERN = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_CODE_FENCE_PATTERN = re.compile(
    r"^\s*```(?:json|JSON)?\s*\n?(.*?)\n?\s*```\s*$",
    re.DOTALL,
)


def parse_json_object_with_repair(raw_text: str) -> tuple[object, bool]:
    """Parse JSON from raw LLM output with bounded deterministic repair.

    Returns ``(parsed_value, was_repaired)``. Raises ``json.JSONDecodeError`` if the
    content still cannot be decoded into valid JSON after safe cleanup.
    """
    try:
        return json.loads(raw_text), False
    except json.JSONDecodeError as first_error:
        cleaned = _strip_wrappers(raw_text)
        candidates: list[str] = []
        if cleaned and cleaned != raw_text:
            candidates.append(cleaned)

        extracted = _extract_outer_json_object(cleaned)
        if extracted and extracted not in candidates:
            candidates.append(extracted)

        for candidate in candidates:
            try:
                return json.loads(candidate), True
            except json.JSONDecodeError:
                repaired = _repair_common_json_flaws(candidate)
                if repaired != candidate:
                    try:
                        return json.loads(repaired), True
                    except json.JSONDecodeError:
                        pass

        repaired_raw = _repair_common_json_flaws(cleaned)
        if repaired_raw and repaired_raw != cleaned:
            try:
                return json.loads(repaired_raw), True
            except json.JSONDecodeError:
                pass

        raise first_error


def _strip_wrappers(raw_text: str) -> str:
    text = raw_text.lstrip("\ufeff").strip()
    text = _THINK_BLOCK_PATTERN.sub("", text).strip()
    fence_match = _CODE_FENCE_PATTERN.match(text)
    if fence_match is not None:
        text = fence_match.group(1).strip()
    return text


def _extract_outer_json_object(text: str) -> str | None:
    """Locate the first balanced JSON object substring outside string literals."""
    start = text.find("{")
    if start < 0:
        return None
    depth = 0
    in_string = False
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[start : index + 1]
    return None


def _repair_common_json_flaws(text: str) -> str:
    """Fix literal control characters inside JSON strings and trailing commas."""
    escaped_controls = _escape_unescaped_controls_in_strings(text)
    return _strip_trailing_commas(escaped_controls)


def _escape_unescaped_controls_in_strings(text: str) -> str:
    out: list[str] = []
    in_string = False
    escaped = False
    for char in text:
        if in_string:
            if escaped:
                out.append(char)
                escaped = False
            elif char == "\\":
                out.append(char)
                escaped = True
            elif char == '"':
                out.append(char)
                in_string = False
            elif char == "\n":
                out.append("\\n")
            elif char == "\r":
                out.append("\\r")
            elif char == "\t":
                out.append("\\t")
            else:
                out.append(char)
        else:
            if char == '"':
                in_string = True
            out.append(char)
    return "".join(out)


def _strip_trailing_commas(text: str) -> str:
    out: list[str] = []
    in_string = False
    escaped = False
    length = len(text)
    index = 0
    while index < length:
        char = text[index]
        if in_string:
            out.append(char)
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
            index += 1
            continue

        if char == '"':
            in_string = True
            out.append(char)
            index += 1
            continue

        if char == ",":
            lookahead = index + 1
            while lookahead < length and text[lookahead] in " \t\r\n":
                lookahead += 1
            if lookahead < length and text[lookahead] in "}]":
                index += 1
                continue

        out.append(char)
        index += 1
    return "".join(out)


__all__ = ["parse_json_object_with_repair"]
