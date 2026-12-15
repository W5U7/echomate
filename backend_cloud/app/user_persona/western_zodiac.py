from __future__ import annotations

from datetime import date

from app.user_persona.types import (
    ASTRO_SOURCE_COMPUTED,
    ASTRO_SYSTEM,
    UserAstroSnapshot,
    WesternSunSign,
    ZodiacElement,
)


_SUN_SIGN_LABELS: dict[WesternSunSign, str] = {
    WesternSunSign.ARIES: "白羊座",
    WesternSunSign.TAURUS: "金牛座",
    WesternSunSign.GEMINI: "双子座",
    WesternSunSign.CANCER: "巨蟹座",
    WesternSunSign.LEO: "狮子座",
    WesternSunSign.VIRGO: "处女座",
    WesternSunSign.LIBRA: "天秤座",
    WesternSunSign.SCORPIO: "天蝎座",
    WesternSunSign.SAGITTARIUS: "射手座",
    WesternSunSign.CAPRICORN: "摩羯座",
    WesternSunSign.AQUARIUS: "水瓶座",
    WesternSunSign.PISCES: "双鱼座",
}

_ELEMENT_LABELS: dict[ZodiacElement, str] = {
    ZodiacElement.FIRE: "火象",
    ZodiacElement.EARTH: "土象",
    ZodiacElement.AIR: "风象",
    ZodiacElement.WATER: "水象",
}

_SIGN_ELEMENTS: dict[WesternSunSign, ZodiacElement] = {
    WesternSunSign.ARIES: ZodiacElement.FIRE,
    WesternSunSign.TAURUS: ZodiacElement.EARTH,
    WesternSunSign.GEMINI: ZodiacElement.AIR,
    WesternSunSign.CANCER: ZodiacElement.WATER,
    WesternSunSign.LEO: ZodiacElement.FIRE,
    WesternSunSign.VIRGO: ZodiacElement.EARTH,
    WesternSunSign.LIBRA: ZodiacElement.AIR,
    WesternSunSign.SCORPIO: ZodiacElement.WATER,
    WesternSunSign.SAGITTARIUS: ZodiacElement.FIRE,
    WesternSunSign.CAPRICORN: ZodiacElement.EARTH,
    WesternSunSign.AQUARIUS: ZodiacElement.AIR,
    WesternSunSign.PISCES: ZodiacElement.WATER,
}

# 非跨年区间：start_key <= month*100+day <= end_key。摩羯座跨年，单独判断。
_SUN_SIGN_RANGES: tuple[tuple[int, int, WesternSunSign], ...] = (
    (120, 218, WesternSunSign.AQUARIUS),
    (219, 320, WesternSunSign.PISCES),
    (321, 419, WesternSunSign.ARIES),
    (420, 520, WesternSunSign.TAURUS),
    (521, 620, WesternSunSign.GEMINI),
    (621, 722, WesternSunSign.CANCER),
    (723, 822, WesternSunSign.LEO),
    (823, 922, WesternSunSign.VIRGO),
    (923, 1022, WesternSunSign.LIBRA),
    (1023, 1121, WesternSunSign.SCORPIO),
    (1122, 1221, WesternSunSign.SAGITTARIUS),
)


def month_day_key(value: date) -> int:
    """把月日收成可比较的整数，例如 7 月 12 日为 712。"""
    return value.month * 100 + value.day


def resolve_western_sun_sign(birthday: date) -> WesternSunSign:
    """按冻结的西方热带黄道固定日期表返回太阳星座。"""
    key = month_day_key(birthday)
    if key >= 1222 or key <= 119:
        return WesternSunSign.CAPRICORN
    for start, end, sign in _SUN_SIGN_RANGES:
        if start <= key <= end:
            return sign
    raise ValueError(f"unmapped western sun-sign key: {key}")


def element_of(sign: WesternSunSign) -> ZodiacElement:
    """由太阳星座得到唯一四象，不维护第二张会打架的日期表。"""
    return _SIGN_ELEMENTS[sign]


def resolve_user_astro(birthday: date | None) -> UserAstroSnapshot | None:
    """从生日推导只读星座快照；没有生日时返回 None。"""
    if birthday is None:
        return None
    sign = resolve_western_sun_sign(birthday)
    element = element_of(sign)
    return UserAstroSnapshot(
        system=ASTRO_SYSTEM,
        sun_sign=sign,
        sun_sign_label=_SUN_SIGN_LABELS[sign],
        element=element,
        element_label=_ELEMENT_LABELS[element],
        source=ASTRO_SOURCE_COMPUTED,
    )
