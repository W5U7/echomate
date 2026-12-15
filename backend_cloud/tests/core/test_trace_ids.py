from __future__ import annotations

from uuid import UUID

import pytest

from app.core.trace_ids import TRACE_ID_MAX_LENGTH, normalize_trace_id


def test_normalize_trace_id_trims_and_truncates() -> None:
    value = f"  {'x' * (TRACE_ID_MAX_LENGTH + 10)}  "

    result = normalize_trace_id(value)

    assert result == "x" * TRACE_ID_MAX_LENGTH


@pytest.mark.parametrize("value", (None, "", "   ", 123, object()))
def test_normalize_trace_id_generates_uuid_for_missing_values(
    value: object,
) -> None:
    result = normalize_trace_id(value)

    assert str(UUID(result)) == result
