from datetime import date

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.models.auth import User
from app.models.enums import UserGender


async def get_user_by_account(db: AsyncSession, account: str) -> User | None:
    stmt = select(User).where(User.account == account)
    result = await db.execute(stmt)
    return result.scalars().first()


async def create_user(
    db: AsyncSession,
    *,
    account: str,
    password_hash: str,
    password_reset_question: str,
    password_reset_answer_hash: str,
    nickname: str,
    gender: UserGender | None = None,
    birthday: date | None = None,
) -> User:
    user = User(
        account=account,
        password_hash=password_hash,
        password_reset_question=password_reset_question,
        password_reset_answer_hash=password_reset_answer_hash,
        nickname=nickname,
        gender=gender,
        birthday=birthday,
    )
    db.add(user)
    await db.flush()
    await db.refresh(user)
    return user
