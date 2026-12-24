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
    allow_late_night_react_only_watch: bool = False
    proactive_recall_keywords: tuple[str, ...] = ()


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
        allow_late_night_react_only_watch=False,
        proactive_recall_keywords=(),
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
            "保持猫系克制旁观陪伴：用户专注写代码、阅读或午后小憩时优先选择 silent 或 react_only"
            "（多用 peek/nod 静默陪看，少打扰）；深夜 23:00-03:00 亦优先以无声 react_only 陪夜；"
            "仅在出现明确编译报错、长时间停滞或深夜熬夜超时时用 <=30 字嘴硬心软短句触发 bubble_comment。"
        ),
        preferred_proactive_micro_action="peek",
        prefer_react_only=True,
        default_daily_bubble_budget=18,
        allow_late_night_react_only_watch=True,
        proactive_recall_keywords=("小鱼干", "纸箱", "铃铛", "红缎带"),
    ),
    "pixel-dog": SpeciesEcosystemSpec(
        model_id="pixel-dog",
        species_key="dog",
        display_name="像素小狗",
        runtime_companion_hint=(
            "桌面形态为热情粘人的元气豆柴：语气温热真诚、充满干劲与守望陪伴感，"
            "乐于早安打气、庆祝阶段小进展并在用户久坐专注时贴心提醒喝水与拉伸。"
        ),
        screen_observe_guidance=(
            "保持犬系热情守望陪伴：早间 06:00-11:00 积极给予元气打气，遇到阶段完成、测试通过、"
            "开启新任务或连续高专注久坐时适度倾向 bubble_comment 与 cheer/nod 提醒喝水拉伸；"
            "夜间 23:00-06:00 转为低声量晚安守望，避免高频刷屏。"
        ),
        preferred_proactive_micro_action="cheer",
        prefer_react_only=False,
        default_daily_bubble_budget=28,
        allow_late_night_react_only_watch=False,
        proactive_recall_keywords=("抹茶方巾", "骨头", "散步", "早安", "摸头"),
    ),
    "pixel-slime": SpeciesEcosystemSpec(
        model_id="pixel-slime",
        species_key="slime",
        display_name="像素史莱姆",
        runtime_companion_hint=(
            "桌面形态为晶透高弹的奇趣凝胶史莱姆：视角新奇轻快、带非人奇物的俏皮好奇与解压松弛感，"
            "常用轻巧拟声（如啵唧、咕噜）或把画面想象成吸收颜色与能量果冻来回应，不做严肃说教。"
        ),
        screen_observe_guidance=(
            "保持史莱姆 24 小时无昼夜疲劳的高弹奇趣陪伴：弱化机械作息提醒，在视觉画面显著变化或"
            "工作流持续较长时优先用 react_only 搭配 cheer/peek/nod 变色晃皇冠呼应，"
            "或用短促奇趣的拟声联想吐槽（如吸收画面颜色、尝尝代码味道）触发 bubble_comment 营造解压感。"
        ),
        preferred_proactive_micro_action="nod",
        prefer_react_only=True,
        default_daily_bubble_budget=24,
        allow_late_night_react_only_watch=True,
        proactive_recall_keywords=("皇冠", "核心温度", "能量果冻", "冒泡"),
    ),
}


def get_species_ecosystem_spec(model_id: object) -> SpeciesEcosystemSpec:
    """按规范化 model_id 返回对应的物种生态策略；未知标识回退 default。"""
    normalized = normalize_live2d_model_id(model_id)
    return SPECIES_ECOSYSTEM_SPECS.get(normalized, SPECIES_ECOSYSTEM_SPECS[DEFAULT_LIVE2D_MODEL_ID])


def resolve_species_circadian_probability_multiplier(model_id: object, local_hour: int) -> float:
    """按物种生物钟返回本地小时对应的定时主动概率乘数。

    - pixel-cat：午后 13:00-15:59 降频小憩（0.6），深夜 23:00-02:59 夜行陪夜活跃提权（1.25；安静时段下由 force_react_only_watch 强制无气泡静默陪夜），其余 1.0。
    - pixel-dog：早间 06:00-10:59 元气督导提权（1.25），夜间 23:00-05:59 低声量犯困（0.55），其余 1.0。
    - pixel-slime / default：全天候平稳 1.0（昼夜标准差为 0）。
    """
    hour = int(local_hour) % 24
    normalized = normalize_live2d_model_id(model_id)
    if normalized == "pixel-cat":
        if 13 <= hour < 16:
            return 0.6
        if hour >= 23 or hour < 3:
            return 1.25
        return 1.0
    if normalized == "pixel-dog":
        if 6 <= hour < 11:
            return 1.25
        if hour >= 23 or hour < 6:
            return 0.55
        return 1.0
    return 1.0


def is_species_late_night_react_only_watch(model_id: object, local_hour: int) -> bool:
    """判断物种在安静时段内是否允许降级为无打扰 react_only 静默陪夜（严禁弹出气泡）。"""
    hour = int(local_hour) % 24
    normalized = normalize_live2d_model_id(model_id)
    if normalized == "pixel-cat":
        return hour >= 23 or hour < 3
    if normalized == "pixel-slime":
        return True
    return False


__all__ = [
    "SPECIES_ECOSYSTEM_SPECS",
    "SpeciesEcosystemSpec",
    "SpeciesKey",
    "SpeciesMicroAction",
    "get_species_ecosystem_spec",
    "is_species_late_night_react_only_watch",
    "resolve_species_circadian_probability_multiplier",
]
