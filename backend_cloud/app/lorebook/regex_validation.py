from __future__ import annotations

import re

MAX_LOREBOOK_REGEX_LENGTH = 256
_MAX_UNBOUNDED_WILDCARDS = 3
_QUANTIFIER_RE = re.compile(r"(?:([*+?])|\{(\d+)\}|\{(\d*),(\d*)\})[?+]?")
_GROUP_PREFIX_RE = re.compile(r"\?(?:<=|<!|[:=!>]|P<[^>]*>|[aiLmsux-]+:?)")
_CHAR_CLASS_RE = re.compile(r"\[\^?\]?(?:\\.?|[^\]\\])*\]?", flags=re.DOTALL)
_BACKREF_RE = re.compile(r"\\([1-9]\d?)(?!\d)")
_LEADING_ANCHOR_RE = re.compile(r"^(?:[\^$]|\\[bBAZz])+")
_LEADING_ESCAPE_RE = re.compile(r"\\(?:x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|N\{[^}]+\}|.)")
_PURE_LITERAL_RE = re.compile(r"^(?:[^.\[\]()*+?{}^$|\\]|\\[^dDsSwWbBAZz0-9xupPNnrtfv])*$")
_ALL_CHAR_CLASS_TOKENS = frozenset({r"[\s\S]", r"[\S\s]", r"[\w\W]", r"[\W\w]", r"[\d\D]", r"[\D\d]"})
_SAMPLE_CHARS = tuple(chr(c) for c in range(32, 127)) + ("\n", "\t", "一", "中", "你", "龥", "あ", "ア", "가", "é", "α")


def _parse_quantifier(pattern: str, index: int) -> tuple[bool, bool, bool, bool, int]:
    """Return (is_quantifier, is_repeating, is_variable, is_unbounded, next_index)."""
    match = _QUANTIFIER_RE.match(pattern, index)
    if match is None:
        return False, False, False, False, index
    sym, exact, min_raw, max_raw = match.groups()
    if sym is not None:
        return True, sym != "?", True, sym != "?", match.end()
    if exact is not None:
        return True, int(exact) > 1, False, False, match.end()
    min_rep = int(min_raw) if min_raw else 0
    if max_raw == "":
        return True, True, True, True, match.end()
    return True, int(max_raw) > 1, min_rep != int(max_raw), False, match.end()


def _skip_token(text: str, index: int) -> int:
    if text[index] == "\\":
        return index + 2
    cls_match = _CHAR_CLASS_RE.match(text, index) if text[index] == "[" else None
    return cls_match.end() if cls_match else index + 1


def _split_top_level_branches(body: str) -> list[str]:
    branches: list[str] = []
    depth = start = i = 0
    while i < len(body):
        ch = body[i]
        if ch in "\\[":
            i = _skip_token(body, i)
        else:
            if ch == "|" and depth == 0:
                branches.append(body[start:i])
                start = i + 1
            else:
                depth = max(0, depth + (ch == "(") - (ch == ")"))
            i += 1
    branches.append(body[start:])
    return branches


def _unwrap_branch(branch: str) -> str:
    while branch.startswith("(") and branch.endswith(")") and not branch.startswith(("?=", "?!", "?<=", "?<!", "?#", "?P="), 1):
        depth, i, has_alt = 1, 1, False
        while i < len(branch) and depth > 0:
            ch = branch[i]
            if ch in "\\[":
                i = _skip_token(branch, i)
            else:
                has_alt = has_alt or (ch == "|" and depth == 1)
                depth, i = depth + (ch == "(") - (ch == ")"), i + 1
        if depth != 0 or i != len(branch) or has_alt:
            break
        prefix = _GROUP_PREFIX_RE.match(branch, 1)
        branch = branch[prefix.end() if prefix else 1 : -1]
    return branch


def _compile_leading_atom(branch: str) -> re.Pattern[str] | None:
    body = _LEADING_ANCHOR_RE.sub("", branch)
    if not body or body[0] in "()|":
        return None
    ch = body[0]
    if ch == ".":
        return re.compile(r"^.$", flags=re.IGNORECASE | re.DOTALL)
    m = _LEADING_ESCAPE_RE.match(body) if ch == "\\" else (_CHAR_CLASS_RE.match(body) if ch == "[" else None)
    atom = m.group(0) if m else ("" if ch in "\\[" else re.escape(ch))
    try:
        return re.compile(f"^(?:{atom})$", flags=re.IGNORECASE) if atom else None
    except re.error:
        return None


