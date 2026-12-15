"""add user gender and birthday for registration profile

Revision ID: 018
Revises: 017
Create Date: 2026-08-18 10:28:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "018"
down_revision: Union[str, Sequence[str], None] = "017"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    user_gender_enum = postgresql.ENUM(
        "male",
        "female",
        "prefer_not_to_say",
        name="user_gender_enum",
        create_type=False,
    )
    user_gender_enum.create(op.get_bind(), checkfirst=True)
    op.add_column(
        "users",
        sa.Column("gender", user_gender_enum, nullable=True, comment="用户性别"),
    )
    op.add_column(
        "users",
        sa.Column("birthday", sa.Date(), nullable=True, comment="用户生日"),
    )


def downgrade() -> None:
    op.drop_column("users", "birthday")
    op.drop_column("users", "gender")
    postgresql.ENUM(name="user_gender_enum").drop(op.get_bind(), checkfirst=True)
