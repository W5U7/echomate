from __future__ import annotations

import re
from datetime import date

ACCOUNT_PATTERN_TEXT = r"^[A-Za-z0-9_-]{4,32}$"
ACCOUNT_PATTERN = re.compile(ACCOUNT_PATTERN_TEXT)
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 128
MAX_NICKNAME_LENGTH = 64
MAX_PASSWORD_RESET_QUESTION_LENGTH = 128
MAX_PASSWORD_RESET_ANSWER_LENGTH = 128
MIN_BIRTHDAY = date(1900, 1, 1)


def violates_password_policy(password: str) -> bool:
    return len(password) < MIN_PASSWORD_LENGTH or password.isdigit()


def birthday_policy_message(value: date, *, today: date | None = None) -> str | None:
    """校验生日是否在可接受范围内，通过则返回 None。"""
    current_day = today or date.today()
    if value > current_day:
        return "生日不能是未来日期"
    if value < MIN_BIRTHDAY:
        return "请填写有效生日"
    return None
