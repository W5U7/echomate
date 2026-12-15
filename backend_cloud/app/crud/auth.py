from datetime import date

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.models.auth import User
from app.models.enums import UserGender


async def get_user_by_account(db: AsyncSession, account: str) -> User | None:
    stmt = select(User).where(User.account == account)
    result = await db.execute(stmt)
    return result.scalars().first()


async def get_user_birthday_by_id(db: AsyncSession, user_id: int) -> date | None:
    """读取账号生日，供运行时推导星座；用户不存在或未填时返回 None。"""
    stmt = select(User.birthday).where(User.id == user_id)
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def create_user(
    db: AsyncSession,
    *,
    account: str,
    password_hash: str,
    password_reset_question: str,
    password_reset_answer_hash: str,
    nickname: str,
    gender: UserGender,
    birthday: date,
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
