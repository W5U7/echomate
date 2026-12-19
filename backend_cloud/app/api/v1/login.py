from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import error_response, success_response
from app.core.errors import AppError
from app.core.security import clear_auth_session
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.login_model import (
    AuthActionResponse,
    AuthSessionResponse,
    ChangePasswordRequest,
    LoginRequest,
    PasswordResetConfirmRequest,
    PasswordResetQuestionRequest,
    PasswordResetQuestionResponse,
    RegisterRequest,
    UpdatePasswordResetSecurityRequest,
    UpdateUserProfileRequest,
    UserMeResponse,
)
from app.schemas.common import ApiSuccessResponse
from app.services.auth_service import (
    AuthTokens,
    change_user_password,
    get_user_password_reset_question,
    issue_auth_session,
    login_user,
    refresh_auth_session,
    register_user,
    reset_user_password,
    revoke_auth_session,
    update_user_password_reset_security,
    update_user_profile,
)


router = APIRouter()

AUTH_TRANSPORT_HEADER = "x-echomate-auth-transport"
ACCESS_TOKEN_HEADER = "X-EchoMate-Access-Token"
REFRESH_TOKEN_HEADER = "X-EchoMate-Refresh-Token"


def _wants_bearer_transport(request: Request) -> bool:
    return request.headers.get(AUTH_TRANSPORT_HEADER, "").strip().lower() == "bearer"


def _attach_bearer_headers_if_requested(
    request: Request,
    response: Response,
    tokens: AuthTokens,
) -> None:
    if not _wants_bearer_transport(request):
        return
    response.headers[ACCESS_TOKEN_HEADER] = tokens.access_token
    response.headers[REFRESH_TOKEN_HEADER] = tokens.refresh_token
    response.headers["Cache-Control"] = "no-store"


def _extract_refresh_token(request: Request) -> str | None:
    header_token = request.headers.get(REFRESH_TOKEN_HEADER, "").strip()
    if header_token:
        return header_token
    cookie_token = request.cookies.get("refresh_token")
    return cookie_token or None


def _auth_session_response(user: User) -> AuthSessionResponse:
    return AuthSessionResponse(
        result="success",
        user=UserMeResponse.model_validate(user),
    )


@router.post("/auth/register", response_model=ApiSuccessResponse[AuthSessionResponse], summary="注册账号")
async def register_account(
    register_data: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_async_db),
):
    user = await register_user(
        db=db,
        account=register_data.account,
        password=register_data.password,
        confirm_password=register_data.confirm_password,
        password_reset_question=register_data.password_reset_question,
        password_reset_answer=register_data.password_reset_answer,
        nickname=register_data.nickname,
        gender=register_data.gender,
        birthday=register_data.birthday,
    )
    use_bearer = _wants_bearer_transport(request)
    tokens = await issue_auth_session(
        db=db,
        response=response,
        user=user,
        request=request,
        set_cookies=not use_bearer,
    )
    _attach_bearer_headers_if_requested(request, response, tokens)
    return success_response(_auth_session_response(user))


@router.post("/auth/login", response_model=ApiSuccessResponse[AuthSessionResponse], summary="登录")
async def login_for_access_token(
    login_data: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_async_db),
):
    user = await login_user(db=db, account=login_data.account, password=login_data.password)
    use_bearer = _wants_bearer_transport(request)
    tokens = await issue_auth_session(
        db=db,
        response=response,
        user=user,
        request=request,
        set_cookies=not use_bearer,
    )
    _attach_bearer_headers_if_requested(request, response, tokens)
    return success_response(_auth_session_response(user))


@router.post(
    "/auth/password-reset/question",
    response_model=ApiSuccessResponse[PasswordResetQuestionResponse],
    summary="查询密码找回密保问题",
)
async def read_password_reset_question(
    reset_data: PasswordResetQuestionRequest,
    db: AsyncSession = Depends(get_async_db),
):
    account, question = await get_user_password_reset_question(db=db, account=reset_data.account)
    return success_response(
        PasswordResetQuestionResponse(
            account=account,
            password_reset_question=question,
        ).model_dump()
    )


