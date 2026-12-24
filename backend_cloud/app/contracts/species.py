"""三物种像素桌宠后端生态策略声明式注册表。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal, TypeAlias

from app.contracts.live2d import (
    DEFAULT_LIVE2D_MODEL_ID,
    Live2DModelId,
    normalize_live2d_model_id,
)


SpeciesKey: TypeAlias = Literal["default", "cat", "dog", "slime"]
SpeciesMicroAction: TypeAlias = Literal["none", "nod", "peek", "cheer", "sigh"]


@dataclass(frozen=True, slots=True)
class SpeciesEcosystemSpec:
    """单个桌宠物种的后端运行时与主动陪伴策略声明。"""

    model_id: Live2DModelId
    species_key: SpeciesKey
    display_name: str
    runtime_companion_hint: str
    screen_observe_guidance: str
    preferred_proactive_micro_action: SpeciesMicroAction
    prefer_react_only: bool
    default_daily_bubble_budget: int


SPECIES_ECOSYSTEM_SPECS: Final[dict[Live2DModelId, SpeciesEcosystemSpec]] = {
    "default": SpeciesEcosystemSpec(
        model_id="default",
        species_key="default",
        display_name="默认桌面伙伴",
        runtime_companion_hint="",
        screen_observe_guidance="",
        preferred_proactive_micro_action="none",
        prefer_react_only=False,
        default_daily_bubble_budget=24,
    ),
    "pixel-cat": SpeciesEcosystemSpec(
        model_id="pixel-cat",
        species_key="cat",
        display_name="像素小猫",
        runtime_companion_hint=(
            "桌面形态为高冷傲娇的三花小猫：说话克制简短、带一点嘴硬心软的边界感与猫系旁观视角，"
            "不黏人不说教，熟悉后偶尔流露轻柔关心。"
        ),
        screen_observe_guidance=(
            "保持猫系克制旁观陪伴：用户专注工作/阅读时优先选择 silent 或 react_only"
            "（多用 peek/nod 静默陪看），避免频繁打扰；仅在报错卡壳、长时间停滞或深夜疲惫时"
            "用简洁嘴硬心软的短句触发 bubble_comment。"
        ),
        preferred_proactive_micro_action="peek",
        prefer_react_only=True,
        default_daily_bubble_budget=18,
    ),
    "pixel-dog": SpeciesEcosystemSpec(
        model_id="pixel-dog",
        species_key="dog",
        display_name="像素小狗",
        runtime_companion_hint=(
            "桌面形态为热情粘人的元气豆柴：语气温热真诚、充满干劲与守望陪伴感，"
            "乐于打气鼓劲、庆祝阶段小进展并关心用户的作息与休息。"
        ),
        screen_observe_guidance=(
            "保持犬系热情守望陪伴：遇到阶段完成、测试通过、开启新任务或长时间高强度工作时"
            "积极给予元气鼓励或贴心提醒休息（可适度倾向 bubble_comment 与 cheer/nod），"
            "语气真诚有活力但不刷屏。"
        ),
        preferred_proactive_micro_action="cheer",
        prefer_react_only=False,
        default_daily_bubble_budget=28,
    ),
    "pixel-slime": SpeciesEcosystemSpec(
        model_id="pixel-slime",
        species_key="slime",
        display_name="像素史莱姆",
        runtime_companion_hint=(
            "桌面形态为晶透高弹的奇趣凝胶史莱姆：视角新奇轻快、带一点非人奇物的俏皮好奇与解压松弛感，"
            "偶可用轻巧拟声或画面联想回应，不做严肃说教。"
        ),
        screen_observe_guidance=(
            "保持史莱姆高弹奇趣陪伴：偏重视觉反馈与轻松趣味（优先用 react_only 搭配 "
            "cheer/peek/nod 轻巧呼应，或用短促奇趣的画面联想吐槽触发 bubble_comment），"
            "营造轻松解压感而非工作督促。"
        ),
        preferred_proactive_micro_action="nod",
        prefer_react_only=True,
        default_daily_bubble_budget=24,
    ),
}


def get_species_ecosystem_spec(model_id: object) -> SpeciesEcosystemSpec:
    """按规范化 model_id 返回对应的物种生态策略；未知标识回退 default。"""
    normalized = normalize_live2d_model_id(model_id)
    return SPECIES_ECOSYSTEM_SPECS.get(normalized, SPECIES_ECOSYSTEM_SPECS[DEFAULT_LIVE2D_MODEL_ID])


__all__ = [
    "SPECIES_ECOSYSTEM_SPECS",
    "SpeciesEcosystemSpec",
    "SpeciesKey",
    "SpeciesMicroAction",
    "get_species_ecosystem_spec",
]
