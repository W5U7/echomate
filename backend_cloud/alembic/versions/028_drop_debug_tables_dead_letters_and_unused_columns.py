"""drop debug tables, message_dead_letters, and write-only columns

Revision ID: 028
Revises: 027
Create Date: 2026-12-19 23:45:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "028"
down_revision: Union[str, Sequence[str], None] = "027"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Drop developer observability debug tables (ARCH-01)
    op.drop_table("prompt_assembly_reports")
    op.drop_table("llm_raw_outputs")
    op.drop_table("screen_observation_debug_records")

    # 2. Drop write-only message_dead_letters table and enum (DB-01)
    op.drop_table("message_dead_letters")
    op.execute("DROP TYPE IF EXISTS message_dead_letter_status_enum")

    # 3. Drop write-only columns & single-state status enum on merge_history (DB-05)
    op.drop_index("idx_merge_history_uncompressed_turn", table_name="merge_history")
    op.drop_column("merge_history", "request_ids")
    op.drop_column("merge_history", "trace_id")
    op.drop_column("merge_history", "source")
    op.drop_column("merge_history", "status")
    op.execute("DROP TYPE IF EXISTS merge_history_status_enum")
    op.create_index(
        "idx_merge_history_uncompressed_turn",
        "merge_history",
        ["conversation_id", sa.text("turn_index DESC")],
        postgresql_where=sa.text("compressed_at IS NULL"),
    )

    # 4. Drop unused RBAC & session audit columns (DB-03)
    op.drop_column("users", "role_type")
    op.drop_column("user_sessions", "user_agent")
    op.drop_column("user_sessions", "ip_address")
    op.drop_column("user_sessions", "last_used_at")

    # 5. Drop write-only / BI-only columns on llm_usage_ledger (DB-02 / ARCH-03)
    op.drop_column("llm_usage_ledger", "slot")
    op.drop_column("llm_usage_ledger", "provider_name")
    op.drop_column("llm_usage_ledger", "trace_id")
    op.drop_column("llm_usage_ledger", "cache_miss_tokens")
    op.drop_column("llm_usage_ledger", "estimated_cost_usd")
    op.drop_column("llm_usage_ledger", "latency_ms")

    # 6. Drop write-only covered_message_ids on conversation_summaries (DB-06)
    op.drop_column("conversation_summaries", "covered_message_ids")


def downgrade() -> None:
    # 6. Restore conversation_summaries.covered_message_ids
    op.add_column(
        "conversation_summaries",
        sa.Column(
            "covered_message_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
            comment="摘要覆盖的消息 ID 列表",
        ),
    )
    op.alter_column("conversation_summaries", "covered_message_ids", server_default=None)

    # 5. Restore llm_usage_ledger columns
    op.add_column(
        "llm_usage_ledger",
        sa.Column("latency_ms", sa.Integer(), nullable=True, comment="本次模型调用耗时（毫秒）"),
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "estimated_cost_usd",
            sa.Numeric(precision=14, scale=8),
            server_default=sa.text("0"),
            nullable=False,
            comment="按公开参考费率估算的美元成本",
        ),
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "cache_miss_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="提示词缓存未命中 Token 数",
        ),
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column("trace_id", sa.String(length=64), nullable=True, comment="关联链路追踪 ID"),
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "provider_name",
            sa.String(length=64),
            server_default=sa.text("'custom'"),
            nullable=False,
            comment="实际执行的服务商标识",
        ),
    )
    op.alter_column("llm_usage_ledger", "provider_name", server_default=None)
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "slot",
            sa.String(length=32),
            server_default=sa.text("'text_primary'"),
            nullable=False,
            comment="路由槽位标识（text_primary / vision_observation）",
        ),
    )
    op.alter_column("llm_usage_ledger", "slot", server_default=None)

    # 4. Restore users.role_type & user_sessions audit columns
    op.add_column(
        "user_sessions",
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True, comment="最近一次刷新时间"),
    )
    op.add_column(
        "user_sessions",
        sa.Column("ip_address", sa.String(length=64), nullable=True, comment="最近一次认证 IP"),
    )
    op.add_column(
        "user_sessions",
        sa.Column("user_agent", sa.String(length=512), nullable=True, comment="登录设备 User-Agent"),
    )
    op.add_column(
        "users",
        sa.Column(
            "role_type",
            sa.String(length=32),
            server_default=sa.text("'user'"),
            nullable=False,
            comment="用户角色类型",
        ),
    )

    # 3. Restore merge_history columns & status enum
    op.drop_index("idx_merge_history_uncompressed_turn", table_name="merge_history")
    merge_history_status_enum = postgresql.ENUM(
        "queued",
        "processing",
        "completed",
        "failed",
        name="merge_history_status_enum",
        create_type=False,
    )
    merge_history_status_enum.create(op.get_bind(), checkfirst=True)
    op.add_column(
        "merge_history",
        sa.Column(
            "status",
            merge_history_status_enum,
            server_default=sa.text("'completed'"),
            nullable=False,
            comment="合并轮次处理状态",
        ),
    )
    op.add_column(
        "merge_history",
        sa.Column(
            "source",
            sa.String(length=64),
            server_default="user_message",
            nullable=False,
            comment="消息来源",
        ),
    )
    op.add_column(
        "merge_history",
        sa.Column("trace_id", sa.String(length=64), nullable=True, comment="链路追踪 ID"),
    )
    op.add_column(
        "merge_history",
        sa.Column(
            "request_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
            comment="关联请求 ID 列表",
        ),
    )
    op.alter_column("merge_history", "request_ids", server_default=None)
    op.create_index(
        "idx_merge_history_uncompressed_turn",
        "merge_history",
        ["conversation_id", sa.text("turn_index DESC")],
        postgresql_where=sa.text("status = 'completed' AND compressed_at IS NULL"),
    )

    # 2. Restore message_dead_letters table & enum
    dead_letter_status_enum = postgresql.ENUM(
        "pending",
        "handled",
        "retried",
        name="message_dead_letter_status_enum",
        create_type=False,
    )
    dead_letter_status_enum.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "message_dead_letters",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False, comment="死信主键 ID"),
        sa.Column("user_id", sa.BigInteger(), nullable=False, comment="用户 ID"),
        sa.Column("character_id", sa.BigInteger(), nullable=False, comment="角色 ID"),
        sa.Column("conversation_id", sa.BigInteger(), nullable=False, comment="会话 ID"),
        sa.Column("request_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="关联请求 ID 列表"),
        sa.Column("source_user_message_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="来源用户消息 ID 列表"),
        sa.Column("merged_text", sa.Text(), nullable=False, comment="失败时的合并用户输入"),
        sa.Column("trace_id", sa.Text(), nullable=True, comment="链路追踪 ID"),
        sa.Column("retry_count", sa.Integer(), server_default=sa.text("0"), nullable=False, comment="已重试次数"),
        sa.Column("error_message", sa.Text(), nullable=False, comment="失败错误信息"),
        sa.Column("status", dead_letter_status_enum, server_default=sa.text("'pending'"), nullable=False, comment="死信处理状态"),
        sa.Column("failed_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False, comment="失败时间"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False, comment="创建时间"),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False, comment="更新时间"),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], name=op.f("fk_message_dead_letters_character_id_characters"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], name=op.f("fk_message_dead_letters_conversation_id_conversations"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_message_dead_letters_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_message_dead_letters")),
        comment="消息处理失败死信表",
    )
    op.create_index("idx_message_dead_letters_conversation_id", "message_dead_letters", ["conversation_id"], unique=False)
    op.create_index("idx_message_dead_letters_character_id", "message_dead_letters", ["character_id"], unique=False)
    op.create_index("idx_message_dead_letters_user_id", "message_dead_letters", ["user_id"], unique=False)
    op.create_index("idx_message_dead_letters_status", "message_dead_letters", ["status"], unique=False)
    op.create_index("idx_message_dead_letters_failed_at", "message_dead_letters", ["failed_at"], unique=False)

    # 1. Restore debug tables
    op.create_table(
        "screen_observation_debug_records",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False, comment="调试记录主键 ID"),
        sa.Column("observation_id", sa.String(length=64), nullable=False, comment="屏幕观察截图 ID"),
        sa.Column("capture_session_id", sa.String(length=64), nullable=True, comment="桌宠本次运行期间的连续捕获会话 ID"),
        sa.Column("trace_id", sa.String(length=64), nullable=True, comment="分析请求链路追踪 ID"),
        sa.Column("user_id", sa.BigInteger(), nullable=False, comment="用户 ID"),
        sa.Column("character_id", sa.BigInteger(), nullable=False, comment="角色 ID"),
        sa.Column("conversation_id", sa.BigInteger(), nullable=False, comment="会话 ID"),
        sa.Column("content_type", sa.String(length=64), nullable=False, comment="截图 MIME 类型"),
        sa.Column("size", sa.BigInteger(), nullable=False, comment="截图字节数"),
        sa.Column("width", sa.Integer(), nullable=True, comment="截图宽度"),
        sa.Column("height", sa.Integer(), nullable=True, comment="截图高度"),
        sa.Column("source_name", sa.String(length=120), nullable=True, comment="截图来源屏幕名称"),
        sa.Column("app_name", sa.String(length=120), nullable=True, comment="截图所属应用名称"),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False, comment="截图捕获时间"),
        sa.Column("model_name", sa.String(length=128), nullable=False, comment="视觉理解模型名称"),
        sa.Column("base_url", sa.String(length=255), nullable=False, comment="视觉模型 OpenAI 兼容接口地址"),
        sa.Column("request_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="脱敏后的视觉模型请求 JSON"),
        sa.Column("response_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="视觉模型响应 JSON"),
        sa.Column("raw_text", sa.Text(), nullable=False, comment="视觉模型原始文本输出"),
        sa.Column("parsed_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True, comment="解析后的视觉模型 JSON"),
        sa.Column("summary", sa.Text(), nullable=True, comment="截图摘要"),
        sa.Column("activity", sa.String(length=64), nullable=True, comment="活动标签"),
        sa.Column("confidence", sa.Integer(), nullable=True, comment="置信度 0-100"),
        sa.Column("reference_observation_id", sa.String(length=64), nullable=True, comment="本次比较固定引用的直接前驱 observation_id"),
        sa.Column("hash_similarity", sa.Float(), nullable=True, comment="当前图与直接前驱的 dHash 汉明相似度"),
        sa.Column("changed_pixel_ratio", sa.Float(), nullable=True, comment="当前图与直接前驱超过像素差阈值的比例"),
        sa.Column("change_level", sa.String(length=16), nullable=True, comment="最终变化等级 initial/unchanged/minor/major"),
        sa.Column("analysis_mode", sa.String(length=24), nullable=True, comment="分析模式 initial/reused/dual/semantic_fallback/semantic_refresh"),
        sa.Column("action", sa.String(length=24), nullable=True, comment="VLM-First 决策动作 silent/react_only/bubble_comment"),
        sa.Column("visual_evidence", sa.Text(), nullable=True, comment="支撑本次评论的关键视觉证据"),
        sa.Column("max_block_changed_ratio", sa.Float(), nullable=True, comment="端侧 8x6 网格最大局部突变比例"),
        sa.Column("local_suppressed_count", sa.Integer(), server_default="0", nullable=False, comment="本次上传前客户端本地拦截的连续静默次数"),
        sa.Column("compact_text", sa.String(length=64), nullable=True, comment="紧凑模式桌宠气泡文案"),
        sa.Column("topic_tag", sa.String(length=64), nullable=True, comment="本次屏幕观察主题标签"),
        sa.Column("app_category", sa.String(length=64), nullable=True, comment="本次屏幕观察应用类别"),
        sa.Column("status", sa.String(length=32), nullable=False, comment="分析状态"),
        sa.Column("error_code", sa.String(length=64), nullable=True, comment="错误码"),
        sa.Column("error_message", sa.Text(), nullable=True, comment="错误信息"),
        sa.Column("latency_ms", sa.Integer(), nullable=True, comment="视觉分析耗时毫秒"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False, comment="创建时间"),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False, comment="更新时间"),
        sa.CheckConstraint("hash_similarity IS NULL OR (hash_similarity >= 0 AND hash_similarity <= 1)", name="ck_screen_observation_debug_hash_similarity"),
        sa.CheckConstraint("changed_pixel_ratio IS NULL OR (changed_pixel_ratio >= 0 AND changed_pixel_ratio <= 1)", name="ck_screen_observation_debug_changed_pixel_ratio"),
        sa.CheckConstraint("change_level IS NULL OR change_level IN ('initial', 'unchanged', 'minor', 'major')", name="ck_screen_observation_debug_change_level"),
        sa.CheckConstraint("action IS NULL OR action IN ('silent', 'react_only', 'bubble_comment')", name="ck_screen_observation_debug_action"),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], name=op.f("fk_screen_observation_debug_records_character_id_characters"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], name=op.f("fk_screen_observation_debug_records_conversation_id_conversations"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_screen_observation_debug_records_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_screen_observation_debug_records")),
        comment="屏幕观察视觉理解调试记录表",
    )
    op.create_index("uq_screen_observation_debug_observation_id", "screen_observation_debug_records", ["observation_id"], unique=True)
    op.create_index("idx_screen_observation_debug_trace_id", "screen_observation_debug_records", ["trace_id"], unique=False)
    op.create_index("idx_screen_observation_debug_character_id", "screen_observation_debug_records", ["character_id"], unique=False)
    op.create_index("idx_screen_observation_debug_conversation_id", "screen_observation_debug_records", ["conversation_id"], unique=False)
    op.create_index("idx_screen_observation_debug_created_at", "screen_observation_debug_records", ["created_at"], unique=False)
    op.create_index("idx_screen_observation_debug_owner_id", "screen_observation_debug_records", ["user_id", "character_id", sa.text("id DESC")], unique=False)

    op.create_table(
        "llm_raw_outputs",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False, comment="原始输出主键 ID"),
        sa.Column("trace_id", sa.String(length=64), nullable=True, comment="链路追踪 ID"),
        sa.Column("user_id", sa.BigInteger(), nullable=False, comment="用户 ID"),
        sa.Column("character_id", sa.BigInteger(), nullable=False, comment="角色 ID"),
        sa.Column("conversation_id", sa.BigInteger(), nullable=False, comment="会话 ID"),
        sa.Column("raw_text", sa.Text(), nullable=False, comment="模型原始输出文本"),
        sa.Column("parsed_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True, comment="解析出的结构化 JSON"),
        sa.Column("visible_text", sa.Text(), nullable=False, comment="最终用户可见文本"),
        sa.Column("response_type", sa.String(length=128), nullable=True, comment="LLM 响应对象类型"),
        sa.Column("response_metadata", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="LLM 响应元数据"),
        sa.Column("additional_kwargs", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="LLM 响应附加参数"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False, comment="创建时间"),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], name=op.f("fk_llm_raw_outputs_character_id_characters"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], name=op.f("fk_llm_raw_outputs_conversation_id_conversations"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_llm_raw_outputs_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_llm_raw_outputs")),
        comment="LLM 原始输出与结构化解析结果表",
    )
    op.create_index("idx_llm_raw_outputs_trace_id", "llm_raw_outputs", ["trace_id"], unique=False)
    op.create_index("idx_llm_raw_outputs_user_id", "llm_raw_outputs", ["user_id"], unique=False)
    op.create_index("idx_llm_raw_outputs_character_id", "llm_raw_outputs", ["character_id"], unique=False)
    op.create_index("idx_llm_raw_outputs_conversation_id", "llm_raw_outputs", ["conversation_id"], unique=False)
    op.create_index("idx_llm_raw_outputs_created_at", "llm_raw_outputs", ["created_at"], unique=False)

    op.create_table(
        "prompt_assembly_reports",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False, comment="报告主键 ID"),
        sa.Column("trace_id", sa.String(length=64), nullable=True, comment="链路追踪 ID"),
        sa.Column("user_id", sa.BigInteger(), nullable=False, comment="用户 ID"),
        sa.Column("character_id", sa.BigInteger(), nullable=False, comment="角色 ID"),
        sa.Column("conversation_id", sa.BigInteger(), nullable=False, comment="会话 ID"),
        sa.Column("input_message_id", sa.BigInteger(), nullable=True, comment="本轮首个输入消息 ID"),
        sa.Column("model_name", sa.String(length=128), nullable=True, comment="模型名称"),
        sa.Column("total_input_tokens", sa.Integer(), nullable=False, comment="估算输入 token 数"),
        sa.Column("total_output_tokens", sa.Integer(), nullable=True, comment="估算输出 token 数"),
        sa.Column("prompt_messages", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="最终发送给 LLM 的聊天消息列表"),
        sa.Column("included_blocks", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="实际注入的 prompt block 列表"),
        sa.Column("included_memory_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="实际注入的长期记忆 typed reference 列表"),
        sa.Column("included_lorebook_refs", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="实际注入的 lorebook typed reference 列表"),
        sa.Column("recent_history_count", sa.Integer(), nullable=False, comment="注入的最近历史条数"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False, comment="创建时间"),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], name=op.f("fk_prompt_assembly_reports_character_id_characters"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], name=op.f("fk_prompt_assembly_reports_conversation_id_conversations"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_prompt_assembly_reports_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_prompt_assembly_reports")),
        comment="AI 回复 prompt 组装审计报告表",
    )
    op.create_index("idx_prompt_assembly_reports_trace_id", "prompt_assembly_reports", ["trace_id"], unique=False)
    op.create_index("idx_prompt_assembly_reports_user_id", "prompt_assembly_reports", ["user_id"], unique=False)
    op.create_index("idx_prompt_assembly_reports_character_id", "prompt_assembly_reports", ["character_id"], unique=False)
    op.create_index("idx_prompt_assembly_reports_conv_created", "prompt_assembly_reports", ["conversation_id", sa.text("created_at DESC"), sa.text("id DESC")], unique=False)
    op.create_index("idx_prompt_assembly_reports_created_at", "prompt_assembly_reports", ["created_at"], unique=False)
