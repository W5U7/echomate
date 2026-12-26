# EchoMate 像素桌宠路线 A（复古 `2×2` 软萌回归与全栈精修）分阶段执行方案

> **文档状态**：已确认美学基线与边界，待执行（本次仅产出执行阶段文档，未修改任何源码与图片资产）  
> **基准提交**：当前仓库 `HEAD = 41ab95b`（Phase 0–3 全部已验收推送）；美学回归母版 `08761ee`  
> **诊断溯源**：基于 [pixel_pet_cuteness_diagnostic_report.md](file:///C:/Users/admin/.gemini/antigravity/brain/6757e1f0-f5c6-4e1e-89b0-93d751c71047/pixel_pet_cuteness_diagnostic_report.md) 与 `08761ee` / `41ab95b` 逐帧 RGBA 像素实测  
> **配套文档**：[PIXEL_PET_AND_ECOSYSTEM_OPTIMIZATION_PLAN.md](file:///d:/wsh_project/EchoMeta-public/docs/PIXEL_PET_AND_ECOSYSTEM_OPTIMIZATION_PLAN.md)

---

## 0. 已拍板的核心决策与零回归铁律

### 0.1 已确认设计决策（Locked Decisions）

1. **像素美学路线（路线 A）**：以 `08761ee` 广受好评的**复古 `2×2` 糯米团子精灵表与暖调深色轮廓**为母版，彻底放弃 `1×1` 数学超椭圆细边与低对比 Sel-Out 描边，将底图精灵、程序化耳/冠/胡须与五官重新统一回同一套 `2×2` 复古像素语言。
2. **史莱姆视觉定调（纯粹水透果冻）**：移除 `08761ee` `special_1` 静态金星，同时将程序化内部核心 `core-spark` 从黄色星核改回**纯净晶透水蓝折光/高白水泡高光**，内外均无黄色异物，保持 100% 纯粹水透果冻质感（并给 `special_1` 独立的水透跃动帧轮廓，避免去星后与 `normal_0` 重合为死帧）。
3. **桌面外围 UI 同步改造（已确认纳入）**：一并重构对话气泡、快捷回复条、头顶反应徽章与试穿浮条，去除现代 SaaS 卡片感与冷蓝硬框，全面像素萌化并按三物种配色。

### 0.2 零回归铁律（绝不破坏既有 Phase 0–3 成果）

以下能力在路线 A 全程**100% 保持原样并继续通过全量自动化测试**：

- **全栈后端与三物种差异化生态链（Phase 0 & Phase 2）**：`backend_cloud/` 全部代码不动；物种上下文注入、AIMD 退避、`companion-bond` 亲密/玩耍度同步、`companion-activity` SpotMe 上报、Lorebook 召回、昼夜节律倍率、史莱姆压力记忆、猫冷战迟滞、狗主动迎回全部保留。
- **双平台桌面环境共振与真实本体物理（Phase 3）**：Windows / macOS 窗口顶栏栖息、系统空闲节拍感知、零按键钩子隐私边界、真实本体边距碰撞管线全部保留（仅同步 `SPECIES_BASE_SILHOUETTES` 数值以精准贴合回归后的 `2×2` 轮廓）。
- **Phase 0/1 底层渲染工程红利**：
  - 高缩放（`scale >= 3`）整数离屏合批（消除挤压/拉伸时的五官接缝）；
  - 轮廓裁剪 `source-atop` 异常红光叠加与 3 层椭圆接地阴影；
  - Layer 4 VFX 0px 自适应避让与物种轮廓色重着色；
  - 4 区域解剖命中子区（`crown_ear` / `head_cheek` / `belly` / `tail_rear`）；
  - 连续 Lip-Sync 口型、缩略图洁净度（无 `(47, 22)` 杂泡）与 `resolveFaceYShift('slime', 'sleep') = 3`。

---

## 1. 总体分阶段路线图

路线 A 拆分为 **4 个清晰可独立验收的阶段（Phase A1 ~ Phase A4）**，支持按阶段逐一推进验收，也支持一次串行执行：

| 阶段 | 阶段名称 | 核心交付物 | 主要涉及文件 | 验收门禁 |
|---|---|---|---|---|
| **Phase A1** | 精灵表 `2×2` 回归、手术级补帧与几何契约同步 | 回归 `08761ee` 三张精灵表并完成纯 `2×2` 死帧/瑕疵修复；同步 `manifest` 色板/轮廓与 Phase 3 碰撞常量 | `cat.png`、`dog.png`、`slime.png`、`pixelPetManifest.ts`、`petGravityPhysics.ts`、`patch_pixel_pet_route_a.py` | `METRIC-A1` |
| **Phase A2** | 程序化解剖 `2×2` 统一与 4 项运行时 Bug 清零 | 恢复 `2×2` 耳/冠/胡须与纯水透内核；修复猫侧眸越界、小窗呼吸冻僵、史莱姆蓝体红脸、柴犬喘气发僵、史莱姆侧贴丢核 | `pixelPetExpressionPrimitives.ts`、`pixelPetDraw.ts`、`dogProfile.ts`、`slimeProfile.ts` | `METRIC-A2` |
| **Phase A3** | 桌面伴宠外围 UI 像素萌化与去 SaaS 化 | 气泡像素尖尾+硬投影+去折角+柴犬暖色皮肤；快捷回复物种配色；精简反应徽章与柔化试穿浮条 | `Live2DPetBubble.vue`、`Live2DPetQuickReply.vue`、`Live2DPet/index.vue` | `METRIC-A3` |
| **Phase A4** | 契约测试对齐、全量验证与真机三版视觉横评 | 更新 `METRIC-P3` 为 `2×2` 风格统一守卫、补齐 4 项 Bug 回归锁、跑通全量单测/ESLint/沙盒并实拍 Electron 对比图 | `pixelPetDraw.test.ts`、`Live2DPet*.test.ts`、`docs/PIXEL_PET_AND_ECOSYSTEM_OPTIMIZATION_PLAN.md` | `METRIC-A4` |

---

## 2. Phase A1：精灵表 `2×2` 回归、手术级补帧与几何契约同步

### 2.1 `08761ee` 母版实测基线（为什么必须“精准修补”而不是粗暴回滚）

对 `08761ee` 原始三张 PNG 的实测像素差异扫描揭示了 3 个必须处理、且仅需纯 `2×2` 手术即可根治的具体缺口：

| 物种 | `08761ee` 零差异死帧 / 近重合帧 | `08761ee` 已知视觉小瑕疵 | 路线 A `2×2` 处理方案 |
|---|---|---|---|
| **三花小猫** (`cat.png`) | 无 0px 死帧；最小帧差：`normal_0 ↔ normal_1` (`64px`)、`normal_1 ↔ special_0` (`48px`)、`normal_0 ↔ special_0` (`108px`) | `normal_1` / `happy_0` / `sad` 躯干差异偏小（`0~6px`），但在小猫上**切忌破坏饱满圆润的团子躯干** | 完整保留 `08761ee` 圆润奶油三花体态、铃铛红缎带、橘色额斑与 `action_0` 背身团子；仅在 `normal_1`（微呼气胸绒 + 铃铛轻摆）、`happy_0`（双前爪微抬雀跃 + 铃铛上提）、`sad`（微缩肩垂爪）、`special_0`（单爪轻抬好奇）做**纯 `2×2` 局部温和动作丰富**，绝不添加胸前深色圆环“按钮爪”或额头凹口。 |
| **元气豆柴** (`dog.png`) | **真死帧**：`normal_0 ↔ thinking` (`0px` 完全一致)；次近：`normal_0 ↔ normal_1` (`104px`) | ① `thinking` 零差异；② `action_0` 奶油白颊 `#FFF7EA` 上沿在 `y=32`，导致 `4×4` 眼睛半截跨在橘毛/白颊分界线；③ 遗留 16px `#F7A89E` 耳粉杂点 | ① 完整保留 `08761ee` 宽弧度抹茶围巾、饱满圆颊与无棱角圆头顶；② **`thinking`**：用纯 `2×2` 块面重绘歪头 + 单前爪轻搭耳旁/下巴的思考姿势；③ **`action_0`**：白颊 `#FFF7EA` 上沿按 `2×2` 网格上提 2 行（`y=32 → y=30`），保证双眼 100% 落在 `#FFF7EA` 上且 `pantExtended` 伸舌与绿围巾保持 ≥ 1 行净空；④ 清除 16px `#F7A89E` 杂点；⑤ 给 `normal_1` / `happy_0` / `sad` 做温和 `2×2` 围巾轻晃/垂肩补全。 |
| **果冻史莱姆** (`slime.png`) | **真死帧**：`normal_1 ↔ special_0` (`0px` 完全一致)；**隐性重合**：`normal_0 ↔ special_1` 仅差 `20px`（正是静态金星！） | ① `special_0` 零差异；② `special_1` 静态 `#FFE066`/`#E39A28` 金星既偏离纯粹水透设定又撞眼；③ `action_1` 窄水滴顶宽需配合紧凑 `2×2` 皇冠 | ① 完整保留 `08761ee` 泰拉瑞亚风平顶 `2×2` 高光条、透亮阶梯凝胶与饱满圆滑 `angry` 珊瑚红果冻（绝不加边缘散碎噪点或脸颊尖刺）；② **`special_0`**：用纯 `2×2` 绘制蓄力轻鼓泡/底边波纹跃动帧；③ **`special_1`（纯粹水透果冻）**：彻底移除静态金星像素，改为**晶透轻浮微耸顶 + 顶部纯白 `2×2` 水光折光闪点 + 弹性水波底边**（既 100% 纯粹水透，又与 `normal_0` 形成明显区分，杜绝新死帧）；④ 微调 `action_1` 水滴肩宽，让紧凑 `2×2` 皇冠稳稳落座 0 溢出。 |

### 2.2 本阶段执行清单

1. **检出母版与工具脚本替换**：
   - 从 `08761ee` 恢复 [cat.png](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/assets/pixel-pets/cat.png)、[dog.png](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/assets/pixel-pets/dog.png)、[slime.png](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/assets/pixel-pets/slime.png)。
   - 移除生成 `1×1` 超椭圆的旧脚本 [generate_pixel_pet_sprites.py](file:///d:/wsh_project/EchoMeta-public/frontend/scripts/generate_pixel_pet_sprites.py)，新增确定性纯 `2×2` 局部修补与自动质检脚本 `frontend/scripts/patch_pixel_pet_route_a.py`（所有写入像素均强制按 `2×2` 逻辑格执行，结束后自动输出每帧 `silhouetteByFrame`、帧差矩阵与非法色值校验）。
2. **同步色板与轮廓清单**（[pixelPetManifest.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/assets/pixel-pets/pixelPetManifest.ts#L120-L280)）：
   - 恢复 `08761ee` 原版高辨识暖调色板：
     - `cat`：`outline: '#3B2830'`, `body: '#FFF9F0'`, `shade: '#ECDBC9'`, `eye: '#2D202C'`
     - `dog`：`outline: '#3D261C'`, `body: '#F4A950'`, `shade: '#DA7F35'`, `eye: '#2B1B14'`
     - `slime`：`outline: '#163973'`, `body: '#57D0FF'`, `shade: '#2FA3F7'`, `eye: '#142952'`
   - 保留 `slime.emotionPaletteOverrides`（保证 `angry` 珊瑚红对比度 ≥ 3.0:1，配合 Phase A2 修复为仅 `bodyFrame === 'angry'` 生效）。
   - 用合并 `drawBaseSpeciesAttachmentsForMask` 后的实测 Alpha 边界精确更新全部 39 帧 `silhouetteByFrame`。
3. **同步 Phase 3 真实本体碰撞几何**（[petGravityPhysics.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/shared/petGravityPhysics.ts#L128-L136)）：
   - 将 `SPECIES_BASE_SILHOUETTES`（`cat` / `dog` / `slime`）精确同步至更新后的 `pixelPetManifest.ts` `normal_0` 轮廓，保证 Windows/macOS 窗口顶栏栖息与屏幕四边碰撞 1px 不差。
4. **验证 `pixelPetAnimation.ts` 帧路由**：
   - 确认 [pixelPetAnimation.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/pet/pixel/pixelPetAnimation.ts#L711-L712) 维持 `dog` `thinking` 直接路由至原生 `thinking` 帧（无需退回借用 `special_0`）。

### 2.3 Phase A1 验收标准 (`METRIC-A1`)

- **复古 `2×2` 纯净度**：三张精灵表全部 39 个单元格的 `2×2` 块均一率达到 **100%**（`nonUniformBlocks === 0`），彻底恢复复古软萌块面感。
- **0 死帧承诺**：每个物种全部 78 组帧对像素差异 **> 0**（建议所有帧对 ≥ `64px` 即 ≥ 16 个 `2×2` 块，避免 `normal_0 ↔ normal_1` 被强改得抖动失真，同时保证 `thinking`、`special_0`、`special_1` 等核心帧差异 ≥ `120px`）。
- **纯粹水透史莱姆**：`slime.png` 全部 13 帧中 `#FFE066` / `#E39A28` 等黄色星体像素严格为 **0**，且 `special_1` 与 `normal_0` 差异显著（≥ `120px`）。
- **柴犬 `action_0` 精准修复**：两只 `4×4` 眼睛全部像素 100% 落在 `#FFF7EA` 奶油白颊上，`pantExtended` 伸舌与下方 1 行均落在 `#FFF7EA`（0px 撞绿围巾），且全表 `#F7A89E` 杂点为 0。
- **几何与碰撞 1px 对齐**：39 帧 `silhouetteByFrame` 与真实 Alpha + 默认附着件 1px 不差，Phase 3 `SPECIES_BASE_SILHOUETTES` 6 档缩放测试全通过。

---

## 3. Phase A2：程序化解剖 `2×2` 统一与 4 项运行时 Bug 清零

### 3.1 程序化耳/冠/胡须与内核统一（[pixelPetExpressionPrimitives.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/pet/pixel/pixelPetExpressionPrimitives.ts)）

1. **回归 `08761ee` 厚实 `2×2` 耳朵、皇冠与短胡须**：
   - `drawCatEars`（`L339-L515`）：还原为 `08761ee` 饱满软圆的 `2×2` 三花猫耳（左棕右橘、背身镜像、统一 `#3B2830` 深可可轮廓，保留 5 种耳姿：`upright` / `perked` / `twitch` / `airplane` / `droop`）。
   - 猫胡须（`L284-L327`）：还原为 `08761ee` 简洁可爱的 `3×1` 软萌短须，保留 5 种动态姿态（`level` / `up` / `bounce` / `droop` / `bristle`）。
   - `drawDogEars`（`L646-L790`）：还原为 `08761ee` 圆润厚实的 `2×2` 柴犬三角耳（统一 `#3D261C` 深焦糖轮廓、暖橘 `#F4A950` 与 `#DA7F35`，保留 6 种耳姿含 `shiba-ears-droop-twitch` 梦跑耳尖微抖）。
   - `drawSlimeCrown`（`L919-L1032`）：还原为 `08761ee` 饱满复古 `2×2` 迷你小皇冠（统一 `#163973` 深海蓝轮廓，生气珊瑚红帧切 `#591228`），同时保留 **`bodyFrame === 'action_1'` 的紧凑版 `2×2` 皇冠**（宽 14px，确保水滴顶 0 溢出）。
2. **纯粹水透史莱姆内核（`drawSlimeCore`，`L1034-L1110`）**：
   - 将 `core-spark` 的黄色光核（`rgba(255, 244, 184, 0.62)` / `#FFF9D6`）替换为**纯粹水透晶光气泡**（`rgba(216, 248, 255, 0.78)` + `#FFFFFF` 纯白水光折光十字点），彻底贯彻纯粹水透果冻视觉。
   - 新增 **`core-glow` 渲染分支**（对应 Bug 4 修复）：为贴边状态提供轻盈纯净的冰蓝水光核，不再丢失内核。
3. **保留并色板同步 Phase 1/2 交互专属附着层**：
   - **`paws-paddle-a/b`（`L595-L625`）**：**关键细节**——把遮罩 `happy_1` 胸部的填充色从 `41ab95b` 色板（`#FFF5E6` / `#F3A248` / `#382016`）同步回 `08761ee` 柴犬底图实色（`#FFF7EA` / `#F4A950` / `#3D261C`）及原版宽弧度抹茶围巾坐标，避免悬空蹬爪时胸口出现色块补丁！
   - **`dream-paw-a/b`（`L627-L643`）**：爪垫轮廓与奶油底同步为 `#3D261C` / `#FFF7EA`。
   - 保留 `headpat-bliss`（摸头双重粉腮）、`core-split-a/b`（分裂回弹双水珠核）、`air-righting`（猫空中翻正风纹）。
4. **修复猫冷战回头侧眸越界 Bug**（`drawCatSideGlanceOverlay`，`L115-L130`）：
   - 当前侧眸画在 `gx = anchors.rx + 4`（`x=42..45`）、胡须延伸到 `x=50`（越过右轮廓 1px 且撞进背部棕斑）。
   - 将侧眸内收至 `action_0` 奶油白脸颊安全区，胡须缩短至 `2px` 并严格留在轮廓边界以内，确保傲娇侧眸干净可读。

### 3.2 四项运行时视觉/动态 Bug 精准清零

| 编号 | 定位文件与行号 | 根因 | 路线 A 精准修复方案 |
|---|---|---|---|
| **Bug 1：小窗呼吸冻僵** | [pixelPetDraw.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/pet/pixel/pixelPetDraw.ts#L372-L407) `resolveQuantizedRenderTransform` | `scale <= 2` 时将 `\|scale - 1\| <= 0.04` 全部强钳为 `(1, 1)`，导致猫/狗待机呼吸、打盹、揣手睡与喘气彻底静止 | 保留低缩放防像素爬行量化（不产生小数缩放撕裂），当微呼吸缩放被钳平到 `(1, 1)` 且存在明显呼吸振幅（如 `\|scaleY - 1\| >= 0.012`）时，转换为**整数网格 `1px` 轻柔垂直起伏（向上 `offsetY` 补偿）**或在 `scale <= 2` 下平滑保留帧交替节奏，让 `0.25×` / `0.5×` 小窗既清晰锐利又有呼吸生命感。 |
| **Bug 2：史莱姆蓝体红脸串色** | [pixelPetDraw.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/pet/pixel/pixelPetDraw.ts#L232-L255) `resolveEffectivePalette` + [pixelPetExpressionPrimitives.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/pet/pixel/pixelPetExpressionPrimitives.ts#L160-L164) | 只要 `plan.emotion === 'angry'` 就强制切暗红酒红五官，导致生气状态下播放蓝色身体帧（`yawn` / `mini_stretch` / `poke_squish_boing` / `poke_pancake_burst`）时变成“蓝身红脸” | `angry` 珊瑚高对比色板覆写与腮红高光判定**严格绑定 `plan.bodyFrame === 'angry'`**（真正渲染珊瑚红本体帧时才覆写）；蓝色本体帧始终保持水蓝系五官与粉透腮红。 |
| **Bug 3：柴犬开心喘气发僵** | [dogProfile.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/pet/pixel/species/dogProfile.ts#L267-L284) `dog_happy_panting` | 节拍从 `140ms` 放慢到 `170ms` 且删掉 `extraOffsetY` 弹跳，元气小狗显得偏呆板 | 恢复 `140ms` 轻快节拍与 `wag ? -1 : 0` 软萌微弹；继续由 `headpat_lean_in` 的眯眼 + `headpat-bliss` 双重粉腮与 `dog_happy_panting` 做鲜明区分。 |
| **Bug 4：史莱姆贴侧边丢失核心** | [slimeProfile.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/pet/pixel/species/slimeProfile.ts#L97) `sideCling` | `sideCling` 硬传 `'crown-bob:core-glow'`，但渲染层未识别 `'core-glow'` 且覆写了情绪核心 | 在 `drawSlimeAnatomyLayer` / `drawSlimeCore` 正式支持 `'core-glow'` 纯净水光核，并在 `sideCling` 时依据当前情绪保留 `angry/sad/happy` 的核心语义（生气保持 `core-pulse`，低落保持 `core-sink`，平静/开心展现 `core-glow`）。 |

### 3.3 Phase A2 验收标准 (`METRIC-A2`)

- **全 60 基础态 + 状态机全组合 `[0..64]` 零越界**（含修复后的猫 `side-glance` 与柴犬 `paws-paddle`）。
- **VFX 0px 重叠（`METRIC-P5`）**：全部 39 帧 × 全部 `2×2` 耳/冠姿态 × 8 格 VFX 保持 0 像素遮挡。
- **4 项 Bug 专项回归测试全绿**：
  1. `scale = 2` 时微呼吸具备可感知的整数 1px 节律输出且无非整数像素爬行；
  2. `slime` 在 `emotion='angry'` + `bodyFrame='normal_0'` 时使用蓝色标准色板，仅 `bodyFrame='angry'` 时切珊瑚对比色板且对比度 ≥ `3.0:1`；
  3. `dog_happy_panting` 呈现 `140ms` 节拍与 `-1/0` 垂直微弹，且与 `headpat_lean_in` 视觉签名保持显著差异；
  4. `slime` `sideCling` 状态下内核像素数 > 0 且无黄色星体像素。

---

## 4. Phase A3：桌面伴宠外围 UI 像素萌化与去 SaaS 化

### 4.1 对话气泡萌化重构（[Live2DPetBubble.vue](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/views/Live2DPet/components/Live2DPetBubble.vue)）

1. **像素对话气泡造型（去 SaaS 卡片感）**：
   - 将 `1px` 细灰框 + `0 10px 26px` 大面积虚化投影改为 **`2px solid` 物种轮廓色边框 + 紧凑硬朗像素风偏移投影（`0 3px 0 <species-shadow>`）**，与 `2×2` 复古像素宠物浑然一体。
   - **移除 `.style-cat::before` 左上角便签折角**（此前像 Office 便利贴而非猫猫说话），恢复四边圆润可爱圆角。
   - **增加底部居中像素对话尖尾（指向桌宠头顶）**：采用外部包裹或 `::after` + `::before` 双层三角形（外框描边 + 内底填充），确保气泡主体 `overflow` 仅作用于文本滚动容器而不裁切尖尾；在 `isTopTight` / 极小 `isCompact` 窗口自动隐藏或缩小尖尾避免溢出。
2. **三物种和谐配色升级**：
   - **小猫（`.style-cat`）**：暖奶油羊皮底 `#FFF9F0` + 可可描边 `#3B2830` + 草莓玫红微交互高亮 `#C43D54` + 暖褐偏移投影 `rgba(59, 40, 48, 0.18)`。
   - **小狗（`.style-dog`）**：**替换原本冷调撞色的 `#43b398` 青绿框**，改为**豆柴暖奶油底 `#FFFBF2` + 焦糖可可描边 `#6E4328` / `#C97E36` + 暖橘投影**，仅在悬浮高亮或小圆点徽标处点缀一抹柔和抹茶绿 `#3FA488`，与豆柴的橘毛 + 抹茶围巾完美呼应。
   - **史莱姆（`.style-slime`）**：晶透水蓝半透底 `rgba(236, 250, 255, 0.94)` + 深海蓝描边 `#163973` / `#3BB8F2` + 冰蓝偏移投影。
3. **细节克制化**：
   - 弱化 `.pet-bubble-handoff-hint`（`↗`）默认不透明度与字号权重（平时柔和低干扰，hover 时清晰浮现），去除后台工具条感。
   - 收窄 `isTopTight` 回退高度上限（如 `FALLBACK_MAX_HEIGHT_CAP_PX` 适度收敛）并保持现有 `bubbleMaxBottomPx` 防压头计算不破坏。

### 4.2 快捷回复条物种主题化（[Live2DPetQuickReply.vue](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/views/Live2DPet/components/Live2DPetQuickReply.vue)）

- 新增可选 `pixelStyle?: PixelPetStyle` prop（并在 [Live2DPet/index.vue](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/views/Live2DPet/index.vue) 中传入当前宠物物种）。
- 将写死的通用冷蓝 `#5277ff`（边框、输入底色、发送按钮、“打开聊天”芯片）升级为三物种专属 CSS 变量主题：
  - `cat`：可可描边 `#3B2830` + 温暖珊瑚粉发送钮 `#D95F76`；
  - `dog`：暖焦糖描边 `#8A5432` + 豆柴暖橘发送钮 `#DF8334`；
  - `slime`：深海蓝描边 `#1E5B9E` + 晶透天蓝发送钮 `#2FA3F7`。
- 统一采用 `2px` 轻复古描边与紧凑偏移投影，与气泡视觉风格一致。

### 4.3 反应徽章与试穿浮条精简化（[Live2DPet/index.vue](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/views/Live2DPet/index.vue#L1429-L1520)）

- **`.pet-reaction-badge` 减噪**：去掉“👀 静默陪看 / ✨ 轻轻点头 / 🎉 悄悄加油 / 💭 轻轻叹气”这类悬浮在桌宠头顶的长解说文字，默认改为**精巧微气泡图标芯片**（如 `👀` / `✨` / `🎉` / `💭`，保留完整中文 `title` / `aria-label` 与极紧凑 `padding`，仅在必要时用极短词），不再在桌宠头顶贴“系统日志条”。
  - *前置校验*：同步检查 [Live2DPet.test.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/views/Live2DPet/Live2DPet.test.ts) 是否对反应徽章文字有断言，若测试校验可访问名或文本，保证语义测试同步清晰更新。
- **`.pet-tryon-pill` 柔化**：接入三物种柔和配色变量、缩减胶囊高度与冷蓝 `#5277ff` 强对比按钮，避免试穿预览时像一块生硬横条压在桌宠脚底。

### 4.4 Phase A3 验收标准 (`METRIC-A3`)

- [Live2DPetBubble.test.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/views/Live2DPet/components/Live2DPetBubble.test.ts)、[Live2DPetQuickReply.test.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/views/Live2DPet/components/Live2DPetQuickReply.test.ts)、[Live2DPet.test.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/views/Live2DPet/Live2DPet.test.ts) 100% 通过。
- 三物种气泡在 `0.25×` / `0.5×` / `1.0×` / `1.5×` 缩放档位下均无尖尾裁切、无文本溢出、无遮挡宠物面部核心五官。
- 快捷回复条与试穿浮条在三物种切换时即时同步对应暖色/水蓝皮肤，页面中不再残留不协调的默认冷蓝 `#5277ff` 硬块。

---

## 5. Phase A4：测试契约更新、全量验证与真机三版视觉横评

### 5.1 测试契约精确对齐（[pixelPetDraw.test.ts](file:///d:/wsh_project/EchoMeta-public/frontend/src/renderer/src/pet/pixel/pixelPetDraw.test.ts)）

1. **`METRIC-P3` 重构（`L1055-L1150`）**：
   - 原断言强制 `nonUniformRatio >= 0.25`（锁定 `1×1` 精细底图），路线 A 将其改为**“复古 `2×2` 风格统一性守卫”**：断言三张底图全部 39 帧保持严格 `2×2` 逻辑块对齐（`nonUniformBlocks === 0`），彻底防止未来无意混入锯齿/散点像素。
   - 更新 VFX 轮廓重着色断言：动态解析 `getPixelPetManifest('cat').palette.outline`（即回归后的 `#3B2830`），不再写死旧 `#35212B`。
   - 更新低缩放量化断言：验证 `scale <= 2` 下防爬行且不再“呼吸冻死”。
2. **`METRIC-P1` / `METRIC-P2` 合理化校准（`L978-L1052`）**：
   - `METRIC-P1`（0 死帧）：继续强锁每个物种全部 78 组帧对**严禁出现 0px 死帧**，并按 `2×2` 复古呼吸帧合理设定最小帧差下限（防止为了凑高像素差被迫破坏团子圆润轮廓）。
   - `METRIC-P2`（动作辨识度）：强锁核心表情与动作帧（`happy_0` / `sad` / `thinking` / `special_0` / `special_1` / `sleep` / `action_0` / `action_1`）在躯干/头/肢区具备真实动作差异。
3. **`METRIC-P6` 色值同步与新守卫（`L1370-L1546`）**：
   - 柴犬 `action_0` 眼落奶油白颊与伸舌净空断言从 `#FFF5E6` 同步为 `08761ee` 原版 `#FFF7EA`（`[0xff, 0xf7, 0xea]`）。
   - 保留并强化史莱姆 `special_1` 0 黄色星体像素 + 全内核 0 眼碰撞 + 睡嘴不入底阴影 + `action_1` 紧凑皇冠 0 溢出 + 缩略图 0 杂泡。
   - 新增 Phase A2 的 **4 项运行时 Bug 专属回归测试用例**。
4. **文档双向索引更新**：
   - 在 [PIXEL_PET_AND_ECOSYSTEM_OPTIMIZATION_PLAN.md](file:///d:/wsh_project/EchoMeta-public/docs/PIXEL_PET_AND_ECOSYSTEM_OPTIMIZATION_PLAN.md) 顶部追加一条简明修订注记，注明视觉呈现层已按路线 A 演进至本文档，Phase 0 / 2 / 3 生态与物理基线保持有效。

### 5.2 全量验证与真机实拍验收（`METRIC-A4`）

全部执行完毕后，按以下 4 层门禁闭环验收：

1. **前端全量 Vitest**：`npm run test`（全部 67+ 测试文件 / 330+ 用例 100% PASS，含渲染、动画、状态机、物理、气泡、快捷回复、桌宠页）。
2. **代码规范与类型检查**：前端严检 `eslint`（0 errors / 0 warnings）与 TypeScript `typecheck` 零报错。
3. **Electron 沙盒与后端冒烟**：`npm run test:sandbox` 全绿；抽检后端相关 pytest 确认 0 回归。
4. **真机 Electron 渲染实拍三版横评**：
   - 通过本地临时脚本驱动真实 Electron Chromium 渲染三只桌宠在 **待机 (`normal`)、开心 (`happy`)、思考 (`thinking`)、生气 (`angry`)、睡觉 (`sleep`)、`0.5×` 小窗、以及带物种气泡 + 快捷回复** 下的高清截图；
   - 输出并排对比拼图（`08761ee` 原版 vs `41ab95b` 现版 vs **路线 A 新版**）到会话 `scratch/` 目录并人工逐帧视觉目检，确认既找回了 `08761ee` 的软萌团子灵魂，又彻底消除了所有旧死帧、串色、冻僵与 SaaS 卡片违和感。

---

## 6. 关键风险点与规避策略

| 风险点 | 潜在后果 | 规避措施 |
|---|---|---|
| **为满足旧 `METRIC-P2` 150px 躯干差强行大改 `normal_1`** | 导致待机呼吸帧躯干剧烈跳变、破坏团子圆润感 | 明确区分“温和呼吸帧 (`normal_1`)”与“强姿态切换帧 (`thinking`/`action_*`/`sleep`)”的差异阈值，保持待机柔和自然 |
| **`slime.png` `special_1` 去金星后与 `normal_0` 重合** | 意外引入新的 0px 死帧，破坏 `METRIC-P1` | 在 Phase A1 直接为 `special_1` 绘制独立的纯粹水透晶光微跃帧，由 `patch_pixel_pet_route_a.py` 强制校验帧差 ≥ `120px` |
| **`paws-paddle-a/b` 遗留 `41ab95b` 浅橘/米白色值** | 柴犬悬空蹬爪时胸口露出色差补丁块 | 在 Phase A2 显式同步 `paws-paddle-a/b` 与 `dream-paw-a/b` 到 `08761ee` 的 `#FFF7EA` / `#F4A950` / `#3D261C` 与宽抹茶围巾坐标 |
| **气泡 `overflow: hidden` 裁掉底部像素尖尾** | 尖尾不可见或被截断 | 将圆角裁剪/文本截断留在内层文本容器，外层 `.pet-bubble` 允许 `overflow: visible` 承托 `::before`/`::after` 尖尾，并在单元测试检查尺寸边界 |
| **反应徽章改极简后击穿既有 UI 测试文案断言** | `Live2DPet.test.ts` 断言失败 | 修改前先检索全部测试对 `REACTION_BADGE_LABELS` / `静默陪看` 的引用，保留语义 `aria-label` 与 `data-reaction-kind` 并在 Phase A3 同步测试 |

---

## 7. 执行建议

- **推荐节奏**：由于 4 个阶段均集中在前端桌宠渲染与交互层且边界清晰，可直接选择：
  - **逐阶段推进**：先执行 **Phase A1 + A2**（像素本体与动态 Bug 全部落定并先看三宠素颜实机图），再执行 **Phase A3 + A4**（气泡/浮层萌化 + 全量验收）；或
  - **一次连贯执行**：按 `Phase A1 → A2 → A3 → A4` 完整交付后统一出真机横评对比图供你验货。
