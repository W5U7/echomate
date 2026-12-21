from __future__ import annotations

import copy

import pytest
from pydantic import ValidationError

from app.schemas.character_model import (
    CharacterProfileUpsertRequest,
    CharacterUpdateRequest,
)
from app.character_config.public import default_reply_strategy_for_persist


def test_character_profile_rejects_explicit_null_configs() -> None:
    with pytest.raises(ValidationError):
        CharacterProfileUpsertRequest(reply_strategy=None)


def test_character_update_rejects_ambiguous_null_fields() -> None:
    with pytest.raises(ValidationError):
        CharacterUpdateRequest(name=None)

    with pytest.raises(ValidationError):
        CharacterUpdateRequest(profile=None)


def test_character_profile_accepts_exact_default_configs() -> None:
    profile = CharacterProfileUpsertRequest(
        reply_strategy=default_reply_strategy_for_persist(),
    )

    assert profile.reply_strategy is not None


def test_reply_strategy_rejects_noncanonical_preset_frequency() -> None:
    reply_strategy = copy.deepcopy(default_reply_strategy_for_persist())
    live2d = reply_strategy["live2d"]
    assert isinstance(live2d, dict)
    proactive_frequency = live2d["proactive_frequency"]
    assert isinstance(proactive_frequency, dict)
    proactive_frequency["mode"] = "low"
    proactive_frequency["interval_minutes"] = 30

    with pytest.raises(ValidationError):
        CharacterProfileUpsertRequest(reply_strategy=reply_strategy)
