from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from typing import Final


_ONE_MILLION = Decimal("1000000")
_QUANT = Decimal("0.00000001")


@dataclass(frozen=True, slots=True)
class ModelRateCard:
    """Reference pricing in USD per 1,000,000 tokens."""

    input_per_m: Decimal
    cache_hit_input_per_m: Decimal
    output_per_m: Decimal


# Reference public list prices for estimation display only (actual billing follows provider).
_MODEL_PREFIX_RATES: Final[tuple[tuple[str, ModelRateCard], ...]] = (
    (
        "deepseek-reasoner",
        ModelRateCard(Decimal("0.55"), Decimal("0.14"), Decimal("2.19")),
    ),
    (
        "deepseek-v4",
        ModelRateCard(Decimal("0.27"), Decimal("0.07"), Decimal("1.10")),
    ),
    (
        "deepseek-chat",
        ModelRateCard(Decimal("0.27"), Decimal("0.07"), Decimal("1.10")),
    ),
    (
        "deepseek",
        ModelRateCard(Decimal("0.27"), Decimal("0.07"), Decimal("1.10")),
    ),
    (
        "qwen3-vl-flash",
        ModelRateCard(Decimal("0.15"), Decimal("0.04"), Decimal("0.60")),
    ),
    (
        "qwen-vl",
        ModelRateCard(Decimal("0.20"), Decimal("0.05"), Decimal("0.80")),
    ),
    (
        "qwen",
        ModelRateCard(Decimal("0.20"), Decimal("0.05"), Decimal("0.80")),
    ),
    (
        "gpt-4o-mini",
        ModelRateCard(Decimal("0.15"), Decimal("0.075"), Decimal("0.60")),
    ),
    (
        "gpt-4o",
        ModelRateCard(Decimal("2.50"), Decimal("1.25"), Decimal("10.00")),
    ),
    (
        "gpt-4.1-mini",
        ModelRateCard(Decimal("0.40"), Decimal("0.10"), Decimal("1.60")),
    ),
    (
        "gpt-4.1",
        ModelRateCard(Decimal("2.00"), Decimal("0.50"), Decimal("8.00")),
    ),
    (
        "claude-3-5-haiku",
        ModelRateCard(Decimal("0.80"), Decimal("0.08"), Decimal("4.00")),
    ),
    (
        "claude",
        ModelRateCard(Decimal("3.00"), Decimal("0.30"), Decimal("15.00")),
    ),
)

_FALLBACK_RATE = ModelRateCard(Decimal("0.30"), Decimal("0.08"), Decimal("1.20"))


def lookup_rate_card(model: str) -> ModelRateCard:
    normalized = (model or "").strip().lower()
    for prefix, card in _MODEL_PREFIX_RATES:
        if normalized.startswith(prefix):
            return card
    return _FALLBACK_RATE


def estimate_usage_cost_usd(
    *,
    model: str,
    input_tokens: int,
    output_tokens: int,
    cache_hit_tokens: int = 0,
) -> Decimal:
    safe_input = max(0, int(input_tokens))
    safe_output = max(0, int(output_tokens))
    safe_cache_hit = min(safe_input, max(0, int(cache_hit_tokens)))
    non_cached_input = max(0, safe_input - safe_cache_hit)

    card = lookup_rate_card(model)
    cost = (
        Decimal(non_cached_input) * card.input_per_m
        + Decimal(safe_cache_hit) * card.cache_hit_input_per_m
        + Decimal(safe_output) * card.output_per_m
    ) / _ONE_MILLION
    return cost.quantize(_QUANT, rounding=ROUND_HALF_UP)
