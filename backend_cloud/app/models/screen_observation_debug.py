from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, CheckConstraint, DateTime, Float, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ScreenObservationDebugRecord(Base):
    __tablename__ = "screen_observation_debug_records"
    __table_args__ = (
        Index("idx_screen_observation_debug_observation_id", "observation_id"),
        Index("idx_screen_observation_debug_trace_id", "trace_id"),
        Index("idx_screen_observation_debug_user_id", "user_id"),
        Index("idx_screen_observation_debug_character_id", "character_id"),
        Index("idx_screen_observation_debug_conversation_id", "conversation_id"),
        Index("idx_screen_observation_debug_created_at", "created_at"),
        Index(
            "idx_screen_observation_debug_session_status_order",
            "user_id",
            "character_id",
            "capture_session_id",
            "status",
            "id",
        ),
        CheckConstraint(
            "hash_similarity IS NULL OR (hash_similarity >= 0 AND hash_similarity <= 1)",
            name="ck_screen_observation_debug_hash_similarity",
        ),
        CheckConstraint(
            "changed_pixel_ratio IS NULL OR (changed_pixel_ratio >= 0 AND changed_pixel_ratio <= 1)",
            name="ck_screen_observation_debug_changed_pixel_ratio",
        ),
        CheckConstraint(
            "anchor_hash_similarity IS NULL OR (anchor_hash_similarity >= 0 AND anchor_hash_similarity <= 1)",
            name="ck_screen_observation_debug_anchor_hash_similarity",
        ),
        CheckConstraint(
            "anchor_changed_pixel_ratio IS NULL OR "
            "(anchor_changed_pixel_ratio >= 0 AND anchor_changed_pixel_ratio <= 1)",
            name="ck_screen_observation_debug_anchor_changed_pixel_ratio",
        ),
        CheckConstraint(
            "change_level IS NULL OR change_level IN ('initial', 'unchanged', 'minor', 'major')",
            name="ck_screen_observation_debug_change_level",
        ),
        CheckConstraint(
            "action IS NULL OR action IN ('silent', 'react_only', 'bubble_comment')",
            name="ck_screen_observation_debug_action",
        ),
        CheckConstraint(
            "similar_streak >= 0 AND semantic_reuse_count >= 0",
            name="ck_screen_observation_debug_reuse_counts",
        ),
        {"comment": "屏幕观察视觉理解调试记录表"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="调试记录主键 ID")
    observation_id: Mapped[str] = mapped_column(String(64), nullable=False, comment="屏幕观察截图 ID")
    capture_session_id: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="桌宠本次运行期间的连续捕获会话 ID",
    )
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="分析请求链路追踪 ID")
    user_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        comment="用户 ID",
    )
    character_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("characters.id", ondelete="CASCADE"),
        nullable=False,
        comment="角色 ID",
    )
    conversation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        comment="会话 ID",
    )
    file_url: Mapped[str] = mapped_column(String(512), nullable=False, default="", server_default=text("''"), comment="截图访问路径")
    content_type: Mapped[str] = mapped_column(String(64), nullable=False, comment="截图 MIME 类型")
    size: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, comment="截图字节数")
    width: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None, comment="截图宽度")
    height: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None, comment="截图高度")
    source_name: Mapped[str | None] = mapped_column(String(120), nullable=True, default=None, comment="截图来源屏幕名称")
    app_name: Mapped[str | None] = mapped_column(String(120), nullable=True, default=None, comment="截图所属应用名称")
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, comment="截图捕获时间")
    model_name: Mapped[str] = mapped_column(String(128), nullable=False, comment="视觉理解模型名称")
    base_url: Mapped[str] = mapped_column(String(255), nullable=False, comment="视觉模型 OpenAI 兼容接口地址")
    request_json: Mapped[dict[str, object]] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=False,
        default=dict,
        comment="脱敏后的视觉模型请求 JSON",
    )
    response_json: Mapped[dict[str, object]] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=False,
        default=dict,
        comment="视觉模型响应 JSON",
    )
    raw_text: Mapped[str] = mapped_column(Text, nullable=False, default="", comment="视觉模型原始文本输出")
    parsed_json: Mapped[dict[str, object] | None] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=True,
        default=None,
        comment="解析后的视觉模型 JSON",
    )
    summary: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="截图摘要")
    activity: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="活动标签")
    confidence: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None, comment="置信度 0-100")
    suggested_topic: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="桌宠主动互动的可选话题方向")
    should_comment: Mapped[bool | None] = mapped_column(
        Boolean,
        nullable=True,
        default=None,
        comment="服务端是否允许基于本次观察继续生成主动评论",
    )
    exact_fingerprint: Mapped[str | None] = mapped_column(
        String(128),
        nullable=True,
        default=None,
        comment="版本化 canonical RGB HMAC 精确指纹",
    )
    perceptual_fingerprint: Mapped[str | None] = mapped_column(
        String(96),
        nullable=True,
        default=None,
        comment="版本化 dHash256 感知指纹",
    )
    reference_observation_id: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="本次比较固定引用的直接前驱 observation_id",
    )
    semantic_anchor_observation_id: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="最近一次真实视觉分析成功的语义锚点 observation_id",
    )
    comparison_anchor_observation_id: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="本次 anchor_* 指标基于的旧锚点 observation_id",
    )
    provider_reference_observation_id: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="本次视觉模型实际使用的图片或摘要参考 observation_id",
    )
    hash_similarity: Mapped[float | None] = mapped_column(
        Float,
        nullable=True,
        default=None,
        comment="当前图与直接前驱的 dHash 汉明相似度",
    )
    changed_pixel_ratio: Mapped[float | None] = mapped_column(
        Float,
        nullable=True,
        default=None,
        comment="当前图与直接前驱超过像素差阈值的比例",
    )
    anchor_hash_similarity: Mapped[float | None] = mapped_column(
        Float,
        nullable=True,
        default=None,
        comment="当前图与语义锚点的 dHash 汉明相似度",
    )
    anchor_changed_pixel_ratio: Mapped[float | None] = mapped_column(
        Float,
        nullable=True,
        default=None,
        comment="当前图与语义锚点超过像素差阈值的比例",
    )
    change_level: Mapped[str | None] = mapped_column(
        String(16),
        nullable=True,
        default=None,
        comment="最终变化等级 initial/unchanged/minor/major",
    )
    similar_streak: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
        comment="连续 unchanged/minor 的观察次数",
    )
    semantic_reuse_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
        comment="自最近语义锚点以来的本地复用次数",
    )
    analysis_mode: Mapped[str | None] = mapped_column(
        String(24),
        nullable=True,
        default=None,
        comment="分析模式 initial/reused/dual/semantic_fallback/semantic_refresh",
    )
    change_summary: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
        default=None,
        comment="相对 provider reference 的可观察变化摘要",
    )
    action: Mapped[str | None] = mapped_column(
        String(24),
        nullable=True,
        default=None,
        comment="VLM-First 决策动作 silent/react_only/bubble_comment",
    )
    visual_evidence: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
        default=None,
        comment="支撑本次评论的关键视觉证据",
    )
    max_block_changed_ratio: Mapped[float | None] = mapped_column(
        Float,
        nullable=True,
        default=None,
        comment="端侧 8x6 网格最大局部突变比例",
    )
    local_suppressed_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
        comment="本次上传前客户端本地拦截的连续静默次数",
    )
    compact_text: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="紧凑模式桌宠气泡文案",
    )
    topic_tag: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="本次屏幕观察主题标签",
    )
    app_category: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="本次屏幕观察应用类别",
    )
    analysis_token: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="当前视觉分析执行权 fencing token",
    )
    analysis_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="当前视觉分析执行权过期时间",
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="uploaded", comment="分析状态")
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="错误码")
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="错误信息")
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None, comment="视觉分析耗时毫秒")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="创建时间",
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        onupdate=func.now(),
        comment="更新时间",
    )