def _has_overlapping_alternation(body: str) -> bool:
    branches = [_unwrap_branch(b) for b in _split_top_level_branches(body)]
    if len(branches) < 2:
        return False
    if any(not b for b in branches):
        return True
    lits = [re.sub(r"\\(.)", r"\1", b).lower() if _PURE_LITERAL_RE.match(b) else None for b in branches]
    atoms = [None if lit is not None else _compile_leading_atom(b) for b, lit in zip(branches, lits)]
    samples = [
        {lit[0]} if lit is not None else ({ch for ch in _SAMPLE_CHARS if atom.match(ch)} if atom else set())
        for lit, atom in zip(lits, atoms)
    ]
    for i, (br_a, lit_a) in enumerate(zip(branches, lits)):
        for j in range(i + 1, len(branches)):
            lit_b = lits[j]
            if (
                br_a == branches[j]
                or (lit_a and lit_b and (lit_a.startswith(lit_b) or lit_b.startswith(lit_a)))
                or (lit_a and atoms[j] and atoms[j].match(lit_a[0]))
                or (lit_b and atoms[i] and atoms[i].match(lit_b[0]))
                or (not (lit_a and lit_b) and samples[i] and samples[j] and (samples[i] & samples[j]))
            ):
                return True
    return False


def _consume_backref(pattern: str, index: int, stack: list[tuple[bool, int]]) -> tuple[bool, int]:
    is_q, is_rep, _, _, next_i = _parse_quantifier(pattern, index)
    if is_q and is_rep:
        return True, next_i
    if stack:
        stack[-1] = (True, stack[-1][1])
    return False, next_i if is_q else index


def has_unsafe_lorebook_regex(pattern: str) -> bool:
    """Detect ReDoS risks: nested quantifiers, repeated wildcards, backrefs, and overlapping repeating alternations."""
    stack: list[tuple[bool, int]] = []
    unbounded_wildcards, prev_wildcard = 0, False
    i, n = 0, len(pattern)
    while i < n:
        ch = pattern[i]
        if ch == "\\":
            prev_wildcard = False
            backref = _BACKREF_RE.match(pattern, i)
            if backref is None:
                i += 2
                continue
            unsafe, i = _consume_backref(pattern, backref.end(), stack)
            if unsafe:
                return True
        elif ch in ".[":
            end_tok = i + 1 if ch == "." else _skip_token(pattern, i)
            is_wildcard, i = ch == "." or pattern[i:end_tok] in _ALL_CHAR_CLASS_TOKENS, end_tok
            if not is_wildcard:
                prev_wildcard = False
                continue
            is_q, _, is_var, is_unb, next_i = _parse_quantifier(pattern, i)
            if is_q and is_unb:
                if prev_wildcard or unbounded_wildcards >= _MAX_UNBOUNDED_WILDCARDS:
                    return True
                prev_wildcard, unbounded_wildcards = True, unbounded_wildcards + 1
            else:
                prev_wildcard = False
            if is_q and stack and is_var:
                stack[-1] = (True, stack[-1][1])
            i = next_i if is_q else i
        elif ch == "(":
            i += 1
            if pattern.startswith("?#", i):
                close = pattern.find(")", i + 2)
                i = n if close == -1 else close + 1
            elif pattern.startswith("?P=", i):
                prev_wildcard = False
                close = pattern.find(")", i + 3)
                unsafe, i = _consume_backref(pattern, n if close == -1 else close + 1, stack)
                if unsafe:
                    return True
            else:
                prefix = _GROUP_PREFIX_RE.match(pattern, i)
                i = prefix.end() if prefix else i + (1 if i < n and pattern[i] == "?" else 0)
                stack.append((False, i))
        elif ch == ")":
            close_idx, i = i, i + 1
            has_var, body_start = stack.pop() if stack else (False, close_idx)
            is_q, is_rep, is_var, _, next_i = _parse_quantifier(pattern, i)
            ambiguous = has_var or ((is_rep or bool(stack)) and _has_overlapping_alternation(pattern[body_start:close_idx]))
            if is_q and is_rep and ambiguous:
                return True
            i = next_i if is_q else i
            if stack and (ambiguous or (is_q and is_var)):
                stack[-1] = (True, stack[-1][1])
        else:
            is_q, _, is_var, _, next_i = _parse_quantifier(pattern, i)
            if is_q and stack and is_var:
                stack[-1] = (True, stack[-1][1])
            if is_q:
                i = next_i
            else:
                prev_wildcard, i = False, i + 1
    return False


def validate_lorebook_regex_pattern(pattern: str) -> str:
    """Validate that a lorebook regex pattern is non-empty, bounded, compilable, and ReDoS-safe."""
    normalized = pattern.strip()
    if not normalized:
        raise ValueError("regex_pattern cannot be empty")
    if len(normalized) > MAX_LOREBOOK_REGEX_LENGTH:
        raise ValueError(f"regex_pattern cannot exceed {MAX_LOREBOOK_REGEX_LENGTH} characters")
    try:
        re.compile(normalized)
    except re.error as exc:
        raise ValueError(f"invalid regex_pattern: {exc}") from exc
    if has_unsafe_lorebook_regex(normalized):
        raise ValueError("regex_pattern contains nested quantifiers, overlapping repeating alternations, or repeated wildcards that risk ReDoS")
    return normalized


__all__ = ["MAX_LOREBOOK_REGEX_LENGTH", "has_unsafe_lorebook_regex", "validate_lorebook_regex_pattern"]
