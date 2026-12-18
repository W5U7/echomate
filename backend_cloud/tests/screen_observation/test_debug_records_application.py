from __future__ import annotations

import pytest

from app.core.errors import ValidationError
from app.screen_observation.application.validation import validate_capture_session_id


CAPTURE_SESSION_ID = "11111111-1111-4111-8111-111111111111"


def test_capture_session_id_is_normalized_to_a_canonical_uuid() -> None:
    assert validate_capture_session_id(" 11111111111141118111111111111111 ") == CAPTURE_SESSION_ID
    assert validate_capture_session_id(None) is None

    with pytest.raises(ValidationError) as exc_info:
        validate_capture_session_id("capture-session-1")
    assert exc_info.value.code == "SCREEN_OBSERVATION_CAPTURE_SESSION_INVALID"
