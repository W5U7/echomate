from __future__ import annotations


class AppError(Exception):
    status_code: int = 500
    code: str = "APP_ERROR"

    def __init__(
        self,
        message: str = "Application error",
        *,
        code: str | None = None,
        details: object | None = None,
        status_code: int | None = None,
    ) -> None:
        self.message = message
        self.code = code or self.code
        self.details = details
        self.status_code = status_code or self.status_code
        super().__init__(message)


class NotFoundError(AppError):
    status_code = 404
    code = "NOT_FOUND"


class ValidationError(AppError):
    status_code = 422
    code = "VALIDATION_ERROR"


class UnauthorizedError(AppError):
    status_code = 401
    code = "UNAUTHORIZED"


class ForbiddenError(AppError):
    status_code = 403
    code = "FORBIDDEN"


class ConflictError(AppError):
    status_code = 409
    code = "CONFLICT"


class ExternalServiceError(AppError):
    status_code = 502
    code = "EXTERNAL_SERVICE_ERROR"


class TokenExpiredError(UnauthorizedError):
    code = "TOKEN_EXPIRED"
