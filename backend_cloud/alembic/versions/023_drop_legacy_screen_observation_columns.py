"""drop legacy unused screen observation columns

Revision ID: 023
Revises: 022
Create Date: 2026-12-17 00:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "023"
down_revision: Union[str, Sequence[str], None] = "022"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    table = "screen_observation_debug_records"
    for constraint in (
        "ck_screen_observation_debug_records_ck_screen_observation_debug_reuse_counts",
        "ck_screen_observation_debug_records_ck_screen_observation_debug_anchor_changed_pixel_ratio",
        "ck_screen_observation_debug_records_ck_screen_observation_debug_anchor_hash_similarity",
    ):
        op.drop_constraint(op.f(constraint), table, type_="check")

    for column in (
        "analysis_expires_at",
        "analysis_token",
        "semantic_reuse_count",
        "similar_streak",
        "anchor_changed_pixel_ratio",
        "anchor_hash_similarity",
        "provider_reference_observation_id",
        "comparison_anchor_observation_id",
        "semantic_anchor_observation_id",
        "exact_fingerprint",
        "file_url",
    ):
        op.drop_column(table, column)


def downgrade() -> None:
    table = "screen_observation_debug_records"
    op.add_column(
        table,
        sa.Column(
            "file_url",
            sa.String(length=512),
            nullable=False,
            server_default=sa.text("''"),
            comment="截图访问路径",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "exact_fingerprint",
            sa.String(length=128),
            nullable=True,
            comment="版本化 canonical RGB HMAC 精确指纹",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "semantic_anchor_observation_id",
            sa.String(length=64),
            nullable=True,
            comment="最近一次真实视觉分析成功的语义锚点 observation_id",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "comparison_anchor_observation_id",
            sa.String(length=64),
            nullable=True,
            comment="本次 anchor_* 指标基于的旧锚点 observation_id",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "provider_reference_observation_id",
            sa.String(length=64),
            nullable=True,
            comment="本次视觉模型实际使用的图片或摘要参考 observation_id",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "anchor_hash_similarity",
            sa.Float(),
            nullable=True,
            comment="当前图与语义锚点的 dHash 汉明相似度",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "anchor_changed_pixel_ratio",
            sa.Float(),
            nullable=True,
            comment="当前图与语义锚点超过像素差阈值的比例",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "similar_streak",
            sa.Integer(),
            nullable=False,
            server_default="0",
            comment="连续 unchanged/minor 的观察次数",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "semantic_reuse_count",
            sa.Integer(),
            nullable=False,
            server_default="0",
            comment="自最近语义锚点以来的本地复用次数",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "analysis_token",
            sa.String(length=64),
            nullable=True,
            comment="当前视觉分析执行权 fencing token",
        ),
    )
    op.add_column(
        table,
        sa.Column(
            "analysis_expires_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="当前视觉分析执行权过期时间",
        ),
    )
    op.create_check_constraint(
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_anchor_hash_similarity"),
        table,
        "anchor_hash_similarity IS NULL OR (anchor_hash_similarity >= 0 AND anchor_hash_similarity <= 1)",
    )
    op.create_check_constraint(
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_anchor_changed_pixel_ratio"),
        table,
        "anchor_changed_pixel_ratio IS NULL OR (anchor_changed_pixel_ratio >= 0 AND anchor_changed_pixel_ratio <= 1)",
    )
    op.create_check_constraint(
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_reuse_counts"),
        table,
        "similar_streak >= 0 AND semantic_reuse_count >= 0",
    )
