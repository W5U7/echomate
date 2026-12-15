from datetime import date

from app.core.auth_policy import birthday_policy_message


def test_birthday_policy_rejects_future_and_too_early_dates() -> None:
    today = date(2026, 8, 18)

    assert birthday_policy_message(date(2026, 8, 19), today=today) == "生日不能是未来日期"
    assert birthday_policy_message(date(1899, 12, 31), today=today) == "请填写有效生日"
    assert birthday_policy_message(date(1998, 7, 12), today=today) is None
