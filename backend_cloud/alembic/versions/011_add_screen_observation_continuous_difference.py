"""add screen observation continuous difference metadata

Revision ID: 011
Revises: 010
Create Date: 2026-08-13 01:30:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "011"
down_revision: Union[str, Sequence[str], None] = "010"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    table = "screen_observation_debug_records"
    op.add_column(
        table,
        sa.Column("exact_fingerprint", sa.String(length=128), nullable=True, comment="版本化 canonical RGB HMAC 精确指纹"),
    )
    op.add_column(
        table,
        sa.Column("perceptual_fingerprint", sa.String(length=96), nullable=True, comment="版本化 dHash256 感知指纹"),
    )
    op.add_column(
        table,
        sa.Column("reference_observation_id", sa.String(length=64), nullable=True, comment="本次比较固定引用的直接前驱 observation_id"),
    )
    op.add_column(
        table,
        sa.Column("semantic_anchor_observation_id", sa.String(length=64), nullable=True, comment="最近一次真实视觉分析成功的语义锚点 observation_id"),
    )
    op.add_column(
        table,
        sa.Column("comparison_anchor_observation_id", sa.String(length=64), nullable=True, comment="本次 anchor_* 指标基于的旧锚点 observation_id"),
    )
    op.add_column(
        table,
        sa.Column("provider_reference_observation_id", sa.String(length=64), nullable=True, comment="本次视觉模型实际使用的图片或摘要参考 observation_id"),
    )
    op.add_column(table, sa.Column("hash_similarity", sa.Float(), nullable=True, comment="当前图与直接前驱的 dHash 汉明相似度"))
    op.add_column(table, sa.Column("changed_pixel_ratio", sa.Float(), nullable=True, comment="当前图与直接前驱超过像素差阈值的比例"))
    op.add_column(table, sa.Column("anchor_hash_similarity", sa.Float(), nullable=True, comment="当前图与语义锚点的 dHash 汉明相似度"))
    op.add_column(table, sa.Column("anchor_changed_pixel_ratio", sa.Float(), nullable=True, comment="当前图与语义锚点超过像素差阈值的比例"))
    op.add_column(table, sa.Column("change_level", sa.String(length=16), nullable=True, comment="最终变化等级 initial/unchanged/minor/major"))
    op.add_column(
        table,
        sa.Column("similar_streak", sa.Integer(), nullable=False, server_default=sa.text("0"), comment="连续 unchanged/minor 的观察次数"),
    )
    op.add_column(
        table,
        sa.Column("semantic_reuse_count", sa.Integer(), nullable=False, server_default=sa.text("0"), comment="自最近语义锚点以来的本地复用次数"),
    )
    op.add_column(
        table,
        sa.Column("analysis_mode", sa.String(length=24), nullable=True, comment="分析模式 initial/reused/dual/semantic_fallback/semantic_refresh"),
    )
    op.add_column(table, sa.Column("change_summary", sa.Text(), nullable=True, comment="相对 provider reference 的可观察变化摘要"))
    op.create_check_constraint(
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_hash_similarity"),
        table,
        "hash_similarity IS NULL OR (hash_similarity >= 0 AND hash_similarity <= 1)",
    )
    op.create_check_constraint(
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_changed_pixel_ratio"),
        table,
        "changed_pixel_ratio IS NULL OR (changed_pixel_ratio >= 0 AND changed_pixel_ratio <= 1)",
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
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_change_level"),
        table,
        "change_level IS NULL OR change_level IN ('initial', 'unchanged', 'minor', 'major')",
    )
    op.create_check_constraint(
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_reuse_counts"),
        table,
        "similar_streak >= 0 AND semantic_reuse_count >= 0",
    )


def downgrade() -> None:
    table = "screen_observation_debug_records"
    for constraint in (
        "ck_screen_observation_debug_records_ck_screen_observation_debug_reuse_counts",
        "ck_screen_observation_debug_records_ck_screen_observation_debug_change_level",
        "ck_screen_observation_debug_records_ck_screen_observation_debug_anchor_changed_pixel_ratio",
        "ck_screen_observation_debug_records_ck_screen_observation_debug_anchor_hash_similarity",
        "ck_screen_observation_debug_records_ck_screen_observation_debug_changed_pixel_ratio",
        "ck_screen_observation_debug_records_ck_screen_observation_debug_hash_similarity",
    ):
        op.drop_constraint(op.f(constraint), table, type_="check")
    for column in (
        "change_summary",
        "analysis_mode",
        "semantic_reuse_count",
        "similar_streak",
        "change_level",
        "anchor_changed_pixel_ratio",
        "anchor_hash_similarity",
        "changed_pixel_ratio",
        "hash_similarity",
        "provider_reference_observation_id",
        "comparison_anchor_observation_id",
        "semantic_anchor_observation_id",
        "reference_observation_id",
        "perceptual_fingerprint",
        "exact_fingerprint",
    ):
        op.drop_column(table, column)
