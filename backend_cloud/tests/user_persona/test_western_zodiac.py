from __future__ import annotations

from datetime import date

import pytest

from app.user_persona.public import (
    UserAstroSnapshot,
    WesternSunSign,
    ZodiacElement,
    resolve_user_astro,
)
from app.user_persona.western_zodiac import element_of, resolve_western_sun_sign


@pytest.mark.parametrize(
    ("birthday", "sun_sign", "element"),
    [
        (date(1998, 1, 19), WesternSunSign.CAPRICORN, ZodiacElement.EARTH),
        (date(1998, 1, 20), WesternSunSign.AQUARIUS, ZodiacElement.AIR),
        (date(1998, 2, 18), WesternSunSign.AQUARIUS, ZodiacElement.AIR),
        (date(1998, 2, 19), WesternSunSign.PISCES, ZodiacElement.WATER),
        (date(2024, 2, 29), WesternSunSign.PISCES, ZodiacElement.WATER),
        (date(1998, 3, 20), WesternSunSign.PISCES, ZodiacElement.WATER),
        (date(1998, 3, 21), WesternSunSign.ARIES, ZodiacElement.FIRE),
        (date(1998, 4, 19), WesternSunSign.ARIES, ZodiacElement.FIRE),
        (date(1998, 4, 20), WesternSunSign.TAURUS, ZodiacElement.EARTH),
        (date(1998, 5, 20), WesternSunSign.TAURUS, ZodiacElement.EARTH),
        (date(1998, 5, 21), WesternSunSign.GEMINI, ZodiacElement.AIR),
        (date(1998, 6, 20), WesternSunSign.GEMINI, ZodiacElement.AIR),
        (date(1998, 6, 21), WesternSunSign.CANCER, ZodiacElement.WATER),
        (date(1998, 7, 12), WesternSunSign.CANCER, ZodiacElement.WATER),
        (date(1998, 7, 22), WesternSunSign.CANCER, ZodiacElement.WATER),
        (date(1998, 7, 23), WesternSunSign.LEO, ZodiacElement.FIRE),
        (date(1998, 8, 22), WesternSunSign.LEO, ZodiacElement.FIRE),
        (date(1998, 8, 23), WesternSunSign.VIRGO, ZodiacElement.EARTH),
        (date(1998, 9, 22), WesternSunSign.VIRGO, ZodiacElement.EARTH),
        (date(1998, 9, 23), WesternSunSign.LIBRA, ZodiacElement.AIR),
        (date(1998, 10, 22), WesternSunSign.LIBRA, ZodiacElement.AIR),
        (date(1998, 10, 23), WesternSunSign.SCORPIO, ZodiacElement.WATER),
        (date(1998, 11, 21), WesternSunSign.SCORPIO, ZodiacElement.WATER),
        (date(1998, 11, 22), WesternSunSign.SAGITTARIUS, ZodiacElement.FIRE),
        (date(1998, 12, 21), WesternSunSign.SAGITTARIUS, ZodiacElement.FIRE),
        (date(1998, 12, 22), WesternSunSign.CAPRICORN, ZodiacElement.EARTH),
        (date(1998, 12, 31), WesternSunSign.CAPRICORN, ZodiacElement.EARTH),
        (date(1998, 1, 1), WesternSunSign.CAPRICORN, ZodiacElement.EARTH),
    ],
)
def test_resolve_user_astro_uses_frozen_tropical_boundaries(
    birthday: date,
    sun_sign: WesternSunSign,
    element: ZodiacElement,
) -> None:
    snapshot = resolve_user_astro(birthday)

    assert snapshot is not None
    assert snapshot.system == "tropical_western"
    assert snapshot.source == "computed_from_birthday"
    assert snapshot.sun_sign == sun_sign
    assert snapshot.element == element
    assert snapshot.element == element_of(snapshot.sun_sign)
    assert resolve_western_sun_sign(birthday) == sun_sign


def test_resolve_user_astro_returns_none_without_birthday() -> None:
    assert resolve_user_astro(None) is None


def test_resolve_user_astro_example_birthday_is_cancer() -> None:
    snapshot = resolve_user_astro(date(1998, 7, 12))

    assert snapshot == UserAstroSnapshot(
        system="tropical_western",
        sun_sign=WesternSunSign.CANCER,
        sun_sign_label="巨蟹座",
        element=ZodiacElement.WATER,
        element_label="水象",
        source="computed_from_birthday",
    )


@pytest.mark.parametrize(
    ("sign", "element"),
    [
        (WesternSunSign.ARIES, ZodiacElement.FIRE),
        (WesternSunSign.LEO, ZodiacElement.FIRE),
        (WesternSunSign.SAGITTARIUS, ZodiacElement.FIRE),
        (WesternSunSign.TAURUS, ZodiacElement.EARTH),
        (WesternSunSign.VIRGO, ZodiacElement.EARTH),
        (WesternSunSign.CAPRICORN, ZodiacElement.EARTH),
        (WesternSunSign.GEMINI, ZodiacElement.AIR),
        (WesternSunSign.LIBRA, ZodiacElement.AIR),
        (WesternSunSign.AQUARIUS, ZodiacElement.AIR),
        (WesternSunSign.CANCER, ZodiacElement.WATER),
        (WesternSunSign.SCORPIO, ZodiacElement.WATER),
        (WesternSunSign.PISCES, ZodiacElement.WATER),
    ],
)
def test_element_of_maps_each_sun_sign(sign: WesternSunSign, element: ZodiacElement) -> None:
    assert element_of(sign) == element
