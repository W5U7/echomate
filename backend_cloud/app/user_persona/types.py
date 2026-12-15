from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Literal


ASTRO_SYSTEM = "tropical_western"
ASTRO_SOURCE_COMPUTED = "computed_from_birthday"


class WesternSunSign(StrEnum):
    ARIES = "aries"
    TAURUS = "taurus"
    GEMINI = "gemini"
    CANCER = "cancer"
    LEO = "leo"
    VIRGO = "virgo"
    LIBRA = "libra"
    SCORPIO = "scorpio"
    SAGITTARIUS = "sagittarius"
    CAPRICORN = "capricorn"
    AQUARIUS = "aquarius"
    PISCES = "pisces"


class ZodiacElement(StrEnum):
    FIRE = "fire"
    EARTH = "earth"
    AIR = "air"
    WATER = "water"


@dataclass(frozen=True, slots=True)
class UserAstroSnapshot:
    """由生日规则推导出的只读星座快照，不落库。"""

    system: Literal["tropical_western"]
    sun_sign: WesternSunSign
    sun_sign_label: str
    element: ZodiacElement
    element_label: str
    source: Literal["computed_from_birthday"]