@router.post(
    "/auth/password-reset/confirm",
    response_model=ApiSuccessResponse[AuthActionResponse],
    summary="通过密保重置密码",
)
async def confirm_password_reset(
    reset_data: PasswordResetConfirmRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_async_db),
):
    await reset_user_password(
        db=db,
        account=reset_data.account,
        password_reset_answer=reset_data.password_reset_answer,
        new_password=reset_data.new_password,
        confirm_password=reset_data.confirm_password,
    )
    if not _wants_bearer_transport(request):
        clear_auth_session(response)
    return success_response(AuthActionResponse(result="success").model_dump())


@router.post("/auth/refresh", response_model=ApiSuccessResponse[AuthSessionResponse], summary="刷新token")
async def refresh_access_token(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_async_db),
):
    use_bearer = _wants_bearer_transport(request)
    try:
        refresh_token = _extract_refresh_token(request)
        user, tokens = await refresh_auth_session(
            db=db,
            response=response,
            refresh_token=refresh_token,
            request=request,
            set_cookies=not use_bearer,
        )
    except AppError as exc:
        error_resp = JSONResponse(
            status_code=exc.status_code,
            content=error_response(
                exc.message,
                code=exc.code,
                details=exc.details,
                trace_id=getattr(request.state, "trace_id", None),
            ),
        )
        if not use_bearer:
            clear_auth_session(error_resp)
        return error_resp

    _attach_bearer_headers_if_requested(request, response, tokens)
    return success_response(_auth_session_response(user))


@router.get("/me", response_model=ApiSuccessResponse[UserMeResponse], summary="获取当前账号信息")
async def read_user_me(
    current_user: User = Depends(get_current_user),
):
    return success_response(UserMeResponse.model_validate(current_user).model_dump())


@router.patch("/me", response_model=ApiSuccessResponse[UserMeResponse], summary="更新当前账号资料")
async def update_user_me(
    profile_data: UpdateUserProfileRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    profile_updates: dict[str, object] = {}
    if "gender" in profile_data.model_fields_set:
        profile_updates["gender"] = profile_data.gender
    if "birthday" in profile_data.model_fields_set:
        profile_updates["birthday"] = profile_data.birthday
    updated_user = await update_user_profile(
        db=db,
        user=current_user,
        nickname=profile_data.nickname,
        **profile_updates,
    )
    return success_response(UserMeResponse.model_validate(updated_user).model_dump())


@router.post("/auth/change-password", response_model=ApiSuccessResponse[AuthActionResponse], summary="修改密码")
async def change_password(
    password_data: ChangePasswordRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    await change_user_password(
        db=db,
        user=current_user,
        current_password=password_data.current_password,
        new_password=password_data.new_password,
        confirm_password=password_data.confirm_password,
    )
    if not _wants_bearer_transport(request):
        clear_auth_session(response)
    return success_response(AuthActionResponse(result="success").model_dump())


@router.patch(
    "/auth/password-reset/security",
    response_model=ApiSuccessResponse[AuthActionResponse],
    summary="设置密码找回密保",
)
async def update_password_reset_security(
    security_data: UpdatePasswordResetSecurityRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    await update_user_password_reset_security(
        db=db,
        user=current_user,
        current_password=security_data.current_password,
        password_reset_question=security_data.password_reset_question,
        password_reset_answer=security_data.password_reset_answer,
    )
    return success_response(AuthActionResponse(result="success").model_dump())


@router.post("/auth/logout", response_model=ApiSuccessResponse[AuthActionResponse], summary="退出登录")
async def logout(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_async_db),
):
    await revoke_auth_session(db=db, refresh_token=_extract_refresh_token(request))
    if not _wants_bearer_transport(request):
        clear_auth_session(response)
    return success_response(AuthActionResponse(result="success").model_dump())
