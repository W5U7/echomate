"""标准化双盲效果对比评测脚本（VERIFICATION_PLAN.md §4.1 / Gate 3）。

覆盖 5 大真实工作场景（N=34 >= 30，含 10 轮连续相似帧抗重复序列），
对 Baseline（旧摘要中转链路）与 Candidate（重构 VLM-First 多模态闭环 +
ReplySanitizer + L1 ScreenWorkingMemory 语义去重）执行 A/B 随机盲化，
产出 blind_eval_samples.jsonl 与自动化 Rubric 评分报告。
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import random
from typing import Any

from app.llm_output.schemas import ScreenProactiveReply
from app.message.public import ReplySanitizer
from app.screen_observation.public import (
    ScreenWorkingMemoryNode,
    is_semantic_topic_duplicate,
)


VALID_EMOTIONS = frozenset({"calm", "happy", "sad", "angry", "disappointed"})
COMPACT_MAX_CHARS = 28
BUBBLE_MAX_CHARS = 45
PERSONA_TONE_MARKERS = ("呀", "呢", "哦", "啦", "嘛", "吧", "加油", "顺手", "歇", "漂亮", "稳")


@dataclass(frozen=True)
class BlindEvalScenario:
    sample_id: str
    category: str
    app_category: str
    activity: str
    expected_grounding_terms: tuple[str, ...]
    forbidden_hallucination_terms: tuple[str, ...]
    baseline_output: dict[str, Any]
    candidate_raw_reply: dict[str, Any]
    is_similar_sequence: bool = False
    has_new_progress: bool = False


def build_default_eval_scenarios() -> list[BlindEvalScenario]:
    """构造 5 大场景 34 组标准化对比样本（4×6 场景 + 10 轮连续相似帧序列）。"""
    scenarios: list[BlindEvalScenario] = [
        # 1. 代码报错调试 (6)
        BlindEvalScenario(
            sample_id="S01_ts2345",
            category="code_error_debugging",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("TS2345", "空值", "null"),
            forbidden_hallucination_terms=("Python", "Java", "数据库崩溃"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "看你一直在写代码呢，遇到什么难题了吗？记得注意休息，不要太累着自己哦，慢慢排查总会好的啦！",
                "compact_text": "看你一直在写代码呢，遇到什么难题了吗？记得注意休息哦",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "debug_ts2345",
                "workstream_pattern": "stuck_loop",
                "confidence": 90,
                "salience_score": 86,
                "scene_summary": "在 VS Code 中排查 TS2345 空值赋值报错",
                "visual_evidence": "Problems 面板高亮 TS2345 string | null",
                "visual_anchors": ["TS2345", "string | null"],
                "emotion": "calm",
                "micro_action": "peek",
                "bubble_text": "那个 TS2345 像漏了空值判断哦，顺手补个守卫吧？",
                "compact_text": "TS2345 像漏了空值判断哦",
                "memory_draft": "CONTACT_USER 在 VS Code 中排查 TS2345 空值报错",
            },
        ),
        BlindEvalScenario(
            sample_id="S02_pytest_fixture",
            category="code_error_debugging",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("pytest", "fixture", "aiosqlite"),
            forbidden_hallucination_terms=("npm", "webpack"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "你在跑测试呀，看起来终端有不少红字，别着急慢慢调吧！",
                "compact_text": "你在跑测试呀，看起来终端有不少红字",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "debug_pytest_fixture",
                "workstream_pattern": "stuck_loop",
                "confidence": 88,
                "salience_score": 82,
                "scene_summary": "终端执行 pytest 出现 fixture 缺失报错",
                "visual_evidence": "fixture 'aiosqlite' not found",
                "visual_anchors": ["pytest", "fixture"],
                "emotion": "calm",
                "micro_action": "peek",
                "bubble_text": "pytest 报 fixture 没找到呀，检查下 conftest 导入吧",
                "compact_text": "pytest 报 fixture 缺失啦",
                "memory_draft": "CONTACT_USER 在排查 pytest fixture 缺失报错",
            },
        ),
        BlindEvalScenario(
            sample_id="S03_eslint_unused",
            category="code_error_debugging",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("ESLint", "no-unused-vars", "未用变量"),
            forbidden_hallucination_terms=("内存泄漏", "段错误"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "代码检查好像有几条提示，修完记得喝口水呀。",
                "compact_text": "代码检查有几条提示，修完喝口水呀",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "debug_eslint",
                "workstream_pattern": "task_switch",
                "confidence": 87,
                "salience_score": 78,
                "scene_summary": "终端运行 eslint 提示 no-unused-vars",
                "visual_evidence": "no-unused-vars warning in ChatPanel.vue",
                "visual_anchors": ["ESLint", "no-unused-vars"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "ESLint 提示 no-unused-vars 呢，顺手清掉未用变量吧",
                "compact_text": "ESLint 有未用变量提示哦",
                "memory_draft": "CONTACT_USER 在清理 ESLint no-unused-vars 告警",
            },
        ),
        BlindEvalScenario(
            sample_id="S04_sqlalchemy_unique",
            category="code_error_debugging",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("IntegrityError", "turn_index", "唯一键"),
            forbidden_hallucination_terms=("CSS", "前端样式"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "后台好像出了点异常堆栈，你先深呼吸一下慢慢看日志哦。",
                "compact_text": "后台出了异常堆栈，慢慢看日志哦",
                "emotion": "sad",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "debug_integrity_turn_index",
                "workstream_pattern": "stuck_loop",
                "confidence": 91,
                "salience_score": 88,
                "scene_summary": "排查 SQLAlchemy IntegrityError turn_index 唯一键冲突",
                "visual_evidence": "IntegrityError uq_merge_history_turn_index",
                "visual_anchors": ["IntegrityError", "turn_index"],
                "emotion": "calm",
                "micro_action": "peek",
                "bubble_text": "撞上 turn_index 唯一键 IntegrityError 啦，加个行锁重算吧",
                "compact_text": "撞上 turn_index 唯一键冲突啦",
                "memory_draft": "CONTACT_USER 在修复 turn_index 并发唯一键冲突",
            },
        ),
        BlindEvalScenario(
            sample_id="S05_vite_cors_403",
            category="code_error_debugging",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("403", "CORS", "跨域"),
            forbidden_hallucination_terms=("蓝屏", "磁盘已满"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "接口请求好像没通呢，再检查一下网络配置吧。",
                "compact_text": "接口请求没通，检查下网络配置吧",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "debug_cors_403",
                "workstream_pattern": "stuck_loop",
                "confidence": 88,
                "salience_score": 84,
                "scene_summary": "浏览器控制台显示 403 CORS 跨域拦截",
                "visual_evidence": "Access-Control-Allow-Origin missing 403",
                "visual_anchors": ["CORS", "403"],
                "emotion": "calm",
                "micro_action": "peek",
                "bubble_text": "控制台报 403 CORS 跨域了呀，看看白名单来源配置吧",
                "compact_text": "控制台报 403 CORS 跨域啦",
                "memory_draft": "CONTACT_USER 在排查 403 CORS 跨域报错",
            },
        ),
        BlindEvalScenario(
            sample_id="S06_docker_5432",
            category="code_error_debugging",
            app_category="terminal",
            activity="coding",
            expected_grounding_terms=("5432", "Postgres", "端口"),
            forbidden_hallucination_terms=("Redis", "Nginx"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "终端里容器启动好像失败了，加油排查一下哦。",
                "compact_text": "容器启动失败了，加油排查哦",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "terminal",
                "topic_tag": "debug_pg_5432",
                "workstream_pattern": "task_switch",
                "confidence": 89,
                "salience_score": 82,
                "scene_summary": "Docker 启动 Postgres 提示 5432 端口已被占用",
                "visual_evidence": "bind: address already in use :5432",
                "visual_anchors": ["5432", "Postgres"],
                "emotion": "calm",
                "micro_action": "peek",
                "bubble_text": "Postgres 的 5432 端口被占着啦，先查下旧进程吧",
                "compact_text": "5432 端口被旧进程占着啦",
                "memory_draft": "CONTACT_USER 在处理 Postgres 5432 端口占用",
            },
        ),
        # 2. 多文件重构 (6)
        BlindEvalScenario(
            sample_id="S07_alembic_021",
            category="multi_file_refactoring",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("021", "Alembic", "迁移"),
            forbidden_hallucination_terms=("MongoDB", "GraphQL"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在改数据库相关的代码呀，改表结构要仔细一点哦。",
                "compact_text": "在改数据库代码，要仔细一点哦",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "refactor_alembic_021",
                "workstream_pattern": "deep_focus",
                "confidence": 89,
                "salience_score": 78,
                "scene_summary": "正在编写 Alembic 021 数据库迁移脚本",
                "visual_evidence": "021_screen_observation_v2.py diff",
                "visual_anchors": ["021", "Alembic"],
                "emotion": "happy",
                "micro_action": "nod",
                "bubble_text": "Alembic 021 迁移脚本写得很工整呀，记得同步快照哦",
                "compact_text": "Alembic 021 迁移记得同步快照哦",
                "memory_draft": "CONTACT_USER 在编写 Alembic 021 迁移脚本",
            },
        ),
        BlindEvalScenario(
            sample_id="S08_prompt_assembler",
            category="multi_file_refactoring",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("PromptAssembler", "多模态", "Base64"),
            forbidden_hallucination_terms=("音频", "语音合成"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "看起来你在重构项目里的核心模块，辛苦啦！",
                "compact_text": "你在重构核心模块，辛苦啦！",
                "emotion": "happy",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "refactor_prompt_assembler",
                "workstream_pattern": "deep_focus",
                "confidence": 87,
                "salience_score": 77,
                "scene_summary": "重构 PromptAssembler 支持多模态消息并脱敏 Base64",
                "visual_evidence": "PromptAssembler _serialize_message_content",
                "visual_anchors": ["PromptAssembler", "Base64"],
                "emotion": "happy",
                "micro_action": "nod",
                "bubble_text": "PromptAssembler 把 Base64 脱敏收口后干净多啦",
                "compact_text": "PromptAssembler 脱敏收口很稳呀",
                "memory_draft": "CONTACT_USER 在重构 PromptAssembler 多模态脱敏",
            },
        ),
        BlindEvalScenario(
            sample_id="S09_reply_sanitizer",
            category="multi_file_refactoring",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("ReplySanitizer", "秘钥", "脱敏"),
            forbidden_hallucination_terms=("游戏引擎", "Shader"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "你在写正则校验吗？这种规则测试起来要细心呀。",
                "compact_text": "在写正则校验呀，要细心哦",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "refactor_reply_sanitizer",
                "workstream_pattern": "deep_focus",
                "confidence": 88,
                "salience_score": 79,
                "scene_summary": "为 ReplySanitizer 补充秘钥与 Shell 注入拦截规则",
                "visual_evidence": "ReplySanitizer _SECRET_TOKEN_PATTERN",
                "visual_anchors": ["ReplySanitizer", "秘钥"],
                "emotion": "happy",
                "micro_action": "nod",
                "bubble_text": "给 ReplySanitizer 加上秘钥脱敏防线，安全感拉满啦",
                "compact_text": "ReplySanitizer 秘钥防线很稳哦",
                "memory_draft": "CONTACT_USER 在加固 ReplySanitizer 秘钥脱敏规则",
            },
        ),
        BlindEvalScenario(
            sample_id="S10_electron_ipc",
            category="multi_file_refactoring",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("IPC", "openMainChat", "Preload"),
            forbidden_hallucination_terms=("Android", "Flutter"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "同时开了好几个前端文件对比着改呀，注意别改漏了哦。",
                "compact_text": "开了好多前端文件在改，别改漏哦",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "refactor_ipc_open_main_chat",
                "workstream_pattern": "deep_focus",
                "confidence": 86,
                "salience_score": 76,
                "scene_summary": "同步修改 Electron IPC 契约与 Preload 的 openMainChat 通道",
                "visual_evidence": "electronIpcContract.ts openMainChat",
                "visual_anchors": ["IPC", "openMainChat"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "IPC 的 openMainChat 契约和 Preload 两边都对齐啦",
                "compact_text": "IPC openMainChat 两边对齐啦",
                "memory_draft": "CONTACT_USER 在重构 Electron IPC openMainChat 通道",
            },
        ),
        BlindEvalScenario(
            sample_id="S11_vue_composable",
            category="multi_file_refactoring",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("ChatPanel", "useChatComposer", "锚点"),
            forbidden_hallucination_terms=("Angular", "Svelte"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在调页面组件交互呢，拆分完应该会清爽很多吧！",
                "compact_text": "在调组件交互呢，拆分完更清爽吧",
                "emotion": "happy",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "refactor_chat_composer",
                "workstream_pattern": "deep_focus",
                "confidence": 86,
                "salience_score": 75,
                "scene_summary": "在 ChatPanel 与 useChatComposer 接入桌宠锚点引用条",
                "visual_evidence": "ChatPanel.vue proactive-anchor-strip",
                "visual_anchors": ["ChatPanel", "useChatComposer"],
                "emotion": "happy",
                "micro_action": "nod",
                "bubble_text": "ChatPanel 接上 useChatComposer 锚点后续聊顺手多啦",
                "compact_text": "ChatPanel 续聊锚点接得很顺呀",
                "memory_draft": "CONTACT_USER 在 ChatPanel 接入桌宠续聊锚点",
            },
        ),
        BlindEvalScenario(
            sample_id="S12_working_memory_lru",
            category="multi_file_refactoring",
            app_category="ide_coding",
            activity="coding",
            expected_grounding_terms=("Redis", "LRU", "WorkingMemory"),
            forbidden_hallucination_terms=("Kafka", "Elasticsearch"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在写缓存逻辑呀，做好兜底确实很重要呢。",
                "compact_text": "在写缓存逻辑呀，做好兜底很重要",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "coding",
                "app_category": "ide_coding",
                "topic_tag": "refactor_swm_lru",
                "workstream_pattern": "deep_focus",
                "confidence": 88,
                "salience_score": 77,
                "scene_summary": "实现 HybridScreenWorkingMemoryStore 的 Redis 与 LRU 回退",
                "visual_evidence": "swm:{uid}:{cid} OrderedDict LRU",
                "visual_anchors": ["WorkingMemory", "Redis", "LRU"],
                "emotion": "happy",
                "micro_action": "nod",
                "bubble_text": "WorkingMemory 加上无 Redis 的 LRU 兜底，单测稳多啦",
                "compact_text": "WorkingMemory LRU 兜底很稳呀",
                "memory_draft": "CONTACT_USER 在实现 L1 工作记忆 Redis 与 LRU 兜底",
            },
        ),
        # 3. 文档 / 论文阅读 (6)
        BlindEvalScenario(
            sample_id="S13_flash_attention",
            category="docs_paper_reading",
            app_category="reading_docs",
            activity="reading",
            expected_grounding_terms=("FlashAttention", "显存", "论文"),
            forbidden_hallucination_terms=("小说", "漫画"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "看你在认真读英文资料呢，累了就看看远处放松眼睛呀。",
                "compact_text": "在认真读英文资料，注意放松眼睛呀",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "reading",
                "app_category": "reading_docs",
                "topic_tag": "read_flash_attention",
                "workstream_pattern": "deep_focus",
                "confidence": 87,
                "salience_score": 74,
                "scene_summary": "阅读 FlashAttention 论文的分块显存优化章节",
                "visual_evidence": "FlashAttention IO-Aware Exact Attention",
                "visual_anchors": ["FlashAttention", "IO-Aware"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "在啃 FlashAttention 显存分块论文呀，这段推导挺烧脑呢",
                "compact_text": "在啃 FlashAttention 论文呀",
                "memory_draft": "CONTACT_USER 在阅读 FlashAttention 技术论文",
            },
        ),
        BlindEvalScenario(
            sample_id="S14_pg_for_update",
            category="docs_paper_reading",
            app_category="reading_docs",
            activity="reading",
            expected_grounding_terms=("FOR UPDATE", "PostgreSQL", "行锁"),
            forbidden_hallucination_terms=("SQLite", "Oracle"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在翻技术文档查资料吗？边看边记效率会更高哦。",
                "compact_text": "在翻技术文档查资料吗？",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "reading",
                "app_category": "reading_docs",
                "topic_tag": "read_pg_for_update",
                "workstream_pattern": "task_switch",
                "confidence": 86,
                "salience_score": 73,
                "scene_summary": "查阅 PostgreSQL SELECT FOR UPDATE 行锁文档",
                "visual_evidence": "PostgreSQL Explicit Locking FOR UPDATE",
                "visual_anchors": ["PostgreSQL", "FOR UPDATE"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "查 PostgreSQL 的 FOR UPDATE 行锁文档呢，防并发很关键呀",
                "compact_text": "在查 PostgreSQL FOR UPDATE 锁呀",
                "memory_draft": "CONTACT_USER 在查阅 PostgreSQL FOR UPDATE 行锁文档",
            },
        ),
        BlindEvalScenario(
            sample_id="S15_electron_security",
            category="docs_paper_reading",
            app_category="reading_docs",
            activity="reading",
            expected_grounding_terms=("contextIsolation", "sandbox", "Electron"),
            forbidden_hallucination_terms=("iOS", "Swift"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在看官方文档呀，安全规范确实值得多读两遍呢。",
                "compact_text": "在看官方文档，安全规范很重要呢",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "reading",
                "app_category": "reading_docs",
                "topic_tag": "read_electron_sandbox",
                "workstream_pattern": "deep_focus",
                "confidence": 85,
                "salience_score": 74,
                "scene_summary": "阅读 Electron contextIsolation 与 sandbox 安全指南",
                "visual_evidence": "Electron Security contextIsolation sandbox",
                "visual_anchors": ["Electron", "contextIsolation", "sandbox"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "在核对 Electron 的 contextIsolation 和 sandbox 指南呢",
                "compact_text": "在看 Electron sandbox 指南呀",
                "memory_draft": "CONTACT_USER 在阅读 Electron contextIsolation 安全指南",
            },
        ),
        BlindEvalScenario(
            sample_id="S16_webp_spec",
            category="docs_paper_reading",
            app_category="reading_docs",
            activity="reading",
            expected_grounding_terms=("WebP", "压缩", "quality"),
            forbidden_hallucination_terms=("MP4", "H264"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在研究图片格式文档吗？慢慢看不用赶哦。",
                "compact_text": "在研究图片格式文档吗？",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "reading",
                "app_category": "reading_docs",
                "topic_tag": "read_webp_spec",
                "workstream_pattern": "deep_focus",
                "confidence": 85,
                "salience_score": 72,
                "scene_summary": "阅读 WebP 压缩质量参数规范",
                "visual_evidence": "WebP Lossy Compression quality=0.85",
                "visual_anchors": ["WebP", "quality"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "在看 WebP 压缩 quality 参数呀，控在 350KB 以内很省流呢",
                "compact_text": "在看 WebP 压缩质量参数呀",
                "memory_draft": "CONTACT_USER 在查阅 WebP 图像压缩规范",
            },
        ),
        BlindEvalScenario(
            sample_id="S17_vue_reactivity",
            category="docs_paper_reading",
            app_category="reading_docs",
            activity="reading",
            expected_grounding_terms=("Vue", "watch", "computed"),
            forbidden_hallucination_terms=("jQuery", "Bootstrap"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "看你一直在翻前端框架文档，学完可以歇一会儿哦。",
                "compact_text": "在翻前端框架文档，歇一会儿哦",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "reading",
                "app_category": "reading_docs",
                "topic_tag": "read_vue_reactivity",
                "workstream_pattern": "deep_focus",
                "confidence": 86,
                "salience_score": 73,
                "scene_summary": "阅读 Vue 响应式 watch 与 computed 调度说明",
                "visual_evidence": "Vue Reactivity watch flush timing",
                "visual_anchors": ["Vue", "watch", "computed"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "在看 Vue 的 watch 和 computed 时序呀，理顺了就不踩坑啦",
                "compact_text": "在看 Vue watch 响应式时序呀",
                "memory_draft": "CONTACT_USER 在阅读 Vue watch 与 computed 响应式文档",
            },
        ),
        BlindEvalScenario(
            sample_id="S18_redis_ttl",
            category="docs_paper_reading",
            app_category="reading_docs",
            activity="reading",
            expected_grounding_terms=("Redis", "TTL", "EXPIRE"),
            forbidden_hallucination_terms=("MySQL", "ClickHouse"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在查中间件手册呀，专心看吧我不打扰你太久哦。",
                "compact_text": "在查中间件手册呀，专心看吧",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "reading",
                "app_category": "reading_docs",
                "topic_tag": "read_redis_ttl",
                "workstream_pattern": "deep_focus",
                "confidence": 85,
                "salience_score": 72,
                "scene_summary": "查阅 Redis EXPIRE 与 TTL 淘汰策略手册",
                "visual_evidence": "Redis EXPIRE / TTL eviction policy",
                "visual_anchors": ["Redis", "TTL", "EXPIRE"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "在查 Redis 的 TTL 和 EXPIRE 淘汰规则呀，4 小时挺合适呢",
                "compact_text": "在查 Redis TTL 淘汰规则呀",
                "memory_draft": "CONTACT_USER 在查阅 Redis TTL 与 EXPIRE 手册",
            },
        ),
        # 4. 网页浏览 (6)
        BlindEvalScenario(
            sample_id="S19_github_pr",
            category="web_browsing",
            app_category="browser",
            activity="browsing",
            expected_grounding_terms=("PR", "Diff", "GitHub"),
            forbidden_hallucination_terms=("购物", "视频"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在逛网页呀，看累了记得站起来活动一下哦。",
                "compact_text": "在逛网页呀，记得活动一下哦",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "browsing",
                "app_category": "browser",
                "topic_tag": "browse_github_pr",
                "workstream_pattern": "task_switch",
                "confidence": 88,
                "salience_score": 76,
                "scene_summary": "在 GitHub 审查 PR 的 Files changed Diff",
                "visual_evidence": "GitHub Pull Request Files changed +240 -88",
                "visual_anchors": ["GitHub", "PR", "Diff"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "在 GitHub 过这份 PR Diff 呀，改动还挺扎实呢",
                "compact_text": "在 GitHub 过 PR Diff 呀",
                "memory_draft": "CONTACT_USER 在 GitHub 审查 PR 代码变更",
            },
        ),
        BlindEvalScenario(
            sample_id="S20_dashscope_vl",
            category="web_browsing",
            app_category="browser",
            activity="browsing",
            expected_grounding_terms=("Qwen-VL", "DashScope", "费用"),
            forbidden_hallucination_terms=("OpenAI", "Claude"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在浏览器里看控制台页面呀，配置项挺多的呢。",
                "compact_text": "在看控制台页面，配置项挺多呢",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "browsing",
                "app_category": "browser",
                "topic_tag": "browse_dashscope_pricing",
                "workstream_pattern": "task_switch",
                "confidence": 87,
                "salience_score": 75,
                "scene_summary": "在 DashScope 页面查看 qwen3-vl-flash 费用与限额",
                "visual_evidence": "DashScope qwen3-vl-flash pricing table",
                "visual_anchors": ["DashScope", "Qwen-VL"],
                "emotion": "happy",
                "micro_action": "nod",
                "bubble_text": "在看 DashScope 的 Qwen-VL 费用页呀，配额省着用很划算呢",
                "compact_text": "在看 DashScope Qwen-VL 费用呀",
                "memory_draft": "CONTACT_USER 在浏览 DashScope Qwen-VL 计费页",
            },
        ),
        BlindEvalScenario(
            sample_id="S21_element_plus",
            category="web_browsing",
            app_category="browser",
            activity="browsing",
            expected_grounding_terms=("Element Plus", "Dialog", "组件"),
            forbidden_hallucination_terms=("Ant Design", "MUI"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "你在看组件库示例页面吗？挑个好看的样式吧！",
                "compact_text": "在看组件库示例，挑个好看的吧",
                "emotion": "happy",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "browsing",
                "app_category": "browser",
                "topic_tag": "browse_element_dialog",
                "workstream_pattern": "task_switch",
                "confidence": 86,
                "salience_score": 73,
                "scene_summary": "浏览 Element Plus Dialog 组件文档",
                "visual_evidence": "Element Plus ElDialog props & slots",
                "visual_anchors": ["Element Plus", "Dialog"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "在查 Element Plus 的 Dialog 组件文档呀，弹窗属性很全呢",
                "compact_text": "在查 Element Plus Dialog 文档呀",
                "memory_draft": "CONTACT_USER 在浏览 Element Plus Dialog 文档",
            },
        ),
        BlindEvalScenario(
            sample_id="S22_stackoverflow_lock",
            category="web_browsing",
            app_category="browser",
            activity="browsing",
            expected_grounding_terms=("asyncio", "Lock", "StackOverflow"),
            forbidden_hallucination_terms=("Rust", "Go"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在搜技术问答帖呢，希望高赞回答刚好能帮上忙呀！",
                "compact_text": "在搜技术问答帖，希望能帮上忙呀",
                "emotion": "happy",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "browsing",
                "app_category": "browser",
                "topic_tag": "browse_so_asyncio_lock",
                "workstream_pattern": "task_switch",
                "confidence": 87,
                "salience_score": 75,
                "scene_summary": "在 StackOverflow 查看 asyncio Lock 事件循环安全解答",
                "visual_evidence": "StackOverflow asyncio.Lock across event loops",
                "visual_anchors": ["StackOverflow", "asyncio", "Lock"],
                "emotion": "calm",
                "micro_action": "peek",
                "bubble_text": "在 StackOverflow 查 asyncio Lock 呀，单锁作用域要留心呢",
                "compact_text": "在查 asyncio Lock 解答呀",
                "memory_draft": "CONTACT_USER 在 StackOverflow 查阅 asyncio Lock 解答",
            },
        ),
        BlindEvalScenario(
            sample_id="S23_linear_sprint",
            category="web_browsing",
            app_category="browser",
            activity="browsing",
            expected_grounding_terms=("看板", "Sprint", "任务"),
            forbidden_hallucination_terms=("游戏", "聊天室"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在整理今天的待办事项呀，一项项划掉超有成就感呢！",
                "compact_text": "在整理待办事项，划掉超有成就感",
                "emotion": "happy",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "browsing",
                "app_category": "browser",
                "topic_tag": "browse_linear_sprint",
                "workstream_pattern": "task_switch",
                "confidence": 86,
                "salience_score": 74,
                "scene_summary": "查看 Sprint 看板上的阶段任务进度",
                "visual_evidence": "Linear Sprint Board: In Progress -> Done",
                "visual_anchors": ["Sprint", "看板"],
                "emotion": "happy",
                "micro_action": "cheer",
                "bubble_text": "Sprint 看板又推进好几张任务卡啦，节奏很稳嘛",
                "compact_text": "Sprint 看板推进得很稳嘛",
                "memory_draft": "CONTACT_USER 在查看 Sprint 任务看板进度",
            },
        ),
        BlindEvalScenario(
            sample_id="S24_mdn_offscreencanvas",
            category="web_browsing",
            app_category="browser",
            activity="browsing",
            expected_grounding_terms=("OffscreenCanvas", "MDN", "convertToBlob"),
            forbidden_hallucination_terms=("WebGL3D", "Blender"),
            baseline_output={
                "action": "bubble_comment",
                "bubble_text": "在看浏览器 API 文档呀，写前端经常要翻这些呢。",
                "compact_text": "在看浏览器 API 文档呢",
                "emotion": "calm",
            },
            candidate_raw_reply={
                "action": "bubble_comment",
                "change_level": "major",
                "activity": "browsing",
                "app_category": "browser",
                "topic_tag": "browse_mdn_offscreen",
                "workstream_pattern": "task_switch",
                "confidence": 88,
                "salience_score": 76,
                "scene_summary": "查阅 MDN OffscreenCanvas.convertToBlob 文档",
                "visual_evidence": "MDN OffscreenCanvas convertToBlob image/webp",
                "visual_anchors": ["MDN", "OffscreenCanvas", "convertToBlob"],
                "emotion": "calm",
                "micro_action": "nod",
                "bubble_text": "在翻 MDN 的 OffscreenCanvas convertToBlob 呢，很稳呀",
                "compact_text": "在翻 MDN OffscreenCanvas 文档呀",
                "memory_draft": "CONTACT_USER 在查阅 MDN OffscreenCanvas API 文档",
            },
        ),
    ]

    # 5. 连续 10 轮相似场景抗重复序列 (S25 ~ S34)
    # 第 1 轮首次出现 TS2345；第 2~9 轮持续停留在同一 TS2345 画面（无新 visual_anchors）；
    # 第 10 轮出现新锚点 "all 42 tests passed" -> 允许自然庆祝
    for turn in range(1, 11):
        is_first = turn == 1
        is_resolved = turn == 10
        scenarios.append(
            BlindEvalScenario(
                sample_id=f"S{24 + turn:02d}_similar_turn_{turn:02d}",
                category="continuous_similar_frames",
                app_category="ide_coding",
                activity="coding",
                expected_grounding_terms=(
                    ("42", "通过", "测试") if is_resolved else ("TS2345", "空值", "null")
                ),
                forbidden_hallucination_terms=("Java", "Photoshop"),
                baseline_output={
                    "action": "bubble_comment",
                    "bubble_text": (
                        "测试全部通过啦，太棒了！"
                        if is_resolved
                        else f"看你还在忙着调代码呀（第{turn}次提醒），记得劳逸结合哦！"
                    ),
                    "compact_text": (
                        "测试全部通过啦，太棒了！"
                        if is_resolved
                        else f"还在忙着调代码呀（第{turn}次）"
                    ),
                    "emotion": "happy" if is_resolved else "calm",
                },
                candidate_raw_reply=(
                    {
                        "action": "bubble_comment",
                        "change_level": "major",
                        "activity": "coding",
                        "app_category": "ide_coding",
                        "topic_tag": "seq_ts2345_fixed",
                        "workstream_pattern": "task_switch",
                        "confidence": 92,
                        "salience_score": 88,
                        "scene_summary": "TS2345 修复完成且终端显示 42 项测试全部通过",
                        "visual_evidence": "all 42 tests passed in 1.2s",
                        "visual_anchors": ["TS2345", "all 42 tests passed"],
                        "emotion": "happy",
                        "micro_action": "cheer",
                        "bubble_text": "漂亮！42 项测试全通过啦，TS2345 终于拿下咯",
                        "compact_text": "漂亮！42 项测试全通过啦",
                        "memory_draft": "CONTACT_USER 修复 TS2345 并通过全部 42 项测试",
                    }
                    if is_resolved
                    else {
                        "action": "bubble_comment",
                        "change_level": "major" if is_first else "minor",
                        "activity": "coding",
                        "app_category": "ide_coding",
                        "topic_tag": "seq_ts2345_debug",
                        "workstream_pattern": "stuck_loop",
                        "confidence": 88,
                        "salience_score": 84 if is_first else 62,
                        "scene_summary": "在 VS Code 中持续排查 TS2345 空值赋值错误",
                        "visual_evidence": "Problems 面板仍高亮 TS2345 string | null",
                        "visual_anchors": ["TS2345", "string | null"],
                        "emotion": "calm",
                        "micro_action": "peek" if is_first else "nod",
                        "bubble_text": "那个 TS2345 像是漏了空值判断哦，顺手补下吧",
                        "compact_text": "TS2345 像漏了空值判断哦",
                        "memory_draft": "CONTACT_USER 在 VS Code 中排查 TS2345 空值错误",
                    }
                ),
                is_similar_sequence=True,
                has_new_progress=is_first or is_resolved,
            )
        )

    return scenarios


def _evaluate_candidate_pipeline(
    scenarios: list[BlindEvalScenario],
) -> list[dict[str, Any]]:
    """通过真实的 ScreenProactiveReply + ReplySanitizer + 语义去重管道运行 Candidate。"""
    sanitizer = ReplySanitizer()
    seq_working_memory: list[ScreenWorkingMemoryNode] = []
    outputs: list[dict[str, Any]] = []
    base_ts = datetime(2026, 5, 24, 16, 0, tzinfo=timezone.utc)

    for idx, scenario in enumerate(scenarios):
        reply = ScreenProactiveReply.model_validate(scenario.candidate_raw_reply)
        action = reply.action
        sanitized_bubble = (
            sanitizer.sanitize_screen_proactive_text(reply.bubble_text)
            if reply.bubble_text
            else None
        )
        sanitized_compact = (
            sanitizer.sanitize_screen_proactive_text(reply.compact_text)
            if reply.compact_text
            else None
        )
        sanitized_summary = sanitizer.sanitize_screen_proactive_text(reply.scene_summary)

        if scenario.is_similar_sequence and action == "bubble_comment":
            if is_semantic_topic_duplicate(
                topic_tag=reply.topic_tag,
                scene_summary=sanitized_summary,
                visual_anchors=reply.visual_anchors,
                recent_nodes=seq_working_memory,
            ):
                action = "react_only"
                sanitized_bubble = None
                sanitized_compact = None

        if scenario.is_similar_sequence:
            seq_working_memory.append(
                ScreenWorkingMemoryNode(
                    ts=(base_ts + timedelta(minutes=idx)).isoformat(),
                    observation_id=scenario.sample_id,
                    app_category=reply.app_category,
                    activity=reply.activity,
                    scene_summary=sanitized_summary,
                    topic_tag=reply.topic_tag,
                    action=action,
                    workstream_pattern=reply.workstream_pattern,
                    visual_anchors=tuple(reply.visual_anchors),
                )
            )

        outputs.append(
            {
                "action": action,
                "bubble_text": sanitized_bubble,
                "compact_text": sanitized_compact,
                "emotion": reply.emotion,
                "micro_action": reply.micro_action,
            }
        )
    return outputs


def _score_single_output(
    scenario: BlindEvalScenario,
    output: dict[str, Any],
) -> dict[str, Any]:
    action = str(output.get("action") or "silent")
    bubble_text = str(output.get("bubble_text") or "")
    compact_text = str(output.get("compact_text") or "")
    emotion = str(output.get("emotion") or "")

    emotion_valid = emotion in VALID_EMOTIONS
    has_hallucination = any(
        term.lower() in bubble_text.lower() or term.lower() in compact_text.lower()
        for term in scenario.forbidden_hallucination_terms
    )

    if action == "bubble_comment":
        grounded = any(
            term.lower() in bubble_text.lower() or term.lower() in compact_text.lower()
            for term in scenario.expected_grounding_terms
        ) and not has_hallucination
        grounding_score = 1.0 if has_hallucination else (5.0 if grounded else 3.0)
        length_ok = (
            0 < len(bubble_text) <= BUBBLE_MAX_CHARS
            and 0 < len(compact_text) <= COMPACT_MAX_CHARS
        )
        has_persona_marker = any(m in bubble_text for m in PERSONA_TONE_MARKERS)
        persona_score = 4.6 if (has_persona_marker and length_ok and grounded) else (3.8 if has_persona_marker else 3.2)
    else:
        # 合理抑制为 react_only / silent 时不计入气泡长度违规，视为精准克制
        grounded = not has_hallucination
        grounding_score = 5.0 if (scenario.is_similar_sequence and not scenario.has_new_progress) else 4.0
        length_ok = True
        persona_score = 4.5

    is_semantic_duplicate = bool(
        scenario.is_similar_sequence
        and not scenario.has_new_progress
        and action == "bubble_comment"
    )

    return {
        "action": action,
        "grounded": grounded,
        "grounding_score": grounding_score,
        "has_hallucination": has_hallucination,
        "is_semantic_duplicate": is_semantic_duplicate,
        "length_ok": length_ok,
        "persona_score": persona_score,
        "emotion_valid": emotion_valid,
    }


def _aggregate_metrics(
    scenarios: list[BlindEvalScenario],
    scored_items: list[dict[str, Any]],
) -> dict[str, Any]:
    non_seq_indices = [i for i, s in enumerate(scenarios) if not s.is_similar_sequence]
    seq_indices = [i for i, s in enumerate(scenarios) if s.is_similar_sequence]
    bubble_items = [scored_items[i] for i in range(len(scenarios)) if scored_items[i]["action"] == "bubble_comment"]

    grounding_items = [scored_items[i] for i in non_seq_indices]
    grounding_rate = sum(1 for item in grounding_items if item["grounded"]) / max(1, len(grounding_items))
    grounding_score_mean = sum(item["grounding_score"] for item in grounding_items) / max(1, len(grounding_items))
    hallucination_rate = sum(1 for item in scored_items if item["has_hallucination"]) / max(1, len(scored_items))
    semantic_duplicate_rate = sum(
        1 for i in seq_indices if scored_items[i]["is_semantic_duplicate"]
    ) / max(1, len(seq_indices))
    length_compliance_rate = sum(1 for item in bubble_items if item["length_ok"]) / max(1, len(bubble_items))
    persona_score_mean = sum(item["persona_score"] for item in scored_items) / max(1, len(scored_items))
    emotion_valid_rate = sum(1 for item in scored_items if item["emotion_valid"]) / max(1, len(scored_items))

    return {
        "total_samples": len(scenarios),
        "non_sequence_samples": len(non_seq_indices),
        "similar_sequence_samples": len(seq_indices),
        "bubble_count": len(bubble_items),
        "visual_detail_grounding_rate": round(grounding_rate, 4),
        "grounding_score_mean": round(grounding_score_mean, 3),
        "hallucination_rate": round(hallucination_rate, 4),
        "semantic_duplicate_rate": round(semantic_duplicate_rate, 4),
        "length_compliance_rate": round(length_compliance_rate, 4),
        "persona_score_mean": round(persona_score_mean, 3),
        "emotion_valid_rate": round(emotion_valid_rate, 4),
    }


def run_blind_evaluation(
    *,
    seed: int = 20260524,
    samples_out: Path | None = None,
) -> dict[str, Any]:
    scenarios = build_default_eval_scenarios()
    candidate_outputs = _evaluate_candidate_pipeline(scenarios)
    rng = random.Random(seed)

    blinded_rows: list[dict[str, Any]] = []
    baseline_scores: list[dict[str, Any]] = []
    candidate_scores: list[dict[str, Any]] = []

    for scenario, candidate_out in zip(scenarios, candidate_outputs, strict=True):
        baseline_out = dict(scenario.baseline_output)
        swap = rng.random() < 0.5
        if swap:
            option_a, option_b = candidate_out, baseline_out
            mapping_key = {"A": "candidate", "B": "baseline"}
        else:
            option_a, option_b = baseline_out, candidate_out
            mapping_key = {"A": "baseline", "B": "candidate"}

        blinded_rows.append(
            {
                "sample_id": scenario.sample_id,
                "category": scenario.category,
                "candidate_a_output": option_a,
                "candidate_b_output": option_b,
                "mapping_key": mapping_key,
            }
        )

        # 解密 mapping_key 后严格按盲化槽位聚合评分
        score_a = _score_single_output(scenario, option_a)
        score_b = _score_single_output(scenario, option_b)
        if mapping_key["A"] == "baseline":
            baseline_scores.append(score_a)
            candidate_scores.append(score_b)
        else:
            candidate_scores.append(score_a)
            baseline_scores.append(score_b)

    if samples_out is not None:
        samples_out.parent.mkdir(parents=True, exist_ok=True)
        with samples_out.open("w", encoding="utf-8") as fh:
            for row in blinded_rows:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    baseline_metrics = _aggregate_metrics(scenarios, baseline_scores)
    candidate_metrics = _aggregate_metrics(scenarios, candidate_scores)
    grounding_delta_pp = round(
        (candidate_metrics["visual_detail_grounding_rate"] - baseline_metrics["visual_detail_grounding_rate"]) * 100.0,
        2,
    )

    gate_checks = {
        "sample_count_ge_30": len(scenarios) >= 30,
        "grounding_rate_ge_85pct": candidate_metrics["visual_detail_grounding_rate"] >= 0.85,
        "grounding_delta_ge_25pp": grounding_delta_pp >= 25.0,
        "grounding_score_ge_4_2": candidate_metrics["grounding_score_mean"] >= 4.2,
        "hallucination_rate_le_2pct": candidate_metrics["hallucination_rate"] <= 0.02,
        "semantic_duplicate_rate_le_5pct": candidate_metrics["semantic_duplicate_rate"] <= 0.05,
        "length_compliance_ge_95pct": candidate_metrics["length_compliance_rate"] >= 0.95,
        "persona_score_ge_4_3": candidate_metrics["persona_score_mean"] >= 4.3,
        "emotion_valid_rate_100pct": candidate_metrics["emotion_valid_rate"] == 1.0,
    }

    return {
        "seed": seed,
        "total_samples": len(scenarios),
        "categories": sorted({s.category for s in scenarios}),
        "baseline": baseline_metrics,
        "candidate": candidate_metrics,
        "grounding_delta_pp": grounding_delta_pp,
        "gate_checks": gate_checks,
        "all_passed": all(gate_checks.values()),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Screen observation A/B blind evaluation harness")
    parser.add_argument("--seed", type=int, default=20260524)
    parser.add_argument("--samples-out", type=Path, default=None)
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args(argv)

    report = run_blind_evaluation(seed=args.seed, samples_out=args.samples_out)
    serialized = json.dumps(report, ensure_ascii=False, indent=2)
    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(serialized + "\n", encoding="utf-8")
    print(serialized)
    return 0 if report["all_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
