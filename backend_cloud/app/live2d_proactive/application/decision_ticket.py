"""Short-lived signed authorization for a preflight-approved proactive attempt."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from jose import JWTError, jwt

from app.core.config import settings


DECISION_TICKET_TTL_SECONDS = 5 * 60
_TICKET_ALGORITHM = "HS256"
_TICKET_PURPOSE = "live2d_proactive_preflight"


def issue_decision_ticket(
    *,
    user_id: int,
    character_id: int,
    candidate_id: str,
    now: datetime | None = None,
) -> str:
    issued_at = now or datetime.now(timezone.utc)
    expires_at = issued_at + timedelta(seconds=DECISION_TICKET_TTL_SECONDS)
    return jwt.encode(
        {
            "purpose": _TICKET_PURPOSE,
            "sub": str(user_id),
            "character_id": character_id,
            "candidate_id": candidate_id,
            "iat": int(issued_at.timestamp()),
            "exp": int(expires_at.timestamp()),
        },
        settings.SECRET_KEY,
        algorithm=_TICKET_ALGORITHM,
    )


def validate_decision_ticket(
    ticket: str,
    *,
    user_id: int,
    character_id: int,
    candidate_id: str,
    now: datetime | None = None,
) -> bool:
    try:
        payload = jwt.decode(
            ticket,
            settings.SECRET_KEY,
            algorithms=[_TICKET_ALGORITHM],
            options={"verify_exp": False},
        )
    except JWTError:
        return False

    checked_at = now or datetime.now(timezone.utc)
    expires_at = payload.get("exp")
    return (
        payload.get("purpose") == _TICKET_PURPOSE
        and payload.get("sub") == str(user_id)
        and payload.get("character_id") == character_id
        and payload.get("candidate_id") == candidate_id
        and isinstance(expires_at, int)
        and expires_at > int(checked_at.timestamp())
    )


__all__ = [
    "DECISION_TICKET_TTL_SECONDS",
    "issue_decision_ticket",
    "validate_decision_ticket",
]
