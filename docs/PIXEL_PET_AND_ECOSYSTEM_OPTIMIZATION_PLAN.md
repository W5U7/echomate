# EchoMate 三桌宠像素表现与全栈生态链精细化优化规划方案

> **文档状态**：Phase 0–3 全栈生态与双平台桌面物理基线已全部落地；**视觉呈现层已按路线 A（复古 `2×2` 软萌回归与全栈精修）演进**，最新像素美学、运行期渲染修复及外围 UI 规范请以 [PIXEL_PET_ROUTE_A_CUTENESS_RESTORATION_PLAN.md](./PIXEL_PET_ROUTE_A_CUTENESS_RESTORATION_PLAN.md) 为准（本文档中的 Phase 0 / Phase 2 / Phase 3 全栈生态链与双平台物理基线持续有效）  
> **适用对象**：前端渲染与交互（Electron / Vue 3 / Canvas2D）、后端角色运行时与主动陪伴（FastAPI / PostgreSQL / Redis / SSE）、像素美术与策划团队  
> **核查基线**：基于仓库实测 PNG RGBA 字节解析、源码逐行审计及可核验外部调研整理

---

## 0. 文档定位与四环追溯约定

本文档针对 EchoMate 当前内置的三个像素桌宠——**像素小猫（`cat` / `pixel-cat`）**、**像素小狗（`dog` / `pixel-dog`）**与**像素史莱姆（`slime` / `pixel-slime`）**，系统性盘点内部技术边界、逐宠拆解像素表现与全栈生态链问题、对照可核验的外部工程与交互设计案例，并输出可落地的分宠优化方案与仓库驱动的客观验收标准。

为保证**「问题拆解 → 外部调研 → 优化方案 → 验收标准」**四环严格一一对应、不遗漏任何一只桌宠或生态链路环节，全篇统一采用以下编号体系：

| 编号前缀 | 语义域 | 涵盖范围 |
|---|---|---|
| `SH-P1..SH-P7` | **共性像素与交互 UI 问题** | 跨三宠共享的 Canvas2D 渲染管线、混分辨率、缩略图、阴影、`64×64` 越界/碰撞、口型与桌面 UI 缺陷 |
| `CAT-P1..P4` / `DOG-P1..P4` / `SLIME-P1..P4` | **分宠像素表现问题** | 各自精灵表帧分化度、冗余死帧、程序化解剖碰撞、色板对比度、半透明与物理动画匹配问题 |
| `SH-E1..SH-E7` | **共性全栈生态链断层** | 跨三宠共享的 `model_id` 哑字段、创建模板脱钩、双向反馈盲区、主动调度分裂、记忆/世界书不对称与风格覆盖撕裂 |
| `CAT-E1..E5` / `DOG-E1..E5` / `SLIME-E1..E5` | **分宠生态链问题** | 各自性格/节律/物理/交互机制与后端人设、主动策略、VLM 观察、主聊情绪同步及气泡 UX 的断裂点 |
| `E1..E8` | **可核验外部参考来源** | Pixel Art / Canvas2D 规范、桌宠架构与环境感知、AI 伴侣主动参与分级与情感养成范式（附完整 URL） |
| `OPT-SH-*` / `OPT-{CAT,DOG,SLIME}-{P,E}*` | **精细化优化方案** | 每条均显式标注 `回溯对应`（关联问题编号 + 外部参考编号）与 `适配性与前置调整条件` |
| `METRIC-P1..P10` / `METRIC-E1..E8` | **客观验收标准** | 绑定仓库具体 `vitest` / `pytest` / RGBA 检验入口与定量通过线，附 Phase 0~3 分阶段路线图 |

---

## 第 1 章：内部技术基线与架构约束盘点

本章所有数据均直接取自仓库现有源码与 PNG 像素原始字节解析，作为后续可行性校验与前置条件判定的唯一内部技术基线。

### 1.1 像素资产实测基线

当前桌宠视觉资产位于 `frontend/src/renderer/src/assets/pixel-pets/`，包含 3 张物种横向精灵表与 1 张共享 VFX 精灵表：

| 文件路径 | 实测尺寸 (px) | 格式 / 位深 | 文件大小 | 网格拆分 | 实测色板与分辨率特征 |
|---|---|---|---|---|---|
| `frontend/src/renderer/src/assets/pixel-pets/cat.png` | `832 × 64` | RGBA 32-bit (`colorType=6, bitDepth=8`) | 2,239 B | 13 帧 × `64×64` | **18 个唯一 RGBA**；全二值 Alpha（半透明像素 `semi=0`）；**0 个非 `2×2` 均一块**（实质为 `32×32` 逻辑网格 2× 放大） |
| `frontend/src/renderer/src/assets/pixel-pets/dog.png` | `832 × 64` | RGBA 32-bit (`colorType=6, bitDepth=8`) | 2,019 B | 13 帧 × `64×64` | **13 个唯一 RGBA**；全二值 Alpha（`semi=0`）；**0 个非 `2×2` 均一块**（实质为 `32×32` 逻辑网格 2× 放大） |
| `frontend/src/renderer/src/assets/pixel-pets/slime.png` | `832 × 64` | RGBA 32-bit (`colorType=6, bitDepth=8`) | 1,911 B | 13 帧 × `64×64` | **25 个唯一 RGBA**；凝胶本体含半透明通道（`alpha=232..248`），描边/高光/金星为 `alpha=255`；**0 个非 `2×2` 均一块**（实质为 `32×32` 逻辑网格 2× 放大） |
| `frontend/src/renderer/src/assets/pixel-pets/vfx-sheet.png` | `128 × 16` | RGBA 32-bit (`colorType=6, bitDepth=8`) | 457 B | 8 格 × `16×16` | **原生 `1×1` 像素精度**（`210 / 512` 个 `2×2` 块非均一）；全二值 Alpha（`semi=0`）；统一深灰蓝描边 `#252B3B` |

> **关键内部事实**：
> 1. **“去头件化”模块化底图设计**：三张 PNG 底图已主动剥离动态物种解剖部件（猫耳/猫须、柴犬耳/豆豆眉/湿鼻、史莱姆皇冠/凝胶核）与面部五官（眼/眉/腮红/嘴），运行时由 `pixelPetExpressionPrimitives.ts` 通过整数 `ctx.fillRect` 在 `[0..63]` 坐标系实时叠加，从而支撑 `4 种活动 × 5 种情绪 = 60 种基础组合` 及物种专属微待机动画。
> 2. **底层“伪 `64×64`（实为 `32×32` 2× 放大）”事实**：`cat.png`、`dog.png`、`slime.png` 全部 39 个单元格中，按 `2×2` 对齐的 4 个子像素 **100% 完全相同**（`non-2x2-uniform = 0`），最细描边与最小色块均为 `2×2`；而程序化五官（`pixelPetExpressionPrimitives.ts`）、粒子（`pixelPetParticles.ts`）与 `vfx-sheet.png` 则按原生 `1×1` 密度绘制。
> 3. **共享 `vfx-sheet.png` 实测组成**（8 格 × `16×16`）：
>    - `0: thought_1` `(1,1)..(14,15)`（157 px：`#252B3B`:48, `#FFFFFF`:105, `#5277FF`:4）
>    - `1: thought_2` `(1,1)..(14,15)`（157 px：`#252B3B`:48, `#FFFFFF`:101, `#5277FF`:8）
>    - `2: thought_3` `(1,1)..(14,15)`（157 px：`#252B3B`:48, `#FFFFFF`:97, `#5277FF`:12）
>    - `3: error_bang` `(1,1)..(15,15)`（149 px：`#252B3B`:36, `#E04652`:99, `#FFFFFF`:14）
>    - `4: happy_sparkle` `(2,2)..(15,12)`（83 px：`#252B3B`:45, `#FF6FAE`:29, `#FFD166`:8, `#FFFFFF`:1）
>    - `5: angry_vein` `(2,2)..(13,13)`（100 px：`#252B3B`:56, `#E04652`:44）
>    - `6: sad_tear` `(3,1)..(13,15)`（91 px：`#252B3B`:30, `#4BD2FF`:57, `#FFFFFF`:4）
>    - `7: disappointed_sweat` `(4,2)..(12,14)`（67 px：`#252B3B`:26, `#76B7FF`:39, `#FFFFFF`:2）

---

### 1.2 Canvas2D 5 层渲染管线、测试强约束与整数 `zoom` 换算

#### 1.2.1 5 层渲染管线（`pixelPetDraw.ts` L187-288）

1. **全局像素化锁定**：`ctx.imageSmoothingEnabled = false`（L202），配合 `PixelPetStage.vue`（L256-257）CSS `image-rendering: pixelated; image-rendering: crisp-edges`。
2. **Layer 1 接触阴影**：固定绘制于 `destY + Math.round(60 * scale)`，宽 `Math.round(32 * plan.shadowScaleX * sx * scale)`、高 `Math.max(1, Math.round(3 * scale))` 的单一纯色矩形 `rgba(24, 34, 64, 0.18)`（L205-210）。
3. **Layer 2 底图精灵与异常叠加**：以底部中心 `(destX + 32 * scale, destY + 60 * scale)` 为变换枢轴执行 `ctx.scale(sx, sy)` 挤压拉伸（L213-222），调用 `ctx.drawImage` 裁绘 `64×64` 帧；若 `plan.dangerTint === true`（仅 `error` 突发帧），在 `manifest.silhouetteByFrame[bodyFrame]` 矩形区直接叠绘 `rgba(198, 66, 66, 0.18)`（L243-252）。
4. **Layer 3 程序化物种解剖与表情**：`drawFacialExpressionLayer`（L487-555）依次绘制 `drawSpeciesAnatomyLayer`（耳/须/豆豆眉/湿鼻/皇冠/内核）、`isBackFacingFrame` 短路判断（当前仅 `cat` `action_0` 提前返回，省略正面五官）、`drawSpeciesCheeks`、`drawEyePair`、`drawBrowPair`、`drawMouth`。
5. **Layer 4 & Layer 5 VFX 与粒子**：执行 `ctx.restore()` 脱离身体挤压坐标系后，在固定锚点 `vfxPrimaryX/Y + vfxBobY`、`vfxSecondaryX/Y - vfxBobY` 绘出 `16×16` VFX（L263-282），最后调用 `renderPixelParticles`（`pixelPetParticles.ts` L110-136）按整数网格取整 `Math.round(p.x/y)` 并通过 `ctx.globalAlpha` 淡入淡出。

#### 1.2.2 仓库既有测试强约束清单

后续任何像素素材重构、渲染管线改动或状态机调整，均必须直面以下由现有自动化测试锁定的刚性约束：

| 约束项 | 源码与测试依据 | 约束内容与工程影响 |
|---|---|---|
| **`silhouetteByFrame` 精确一致** | `pixelPetManifest.ts` L155-263；`pixelPetDraw.test.ts` L337-394 | 全部 39 帧 PNG Alpha 与 `drawBaseSpeciesAttachmentsForMask`（`pixelPetExpressionPrimitives.ts` L151-213）合并后的精确外接矩形必须与 `manifest.silhouetteByFrame` **1 像素不差**。修改底图轮廓或耳/皇冠默认坐标须同步更新 manifest。 |
| **`[0..64]` 边界严格钳位** | `clampPixelPetTransform`（`pixelPetDraw.ts` L101-185）；`pixelPetDraw.test.ts` L176-277, L396-571；`speciesStateMachine.test.ts` L526-551, L798-885 | 围绕枢轴 `(32, 60)` 钳位所有 `(offsetX, offsetY, scaleX, scaleY)`，确保 60 基础状态、状态机全组合及程序化 `fillRect` **严禁越出 `[0..64]` 网格**（容差 `<= 0.05`）。因此当前架构无法向 `64×64` 网格外绘制高跳、长尾或超框头顶特效。 |
| **粒子池上限与绘制预算** | `MAX_PIXEL_PARTICLES = 8`（`pixelPetParticles.ts` L39）；`pixelPetDraw.test.ts` L301-335；`speciesStateMachine.test.ts` L521, L601 | FIFO 淘汰上限 8 颗；单个粒子 `fillRect` 次数受测试门限保护（如 `paw_note` / `gel_drop` `<= 8` 次 `fillRect`）。 |
| **4 档自适应帧率节拍** | `pixelPetFramePacing.ts` L11-43 | `14ms`（活跃/非 idle/有粒子/反应）、`32ms`（深睡+粒子）、`40ms`（平静待机/打盹/`cat_ignore_turnaway`）、`65ms`（无粒子深睡），切后台 `document.hidden` 挂起 rAF。 |
| **状态机收敛与 Boltzmann $\chi^2$** | `speciesStateMachine.test.ts` L91-105, L191-235, L513-563 | ① 限时状态（含串联冷却 `poke_hiss -> cat_ignore_turnaway`、`poke_pancake_burst -> slime_jiggle_settle`）须在 `<= 4000ms` 内收敛回基础状态；② 三物种各自至少 3 个互不相交独占状态；③ 4 语义桶 Boltzmann 采样卡方检验 `p < 0.001`（$\chi^2 > 16.27$）且最大桶占比差 `>= 15%`；④ 非 `cat` 严禁输出 `mouthStyleOverride === 'cat-w'`。 |

#### 1.2.3 Electron 窗口尺度与整数 `zoom` 换算表

由 `live2DPetGeometry.ts`（L5-21）与 `computePixelPetLayout`（`pixelPetHitMask.ts` L26-67）决定，基准桌宠窗 `360 × 520` CSS px 乘以 `LIVE2D_PET_SCALE_OPTIONS`（`[0.25, 0.5, 0.8, 1, 1.2, 1.5]`），在 `variant='pet'` 下按 `bubbleReservePx = Math.round(safeH * 0.29)` 与 `zoom = Math.max(1, Math.floor((Math.min(safeW, availableHeight) * 0.82) / 64))` 换算：

| 缩放档位 | 窗口尺寸 (CSS px) | `bubbleReservePx` | `availableHeight` | 整数 `zoom` | `64×64` 渲染区 (CSS px) | 1 个底图 `2×2` 块占 CSS px |
|---|---|---|---|---|---|---|
| `0.25×` | `90 × 130` | `38` | `92` | `1` | `64 × 64` | `2 × 2` CSS px |
| `0.50×` | `180 × 260` | `75` | `185` | `2` | `128 × 128` | `4 × 4` CSS px |
| `0.80×` | `288 × 416` | `121` | `295` | `3` | `192 × 192` | `6 × 6` CSS px |
| `1.00×` | `360 × 520` | `151` | `369` | `4` | `256 × 256` | `8 × 8` CSS px |
| `1.20×` | `432 × 624` | `181` | `443` | `5` | `320 × 320` | `10 × 10` CSS px |
| `1.50×` | `540 × 780` | `226` | `554` | `6` | `384 × 384` | `12 × 12` CSS px |
| `preview` | 预览画布容器 | `0` | 视容器而定 | `max(2, floor(min(W,H)*0.72/64))` | 整数倍居中 | 随 `zoom` 变化 |

---

### 1.3 Electron 透明窗体、命中掩码与物种重力物理边界

1. **透明穿透与动态命中掩码**（`PixelPetRendererAdapter.ts` L83-133, L368-406；`pixelPetHitMask.ts` L104-188；`live2DPetWindowController.ts` L415-419）：
   - 每帧从缓存或离屏 `64×64` 画布读取 PNG Alpha 并合并 `drawBaseSpeciesAttachmentsForMask`，执行半径 `PIXEL_HIT_MASK_DILATION_RADIUS = 2` 的邻域膨胀；
   - `hitTestPixelPet` 使用逆变换 `(offsetX, offsetY, scaleX, scaleY)` 围绕 `(32, 60)` 反算网格坐标，并附加检测 `activeVfxRects`（`±4px` 边距），结果通过 `setIgnoreMouseEvents(ignored, { forward: true })` 实时切换窗体鼠标穿透；
   - **手势与部位识别边界**：`petPointerGestures.ts`（L45-98）与 `speciesGestureProfile.ts` 仅凭垂直网格比例 `headZoneGridTop..Bottom` 区分“摸头区”与“非头区”，**不存在分部位子掩码**（无法区分下巴、肚皮、尾巴或史莱姆皇冠）。
2. **物种重力物理引擎边界**（`live2DPetGravityPhysics.ts` L65-240）：
   - Electron 主进程以 `16ms` tick 驱动整个透明 `BrowserWindow` 运动并发送 `physics-event` 给 `SpeciesStateMachine`。三物种已建差异化物理参数：
     - `cat`（L66-79）：重力 `2300`，落地回弹 `0.46`，急刹滑行阻尼 `floorSlideDecay: 0.015`，独有高空撞墙反跳 `wallKickVy: -140`；
     - `dog`（L80-93）：重力 `2420`，落地回弹 `0.52`，高切向保持 `0.88`，`wallKickVy: 0`；
     - `slime`（L94-108）：低重力 `2050`，高弹果冻系数（`floorRestitution: 0.72`、`wallRestitution: 0.80`、`ceilingRestitution: 0.54`），低摩擦长滑行 `floorSlideDecay: 0.16`。
   - **几何碰撞局限**：物理引擎只感知显示器 `workArea` 四边且按整窗矩形（含透明留白和顶部 `bubbleReservePx`）判定碰撞，仅底部通过 `footInsetY = max(4, round(H*0.03))` 抵消底边距；左右两侧 `~52 CSS px` 透明留白会导致宠物本体尚未触及屏幕边缘就提前反弹，且未感知第三方应用窗口边界。

---

### 1.4 前后端全栈生态链数据流拓扑与状态所有权边界

#### 1.4.1 端到端数据流拓扑

```text
[1. 伙伴创建 & 人格起点]
  CreateCharacter.vue (personaTemplates.ts)
    └─ POST /characters + PATCH /characters/{id}
       (仅写 system_prompt / speaking_style / personality_traits；model_id 保持 'default')
         │
         ▼
[2. 伙伴配置 & 全局桌面设置]
  DetailedConfigCard.vue + rules.ts + useCharacterProfileEditor.ts
    ├─ reply_strategy.live2d.{model_id, proactive_frequency, proactive_screen_observation, quiet_hours}
    ├─ ScreenObservationWindowPicker.vue ──▶ IPC screenObservation.setCaptureSettings (会话内存态白名单)
    ├─ DesktopSettingsPanel.vue ──▶ localStorage(followChatWithPet, themeMode) + IPC live2dPet.* / setPaused
    └─ ProfileCreate.vue ──▶ IPC live2dPet.sendCommand({ type: 'character-config-changed', characterId, modelId })
         │
         ▼
[3. 桌面窗口托管 & 渲染调度]
  live2DPetWindowController.ts (Electron Main) + live2dPetWindowStateStore.ts
    ├─ 持久化: bounds, alwaysOnTop, gravityEnabled, scaleMultiplier, rendererPreferences.{defaultPixelStyle, pixelStyleOverride}
    ├─ 物种解析: resolvePetRenderTarget(context.modelId, { preferences })
    │     ↳ pixelStyle = pixelStyleOverride ?? modelIdToPixelStyle(modelId) ?? defaultPixelStyle
    ├─ 物理引擎: live2DPetGravityPhysics.ts (SPECIES_PHYSICS_PROFILES[resolveActivePixelStyle()])
    │     ↳ IPC command('physics-event') ──▶ Live2DPet/index.vue ──▶ PixelPetStage.vue ──▶ SpeciesStateMachine
    └─ 右键菜单: 切换桌宠风格写入 pixelStyleOverride（仅 select-character 切人或 character-config-changed 清除）
         │
         ▼
[4. 桌宠前端运行时 & 主动陪伴调度]
  Live2DPet/index.vue + live2dPetState.ts + proactiveScheduler.ts
    ├─ 纯前端内存状态机: SpeciesStateMachine (affinity=0.2, annoyance=0, recentBounceEnergy=0, inactivityMs)
    │     └─ 切角/改风格 resetSession() 直接清零，不落盘、不上报服务端
    ├─ 定时/屏幕触发 (proactiveScheduler.ts):
    │     ├─ screen_observation=true ─▶ screenObservationWorkflow.ts ─▶ captureAndDiff ─▶ POST /live2d/proactive-observe (202)
    │     └─ screen_observation=false ─▶ POST /live2d/proactive-signals (202)
    └─ 手动触发 / 快捷回复:
          ├─ 右键「让 TA 说句话」─▶ POST /live2d/proactive (trigger_type='manual')
          └─ 快捷回复 Alt+Space ─▶ Live2DPetQuickReply.vue ─▶ POST /aichat/conversations/by-character/{id}/messages (走 channel='chat'!)
         │
         ▼
[5. 后端推理、策略、记忆与 SSE 下发]
  backend_cloud/app/
    ├─ 普通对话: MessageProcessor -> CharacterContextResolver (仅读 system_prompt/personality_traits/speaking_style)
    │            -> CharacterRuntimeService -> ContextPlanner + MemoryRetriever + LorebookMatcher
    ├─ 定时文本主动: Live2DProactiveTriggerExecutor (live2d_proactive/application/proactive_trigger.py)
    │            -> Live2DProactiveDecider (仅用 base interval_minutes，忽略 policy_state.effective_interval_seconds)
    │            -> MessageProcessor -> MessageSender (SSE processing/reply_chunk/reply_done, display_target='live2d', 无 interaction_id)
    └─ 屏幕观察主动: ProactiveObserveExecutor (services/screen_proactive_observe_service.py)
                 -> Redis/LRU L1 ScreenWorkingMemory + L2 MemoryRetriever + character_profiles.proactive_policy_state
                 -> CharacterRuntimeService.observe_screen (ScreenProactiveReply: silent | react_only | bubble_comment)
                 -> MessageSender (react_only 发 pet_reaction；bubble_comment 写 channel='live2d' DB 并推 reply_done 含 micro_action)
         │
         ▼
[6. 前端流式消费 & 反馈回流]
  useLive2DPetStreamDelivery.ts + useLive2DPetBubble.ts + Live2DPetBubble.vue
    ├─ 仅消费 display_target === 'live2d' 事件；忽略 reply_done.micro_action；仅屏幕观察气泡挂载 BubbleMetadata
    ├─ 点击气泡: 有 metadata 时 openMainChat(ProactiveContextAnchor) + POST proactive-feedback('bubble_reply')
    ├─ 主动关闭/超时隐藏: 仅发 'bubble_dismiss' / 'bubble_ignored'（其余 5 种后端反馈信号前端 0 调用）
    └─ 聊天页衔接: FriendListPanel.vue / ChatPanel.vue (pendingProactiveAnchor -> 切至 channel='chat' 续聊)
```

#### 1.4.2 核心状态域所有权与断联边界表

| 状态域 | 实际持有位置与符号 | 生命周期与持久化 | 下游实际消费者 | 核实发现的断联/边界问题 |
|---|---|---|---|---|
| **角色外观身份 (`model_id`)** | PostgreSQL `character_profiles.reply_strategy["live2d"]["model_id"]`（`schemas/character_model.py:91`） | 服务端持久化，枚举 `'default' \| 'pixel-cat' \| 'pixel-dog' \| 'pixel-slime'`（`contracts/live2d.py:28-39`） | 仅前端 `resolveCharacterLive2DModelId`（`characterService.ts:12-17`）与 `resolvePetRenderTarget` | **后端全局检索实证**：`backend_cloud/app/` 中除 schema 校验与默认构造外，**0 处**对话、VLM、策略或记忆逻辑读取 `model_id`。 |
| **桌宠外观覆盖 (`pixelStyleOverride`)** | Electron `live2dPetWindowStateStore.ts:118-119` & `live2DPetWindowController.ts:100,532-540` | 本地 JSON 持久化；仅切人或改同角色配置时清除（`L705-713`） | 同时决定渲染外观、`speciesGestureProfile`、状态机与重力物理（`L585-590`） | 覆盖期间人格文本仍属于原角色，物理/动作却切换为另一物种，产生“人设-躯体撕裂”。 |
| **会话亲密/烦躁/弹跳能量** | 前端 `SpeciesStateMachine` 实例字段 `affinity=0.2`、`annoyance=0`、`recentBounceEnergy=0`、`inactivityMs`（`speciesStateMachine.ts:107-109,74`） | **纯前端内存态**；`resetSession()`（`L242-274`）即归零 | 仅本地 `computeIdleUtilities()` 与 `cat_ignore_turnaway` | 不落盘、不上报后端、不进入 Prompt、不参与主动退避，也不受主聊好感反向调节。 |
| **主动策略状态 (`proactive_policy_state`)** | PostgreSQL `character_profiles.proactive_policy_state`（`models/character.py:103-109`） | JSONB，含 `effective_interval_seconds`、`consecutive_ignores`、`topic_affinity`、`daily_bubble_budget=24`（`policy_state.py:58-88`） | 仅 `ProactiveObserveExecutor` 消费 `effective_interval_seconds` 与 `topic_affinity`；`proactive_trigger.py` 仅读写时间戳 | ① 文本主动路径忽略 AIMD 退避；② 三物种共享统一预算 `24` 与相同倍增公式；③ 从未下发给前端状态机。 |
| **双通道对话 (`chat` vs `live2d`)** | PostgreSQL `conversations.channel`（`DEFAULT` vs `LIVE2D_CONVERSATION_CHANNEL`） | 服务端分会话持久化 | `ChatPanel.vue` 默认 `'chat'`，切 tab 只读看 `'live2d'`（`L75-80`）；屏幕观察单向只读主聊近 6 条 | ① 快捷回复发向 `'chat'` 通道而非 `'live2d'`；② 定时文本气泡无 `interaction_id`，无法带上下文跳主聊。 |
| **屏幕观察窗口授权** | Electron Main `screenObservationSettingsRepository.ts` + 会话白名单 | `mode`/`foregroundScope` 持久化；`allowlist`/`pinnedSourceId` 仅会话内存 | 全局共享（不区分角色/物种） | 所有角色共享 180s 聊天抑制（`CHAT_ACTIVE_SUPPRESS_SECONDS = 180`）与窗口规则，无物种观察偏好。 |

---

## 第 2 章：三个桌宠现有问题拆解（像素表现 + 各自生态链）

本章先剥离三宠共性的底层管线与全栈架构缺陷（`SH-P*` / `SH-E*`），再逐一针对 **像素小猫（`cat`）**、**像素小狗（`dog`）**、**像素史莱姆（`slime`）** 分别给出独立且附带源码/实测像素依据的「像素表现问题」与「生态链问题」拆解。

### 2.0 跨物种共性底层缺陷

#### 2.0.1 像素渲染与交互 UI 共性问题（`SH-P1` ~ `SH-P7`）

| 编号 | 问题摘要 | 仓库源码与实测像素依据 |
|---|---|---|
| **`SH-P1`** | **混分辨率像素撕裂（Mixels）与 VFX 描边违和** | 三张底图实测 `non-2x2-uniform = 0`（实际为 `32×32` 2× 放大，最小单元与描边为 `2×2`），而 `pixelPetExpressionPrimitives.ts`（猫须 `3×1` L251、1px 泪光 L874、1px 眉线 L1083-1137、犬鼻高光 `1×1` L656）、`pixelPetParticles.ts` 及 `vfx-sheet.png`（原生 `1×1` 精度，统一深灰蓝描边 `#252B3B`）均以 `1×1` 密度叠加。在 `zoom=4` 下躯干格占 `8×8` CSS px，五官高光与粒子却占 `4×4` CSS px，颗粒感割裂且 `#252B3B` 描边与猫/狗暖棕描边不融洽。 |
| **`SH-P2`** | **整数 `zoom` 被非整数 `ctx.scale` 破坏 + 缩略图小数降采样丢像素** | `pixelPetDraw.ts` L219 对 `imageSmoothingEnabled = false` 画布施加连续浮点 `ctx.scale(sx, sy)`（如呼吸 `1.018`、史莱姆压扁 `0.72`），导致最近邻插值周期性吞并/加倍像素行产生“爬行闪烁”。同时 `renderPixelPetThumbnail`（`pixelPetDraw.ts` L434）按 `Math.max(0.5, Math.min(w, h) / 64)` 计算缩放，而 `Live2DPreview/index.vue` L160 传入 `:size="48"`（`0.75×`）、`DetailedConfigCard.vue` L71 传入 `:size="44"`（`0.6875×`），且 `PixelPetThumbnail.vue` L5-6 未乘 `devicePixelRatio`——`< 1.0` 最近邻降采样会直接吞没 `1px` 猫须/眉线/高光，并导致 `2px` 描边粗细失真。 |
| **`SH-P3`** | **接触阴影与异常态染色生硬简陋** | `pixelPetDraw.ts` L205-210 仅绘制单一色块直角矩形 `rgba(24, 34, 64, 0.18)` 作为地面阴影，缺乏像素椭圆收角与边缘过渡；L243-252 的 `dangerTint` 直接覆盖整个 `silhouetteByFrame` 外接矩形区域 `rgba(198, 66, 66, 0.18)`，在宠物轮廓外的透明四角露出明显红框边界。 |
| **`SH-P4`** | **`64×64` 边界硬钳位 + 静态 VFX 锚点遮挡本体** | `clampPixelPetTransform`（`pixelPetDraw.ts` L101-185）将复合位移缩放严锁在 `[0..64]` 内，导致上跃动作仅能偏移 `1~3` 逻辑像素；而 `vfxPrimary` / `vfxSecondary` 采用静态绝对坐标，实测在 `cat` 与 `dog` 的高帧/斜头帧上直接压盖耳尖与尾巴（详见分宠节）。 |
| **`SH-P5`** | **Lip-Sync 口型节拍衰减失真且情绪口型单一** | `pixelPetAnimation.ts` L473-478 仅在 `lipSyncRemainingMs > 0`（单次 SSE chunk 触发 `420ms` 窗口）时执行 `talkTick % 4`；窗口一过即退化为 `talkTick % 6 === 0 ? 1 : 0`（5/6 时间闭嘴、1/6 半张）。在 `useLive2DPreview.ts` L123-128 中，点击「说话」仅令 `talkingSequence` 自增 1 次，`420ms` 后预览宠物几乎全程闭嘴；且除 `angry` 用 `talk-angry-open` 外，其余 4 种情绪说话口型循环完全一致。 |
| **`SH-P6`** | **工作台与桌面窗能力不对称 + 气泡/快捷回复无物种视觉分化且小缩放不可用** | ① `Live2DPreview/index.vue` L43-52 缺少 `microAction`（`nod/peek/cheer/sigh`）调试入口，且 `gravity_drop` 仅是状态机内 1D 竖直假落体（`speciesStateMachine.ts` L1353-1446），未覆盖真实桌面的斜抛撞墙手感；② `Live2DPetBubble.vue` L159-265 与 `Live2DPetQuickReply.vue` L101-179 为全局单一冷蓝白卡片；在 `0.25×` 缩放窗口（`90×130`）下，`QuickReply` 总宽仅 `74px`，发送钮（~40px）与关闭钮（22px）挤占后文本输入框仅余 `~8px` 可见宽度，实际无法输入。 |
| **`SH-P7`** | **部位命中粒度过粗，缺乏分部位交互语义** | `petPointerGestures.ts` L45-98 仅凭垂直区间 `headZoneGridTop..Bottom` 区分摸头与 `poke`，无法识别“挠下巴/戳肚子/碰尾巴/碰皇冠”等细分触点。 |

#### 2.0.2 全栈生态链共性断层（`SH-E1` ~ `SH-E7`）

| 编号 | 断层摘要 | 仓库源码依据 |
|---|---|---|
| **`SH-E1`** | **后端推理与策略层对 `model_id` 完全盲视（哑字段）** | `backend_cloud/app/` 全局检索 `model_id` 仅出现在 `contracts/live2d.py:28-40`、`schemas/character_model.py:91`、`character_config/reply_strategy.py:33`。`CharacterReplyContext`（`contracts/runtime.py:20-24`）、`CharacterContextResolver.resolve()`（`context_resolver.py:13-31`）、`ScreenProactiveRuntimeInput`（`character_runtime/service.py:44-66`）、`Live2DProactiveDecider`（`policies.py:71-161`）与 `policy_state.py` 均**不读取 `model_id`**，导致三宠在后端对话口吻、VLM 观察焦点、每日预算（统一 `24`）及 AIMD 倍数上 **100% 同质化**。 |
| **`SH-E2`** | **伙伴创建模板与桌宠物种脱钩** | `CreateCharacter.vue:11-30,157-171,234-252` 渲染的 `CHARACTER_PERSONA_TEMPLATES`（`personaTemplates.ts:11-52`）仅有 4 个通用人类助手模板；创建提交不传 `reply_strategy`，服务端默认 `model_id: "default"`（`reply_strategy.py:33`）。若用户未进 `DetailedConfigCard.vue:58-89` 手动修改，3 个不同模板新建的角色都会渲染为同一只全局默认宠物。 |
| **`SH-E3`** | **双向情感与反馈信号半盲闭环** | ① **前端→后端**：`SpeciesStateMachine` 的 `affinity`/`annoyance`/`recentBounceEnergy` 仅驻留内存，从不落盘或上报；服务端定义了 8 种 `ProactiveFeedbackSignal`（`contracts/live2d.py:11-20`），前端 `Live2DPet/index.vue:114,172,194` 仅调用 3 种（`bubble_ignored`、`bubble_reply`、`bubble_dismiss`），`bubble_positive`（提升日级屏幕观察记忆权重）、`manual_observe`、`observation_paused`、`app_blocked`、`pet_hidden_after_bubble` **全仓库前端 0 调用**。② **后端→前端**：`screen_proactive_observe_service.py:798-805` 在 `reply_done` 下发了 `micro_action`，但 `useLive2DPetStreamDelivery.ts:146-186` 完全忽略之，且 `live2dPetState.ts:153-157` 反而将其清空为 `null`！ |
| **`SH-E4`** | **定时文本主动流 vs 屏幕观察主动流的策略与锚点分裂** | `screen_proactive_observe_service.py:365-380,723` 遵循 `policy_state["effective_interval_seconds"]` AIMD 退避并下发 `interaction_id`；而 `proactive_trigger.py:175-197,387-391` 虽读取 `policy_state` 却**不使用 `effective_interval_seconds`**（仍传原始 `frequency_config` 给 `decide()`），且 SSE 未传 `extra_event_fields`（无 `interaction_id`）。用户连续关闭气泡无法抑制纯文本主动骚扰，且点击定时气泡无法带 `ProactiveContextAnchor` 进主聊续聊。 |
| **`SH-E5`** | **快捷回复（`Alt+Space`）与桌宠通道上下文割裂** | `Live2DPet/index.vue:235-256` 将快捷回复发向 `channel='chat'`；`L354-368` 将主聊回复直接填入桌宠气泡 `bubble.show(replyText, 'normal')` 时，**既未调用 `bubble.scheduleHide()`（导致气泡常驻不自动关闭）**，也未设置 `bubbleMetadata`，还会造成主聊窗与桌宠气泡双弹、而 `live2d` 历史 tab 无记录。 |
| **`SH-E6`** | **记忆与世界观（Lorebook）在主动链路不对称接入** | `IntentClassifier.classify()`（`intent_classifier.py:18-30`）规定 `turn_kind == "proactive"` 仅 `manual_topic` 且有 `suggested_topic` 时才设 `needs_memory=True`，常规 `periodic_checkin` 因 `retrieval_query == ""` 无法唤醒普通记忆与关键词世界书；而屏幕观察路径（`screen_proactive_observe_service.py:1059-1104`）设 `RuntimeIntent(needs_memory=True, needs_lorebook=False)` **彻底跳过 Lorebook 匹配**，导致用户配置的物种世界观词条/禁区词在屏幕吐槽时完全失效。 |
| **`SH-E7`** | **`pixelStyleOverride` 造成“人设-物理-表现”身份撕裂** | `live2DPetWindowController.ts:424-449,532-540,705-713` 允许右键菜单写入全局 `pixelStyleOverride`，覆盖当前角色 `model_id` 并同时切换渲染皮肤、手势阈值与重力物理（`L585-590`），但角色名、Prompt、记忆与聊天记录仍属于原角色，缺乏“临时试穿”与“同步保存档案”的边界区分。 |

---

### 2.1 像素小猫 `cat` / `pixel-cat` 现存问题拆解

#### 2.1.1 `cat.png` 逐帧实测基线（13 帧 × `64×64`，全局 18 色）

> **色板构成**：奶油白 `#FFF9F0`(11172)、深可可描边 `#3B2830`(3972)、阴影 `#ECDBC9`(1772)、三花橘 `#F6AC63`(1504)、愤怒泛红底色 `#FFF1F4`(1016)、红缎带 `#FF8A9B`(552)/`#EB5B70`(544)/`#C43D54`(244)、橘斑暗部 `#DF8540`(308)、细节 `#C2A394`(248)、愤怒浅粉阴影 `#F2CDD6`(132)、高光 `#FFFFFF`(100)、耳粉 `#F07F9B`(96)/`#FFA5BB`(44)、铃铛金 `#FFD45C`(96)/`#DA9B2A`(48)、三花棕 `#9B6E60`(72)/`#7A5348`(64)。

| 帧序号与 Key | PNG 实测 BBox (`[W×H]`) | 合并附件 `silhouetteByFrame` | 不透明 px | 颜色数 | 与 `normal_0` 差异 px 及区域 | 实测视觉内容 |
|---|---|---|---|---|---|---|
| `0: normal_0` | `(12,16)..(59,61)` `[48×46]` | `(12,10)..(59,61)` | 1,724 | 15 | 基准帧 | 端坐三花猫，双耳由程序化叠加 |
| `1: normal_1` | `(12,16)..(59,61)` `[48×46]` | `(12,8)..(59,61)` | 1,720 | 15 | **64 px** `(48,32)..(59,41)` | **仅尾巴尖端微摆**，头身四肢全同 |
| `2: happy_0` | `(12,16)..(59,61)` `[48×46]` | `(12,8)..(59,61)` | 1,716 | 15 | **172 px** `(46,28)..(59,51)` | **仅尾巴上翘弧度变化**，头身全同 |
| `3: happy_1` | `(12,14)..(59,59)` `[48×46]` | `(12,6)..(59,59)` | 1,700 | 16 | 1,024 px `(12,14)..(59,61)` | 整体上跃 `-2px` + 前爪抬起 |
| `4: sad` | `(12,16)..(59,61)` `[48×46]` | `(6,16)..(59,61)` | 1,668 | 15 | **236 px** `(48,34)..(59,61)` | **仅尾巴下垂**，躯干与头部姿态未低沉 |
| `5: angry` | `(10,16)..(59,61)` `[50×46]` | `(8,14)..(59,61)` | 1,736 | 14 | 1,284 px `(10,18)..(59,59)` | 炸毛轮廓加宽 + 底色换为 `#FFF1F4`/`#F2CDD6` + 竖尾 |
| `6: disappointed` | `(12,18)..(59,63)` `[48×46]` | `(6,18)..(59,63)` | 1,668 | 15 | 932 px `(12,16)..(59,63)` | 整体下沉 `+2px` 贴底 `y=63` |
| `7: thinking` | `(14,16)..(57,61)` `[44×46]` | `(14,8)..(57,61)` | 1,696 | 15 | 364 px `(12,16)..(59,53)` | 头部略向右移（`xShift=2`）并抬单爪 |
| `8: special_0` | `(12,16)..(59,61)` `[48×46]` | `(12,8)..(59,61)` | 1,724 | 16 | **108 px** `(34,32)..(59,59)` | 与 `normal_1` 仅差 **48 px** `(34,36)..(49,59)`（抬右前爪理毛） |
| `9: special_1` | `(12,14)..(59,59)` `[48×46]` | `(12,6)..(59,59)` | 1,720 | 16 | 888 px `(12,14)..(59,61)` | 与 `happy_1` 仅差 **236 px** `(12,42)..(51,59)`（扑跃前爪） |
| `10: sleep` | `(10,20)..(59,61)` `[50×42]` | `(6,20)..(59,61)` | 1,612 | 14 | 1,056 px `(10,16)..(59,61)` | 缩团揣手睡姿（猫面包 Loaf） |
| `11: action_0` | `(2,18)..(51,61)` `[50×44]` | `(2,16)..(55,61)` | 1,648 | 11 | 900 px `(2,16)..(59,59)` | **背面背对视角**，尾巴在左，背影红蝴蝶结 |
| `12: action_1` | `(8,20)..(57,61)` `[50×42]` | `(8,14)..(57,61)` | 1,652 | 16 | 1,124 px `(8,16)..(59,61)` | 四爪伏地低姿态（与 `sleep` 仅差 280 px 底部爪与轮廓） |

#### 2.1.2 `cat` 像素表现问题（`CAT-P1` ~ `CAT-P4`）

- **`[CAT-P1]` 基础动作与情绪帧肢体分化不足，过度依赖“换尾巴”**：`normal_0` 与 `normal_1` 仅尾尖差 `64 px`；`normal_0` 与 `happy_0` 仅尾巴差 `172 px`；`normal_0` 与 `sad` 仅尾巴垂落差 `236 px`（躯干肩背毫无低垂收缩感）；`normal_1` 与 `special_0`（理毛帧）仅差 `48 px`（仅右前爪微抬 `12` 个 `2×2` 块，舔毛姿态读不出）。
- **`[CAT-P2]` 背面冷战帧（`action_0`）存在无效五官覆盖且缺乏转身过渡帧**：`catProfile.ts` L145-162（`cat_ignore_turnaway`）在前 `1500ms` 使用背面帧 `action_0`，同时配置了 `eyeStyleOverride: 'disappointed'`、`mouthStyleOverride: 'flat'` 与 `pupilOffsetX: -1`——但 `pixelPetDraw.ts` L509-511 在 `isBackFacingFrame('cat', 'action_0')` 时直接 `return`，导致这些五官覆盖完全无效；在 `1500..2200ms` 切回正面 `disappointed` 时也缺乏半侧身过渡帧，视觉呈生硬瞬切。
- **`[CAT-P3]` 程序化猫耳/猫须与 VFX 锚点、粒子路径碰撞且颗粒度割裂**：`pixelPetManifest.ts` L150-153 将 `vfxPrimary=(47,8)`、`vfxSecondary=(3,8)`。实测 `ears-perked`/`ears-twitch` 状态下右耳占 `x=40..49, y=8..19`（`drawCatEars`, `pixelPetExpressionPrimitives.ts` L380-402），导致 `vfxPrimary`（`x=47..62`）直接压盖右耳外缘；`vfxSecondary`（`x=3..18, y=8..23`）在 `happy_1`/`special_1` 上跃帧与左耳/左脸轮廓重叠 `3px` 实像素（外框重叠 `32px`）；在 `thinking` 帧 `vfxPrimary` 与轮廓重叠 `2px` 实像素（外框 `22px`）。同时 `drawCatAnatomyLayer`（L244-268）绘出的猫须为 `3×1` 与 `1×1`，在 `2×2` 底图脸颊上偏细碎；`cat_stalk_butterfly`（`catProfile.ts` L281-288）从 `(6,8)` 以 `vx=18` 横飞，其 `y≈8` 路径直接横穿猫头顶耳尖。
- **`[CAT-P4]` 物理下落姿态沿用开心跳帧导致物理人设割裂**：`live2DPetGravityPhysics.ts` L66-79 为小猫设计了专属空中蹬墙返跳（`wallKickVy: -140`）与高阻尼急刹（`floorSlideDecay: 0.015`），但 `catProfile.ts` L476 `physics_fall` 却借用 `happy_0` 站坐底图加惊恐眼，缺乏猫科空中伸展翻身平衡（Air-Righting Reflex）姿态。

#### 2.1.3 `cat` 生态链问题（`CAT-E1` ~ `CAT-E5`）

> 现有前端内核基础：`catProfile.ts`（高冷傲娇、`pokeAngryComboThreshold: 2`、冷战滞回 `cat_ignore_turnaway` 需摸头 `>= 600ms` 融化、夜行性生物钟 `lateNightMultiplier: 1.25` / `afternoonMultiplier: 0.72`、舔毛/追蝴蝶/猫面包）。

- **`[CAT-E1]` “傲娇冷战滞回（`cat_ignore_turnaway`）”被服务端普通气泡粗暴打断**：`speciesStateMachine.ts:627-642,684-704` 中小猫被连戳 2 次进入 `poke_hiss`→`cat_ignore_turnaway`（背对用户且抑制环境 VFX）；但只要用户此时触发「让 TA 说句话」或后台推送到达，`useLive2DPetStreamDelivery.ts:139-149` 将 `activity` 置为 `'thinking'`/`'talking'`，触发 `speciesStateMachine.ts:884-905` 检测 `activity !== 'idle'` 强制退出冷战回归 `base_aloof`——刚进入背身生闷气的小猫瞬间被系统消息“洗白”，且后端 `CharacterContextResolver` 与 `proactive_trigger.py` 对“小猫正在生气冷战”毫不知情，依然输出温柔常规文本。
- **`[CAT-E2]` “夜行性猫科生物钟”与服务端统一 `quiet_hours` / 轮询策略错配**：前端 `catProfile.ts:755-760` 设定午后 `0.72` 易困、深夜 `23:00-02:59` 以 `1.25` 高效用保持警觉（高频触发 `cat_ear_twitch_alert` 0.94）；而后端 `contracts/live2d.py:66-69` 与 `rules.ts:78-81` 对所有物种默认同一套 `23:00-08:00` 安静时段与 `medium`（30 分钟）间隔，既不在午后降频小憩，也不支持深夜以静默 `react_only` 陪夜替代打扰。
- **`[CAT-E3]` “克制旁观型陪伴”未注入 VLM 决策提示且 `micro_action` 丢失**：`_build_screen_proactive_system_prompt`（`character_runtime/service.py:440-471`）与用户指令（`L474-512`）未向 `pixel-cat` 注入“优先低打扰 `react_only`（`peek`/`nod`），仅在报错卡壳或深夜熬夜时简短嘴硬心软关心”的策略倾向；同时 `useLive2DPetStreamDelivery.ts:151-157` 在 `reply_done` 丢弃 `micro_action`，致使猫系气泡吐槽无法同步触发耳动/轻哼微动作。
- **`[CAT-E4]` 创建流程与世界观预设无猫系起点**：`personaTemplates.ts:11-52` 中「毒舌损友」/「专注搭档」未绑定 `pixel-cat`；`DetailedConfigCard.vue:59-89` 选中小猫仅改写 `model_id`，未提供猫系初始说话风格、作息或铃铛/纸箱/鱼干等 `Lorebook` 默认锚点。
- **`[CAT-E5]` 气泡样式与轻抚正向反馈未体现猫系边界感**：`Live2DPetBubble.vue:158-216` 使用通用冷蓝白气泡与 `'聊两句 ↗'` 文案；`catProfile.ts:834-850` 连续轻抚 `>= 800ms` 的核心破冰抚慰行为既不写入后端 `proactive_policy_state`，也无触发 `bubble_positive`（`screen_proactive_observe_service.py:500-506`）的快捷通道。

---

### 2.2 像素小狗 `dog` / `pixel-dog` 现存问题拆解

#### 2.2.1 `dog.png` 逐帧实测基线（13 帧 × `64×64`，全局 13 色）

> **色板构成**：奶油白腹/颊 `#FFF7EA`(8580)、柴犬橘 `#F4A950`(4832)、深棕描边 `#3D261C`(4000)、腹影 `#ECDBC4`(1304)、抹茶方巾 `#43B398`(960)/`#2B8973`(736)/`#75D8BF`(640)、额头浅斑 `#FFD180`(768)、橘暗部 `#DA7F35`(524)、愤怒泛红橘 `#F29446`(404)、鼻/阴影暖棕 `#BA8250`(336)、亮橘 `#FFC070`(64)、耳粉残留 `#F7A89E`(16)。

| 帧序号与 Key | PNG 实测 BBox (`[W×H]`) | 合并附件 `silhouetteByFrame` | 不透明 px | 颜色数 | 与 `normal_0` 差异 px 及区域 | 实测视觉内容 |
|---|---|---|---|---|---|---|
| `0: normal_0` | `(10,16)..(59,61)` `[50×46]` | `(10,12)..(59,61)` | 1,776 | 10 | 基准帧 | 端坐豆柴 + 抹茶方巾 + 卷尾 |
| `1: normal_1` | `(10,16)..(61,61)` `[52×46]` | `(10,10)..(61,61)` | 1,804 | 10 | **104 px** `(46,34)..(61,47)` | **仅右侧卷尾向外微摆** |
| `2: happy_0` | `(10,16)..(59,61)` `[50×46]` | `(10,10)..(59,61)` | 1,760 | 10 | **120 px** `(46,34)..(59,51)` | **仅卷尾形态微调**，头身全同 |
| `3: happy_1` | `(10,14)..(61,59)` `[52×46]` | `(10,8)..(61,59)` | 1,772 | 11 | 1,116 px `(10,14)..(61,61)` | 整体上跃 `-2px` + 摆尾 |
| `4: sad` | `(10,16)..(55,61)` `[46×46]` | `(6,16)..(57,61)` | 1,724 | 10 | **156 px** `(46,36)..(59,57)` | **仅尾巴下垂**，头身未低垂 |
| `5: angry` | `(10,16)..(57,61)` `[48×46]` | `(8,16)..(57,61)` | 1,752 | 10 | 544 px `(12,18)..(59,53)` | 毛色切换为 `#F29446` + 竖尾 |
| `6: disappointed` | `(10,18)..(55,63)` `[46×46]` | `(6,18)..(57,63)` | 1,724 | 10 | 964 px `(10,16)..(59,63)` | 整体下沉 `+2px` 贴底 `y=63` |
| `7: thinking` | `(10,16)..(59,61)` `[50×46]` | `(8,10)..(59,61)` | 1,776 | 10 | **0 px（与 `normal_0` 100% 像素级完全相同）** | **冗余死帧**：代码在 `pixelPetAnimation.ts` L703 绕过此帧改用 `special_0` |
| `8: special_0` | `(12,16)..(59,61)` `[48×46]` | `(10,10)..(59,61)` | 1,768 | 10 | **240 px** `(10,16)..(55,39)` | 歪头轮廓（`xShift=2`） |
| `9: special_1` | `(10,14)..(63,59)` `[54×46]` | `(10,8)..(63,59)` | 1,820 | 10 | 992 px `(10,14)..(63,61)` | 上跃 `-2px` + 大幅摇尾向右延伸至 `x=63` |
| `10: sleep` | `(10,20)..(55,61)` `[46×42]` | `(6,20)..(57,61)` | 1,644 | 10 | 1,228 px `(10,16)..(59,61)` | 蜷卧睡姿（`y=20..61`） |
| `11: action_0` | `(4,20)..(59,61)` `[56×42]` | `(4,14)..(59,61)` | 1,996 | 10 | 1,552 px `(4,16)..(59,61)` | **前扑邀请礼（Play-Bow）**，臀部翘高带翘尾 |
| `12: action_1` | `(8,18)..(59,61)` `[52×44]` | `(8,14)..(59,61)` | 1,848 | 10 | 1,048 px `(8,16)..(59,61)` | 宽底盘落地支撑姿态（`brace`） |

#### 2.2.2 `dog` 像素表现问题（`DOG-P1` ~ `DOG-P4`）

- **`[DOG-P1]` 存在 100% 像素冗余死帧（`thinking`）且常规情绪动作分化比猫更弱**：实测 `dog.png` 第 7 格 `thinking` 与第 0 格 `normal_0` **差异为 0 px（1,776 像素全等）**；`pixelPetAnimation.ts` L703 已绕过此帧（`return style === 'dog' ? 'special_0' : 'thinking'`），造成 `1/13` 精灵表槽位彻底浪费。同时 `normal_0` 与 `normal_1` 仅尾尖差 `104 px`，与 `happy_0` 仅差 `120 px`，与 `sad` 仅差 `156 px`（前胸、头颅与双爪未见任何失落伏低）。
- **`[DOG-P2]` 头部 VFX 与犬耳、歪头及翘尾发生大面积实像素遮挡**：实测 `special_0`（被 `thinking` 态直接复用，必然弹出 `thought_1..3` 气泡）中，`vfxPrimary=(47,9)` 与头耳轮廓存在 **12 px 实像素重叠（37 px 外框重叠）**，`drawDogEars` 在 `shiba-ears-tilt`/`perk` 时右耳延展至 `x=44..53, y=10..21`，导致 `thought_1..3` 气泡左下角直接盖住右耳；`happy_1`/`special_1` 高帧中 `vfxPrimary` 与尾巴重叠 `8px`（外框 `33px`），`vfxSecondary=(3,9)` 与左耳/头部重叠 `15px`（外框 `51px`）；甚至 `normal_0` 默认帧下 `vfxSecondary` 仍与左耳重叠 `7px`（外框 `37px`）。
- **`[DOG-P3]` `action_0`（Play-Bow）双眼对称跨橘白横界，且存在伸舌下探逼近抹茶方巾风险**：实测 `dog.png` 第 11 格 `action_0` 在 `y=30..31` 全宽 `x=14..46` 为橘毛 `#F4A950`，白颊 `#FFF7EA` 自 `y=32` 起横跨 `x=18..41`；而 `pixelPetExpressionPrimitives.ts` L52, L61 设 `xShift=-2, yShift=4`，使 `ey = 26 + 4 = 30`、`4×4` 双眼占据 `y=30..33`（`lx=19..22`、`rx=37..40`），水平方向均落在 `x=18..41` 白区范围内，但**双眼对称性地纵向骑跨在 `y=31/32` 橘白毛发横界线上**（上半部分压橘毛、下半部分落白颊，对比度割裂）。此外 `my = 35 + 4 = 39`，当前 `pixelPetDraw.ts` L543-544 对 `action_0` 设为 `pantExtended = false`，使 `drawMouth('dog-pant')`（L1174）舌尖止步于 `my + 3 = 42`（距 `y=44` 抹茶方巾描边尚留 `2px` 间隙），但一旦启用 `pantExtended = true` 舌尖将下探至 `y=43` 紧贴方巾描边。
- **`[DOG-P4]` 梦中奔跑与拎起踩水缺乏专属四肢帧支撑，快乐表现同质化**：`dogProfile.ts` L570-594 的 `dog_dream_run` 直接使用蜷缩 `sleep` 帧仅每 3.6s 施加 `±1px` 整体左右抖动充当抽腿；`drag_paddle`（L400-418）在 `happy_0` 与 `special_1` 两帧端坐地面的姿势间切换，未能呈现悬空四肢划水感；`dog_happy_panting` 与 `headpat_lean_in` 的视觉元素高度重叠，辨识度不足。

#### 2.2.3 `dog` 生态链问题（`DOG-E1` ~ `DOG-E5`）

> 现有前端内核基础：`dogProfile.ts` & `speciesGestureProfile.ts`（热情粘人、前 1~3 次戳击为邀玩 `poke_play_bow` 加亲密、全局转头盯鼠标 `fullHeadGazeFollow: true`、强昼夜作息 `morningMultiplier: 1.6` / 夜晚 `0.55`、白天 45s 求关注 `dog_attention_beg`、开心转圈撒欢 `dog_spin_zoomies`）。

- **`[DOG-E1]` “白天 45s 求关注（`dog_attention_beg`）”与后端主动调度双轨脱节**：前端 `SpeciesStateMachine`（`speciesStateMachine.ts:57-58,1197-1209`）在 `06:00-22:59` 空闲 `45s` 即自动双跳并冒星星求关注，但后端 `proactiveScheduler.ts` 与 `proactive_trigger.py` 仍以 `10~60` 分钟定时轮询且受 `CHAT_ACTIVE_SUPPRESS_SECONDS = 180` 抑制，导致小狗反复上蹿下跳求关注时却毫无话语呼应，用户点击求关注状态的小狗也无法直达一句热情迎宾。
- **`[DOG-E2]` “前 3 次戳击邀玩（`poke_play_bow`）”在气泡期被误判为“忽略气泡”**：`speciesStateMachine.ts:693-695` 明确将前 1~3 次戳击视为正向邀玩并提升 `affinity += 0.08`；然而当屏幕观察气泡弹出时，若用户通过戳小狗身体陪它玩（`useLive2DPetPointer.ts:110-139,333-339`），既不上报 `bubble_positive` 也不续期气泡计时，`5.2s` 后自动隐藏反而触发 `onAutoHide` 上报 `signal_type: 'bubble_ignored'`（`Live2DPet/index.vue:108-118`）——用户明明在正向互动，AIMD 却惩罚性拉长冷却！
- **`[DOG-E3]` 晨间高能与夜间困倦作息（`morningMultiplier: 1.6` vs `0.55`）未接入主动日程与护航策略**：`dogProfile.ts:739-744,775-812` 在 `06:00-10:59` 赋予 `dog_happy_panting` `0.98` 高效用，在 `23:00-05:59` 赋予 `0.55` 强烈犯困倾向；但除主应用登录 Toast（`companionFeedbackCopy.ts:16-59`）外，桌宠端主动文本与屏幕观察均无早安打气、久坐拉伸提醒与夜间护航休眠差异化策略。
- **`[DOG-E4]` 主聊天情绪未同步桌面，阻断核心专属动作 `dog_spin_zoomies`**：`speciesStateMachine.ts:416-424,964-968` 规定仅当 `input.emotion === 'happy'` 时才有 `35%` 概率触发转圈撒欢；但 `live2dPetEmotionHydration.ts:13-45` 仅在切换角色时拉取一次历史情绪，平时用户在主聊天 `ChatPanel.vue` 夸奖小狗，因回复 `display_target === 'chat'` 被 `useLive2DPetStreamDelivery.ts:247-249` 直接过滤，导致桌面小狗情绪无法同步变为 `happy` 并撒欢。
- **`[DOG-E5]` 创建模板「元气搭子」未绑定 `pixel-dog`**：`personaTemplates.ts:23-31` 的「元气搭子」与 `pixelPetManifest.ts:175` 的「元气豆柴」定位高度重合，但 `CreateCharacter.vue` 与 `DetailedConfigCard.vue` 未建立任何模板推荐、联动绑定或运动/打卡主题 `Lorebook` 预设。

---

### 2.3 像素史莱姆 `slime` / `pixel-slime` 现存问题拆解

#### 2.3.1 `slime.png` 逐帧实测基线（13 帧 × `64×64`，全局 25 色）

> **色板构成**：常态蓝凝胶 `#57D0FF@234`(6376)、描边 `#163973`(2416)、体阴 `#2FA3F7@240`(1932)/`#1E6BC9@248`(1260)、高光 `#A8F0FF@236`(740)/`#FFFFFF`(292)；愤怒红 `#FF737C@236`(660)/`#E83E5D@242`(276)/描边 `#5C1429`(248)/`#BC2244@248`(140)/`#FFC1B8@238`(80)；伤心/失望灰蓝 `#78B3E3@232`(572)/`#62ADF0@232`(560)/描边 `#182E5E`(240)/`#24385E`(232)；`special_1` 残留金星色 `#FFE066`(12)/`#E39A28`(4)。

| 帧序号与 Key | PNG 实测 BBox (`[W×H]`) | 合并附件 `silhouetteByFrame` | 不透明 px (`semi`) | 颜色数 | 与 `normal_0` 差异 px 及区域 | 实测视觉内容 |
|---|---|---|---|---|---|---|
| `0: normal_0` | `(8,30)..(55,61)` `[48×32]` | `(8,20)..(55,61)` | 1,336 (1,072) | 7 | 基准帧 | 圆润半透明水滴果冻 |
| `1: normal_1` | `(6,32)..(57,61)` `[52×30]` | `(6,22)..(57,61)` | 1,368 (1,096) | 7 | 448 px `(6,30)..(57,61)` | 略微下压展宽（`+2px` 宽） |
| `2: happy_0` | `(10,24)..(53,55)` `[44×32]` | `(10,13)..(53,55)` | 1,208 (960) | 7 | 976 px `(8,24)..(55,61)` | 腾空弹起（悬空 `bottom=55`） |
| `3: happy_1` | `(6,34)..(57,61)` `[52×28]` | `(6,24)..(57,61)` | 1,280 (1,020) | 7 | 556 px `(6,30)..(57,61)` | 落地缓冲压扁 |
| `4: sad` | `(4,38)..(59,61)` `[56×24]` | `(4,30)..(59,61)` | 1,160 (900) | 6 | 1,456 px `(4,30)..(59,61)` | 灰蓝泄气扁滩（高 24px） |
| `5: angry` | `(8,28)..(55,61)` `[48×34]` | `(8,18)..(55,61)` | 1,432 (1,160) | 7 | 1,428 px `(8,28)..(55,61)` | 鼓胀切换珊瑚红沸腾色板 |
| `6: disappointed` | `(6,36)..(57,61)` `[52×26]` | `(6,26)..(57,61)` | 1,184 (932) | 6 | 1,408 px `(6,30)..(59,61)` | 暗蓝泄气扁摊（高 26px） |
| `7: thinking` | `(10,28)..(53,61)` `[44×34]` | `(10,18)..(53,61)` | 1,352 (1,088) | 7 | 508 px `(8,28)..(55,61)` | 窄高拉升思索形态 |
| `8: special_0` | `(6,32)..(57,61)` `[52×30]` | `(6,24)..(57,61)` | 1,368 (1,096) | 7 | **与 `normal_1` 100% 像素级完全相同** | 冗余复用（`special_0` 仅作皇冠滑落基准） |
| `9: special_1` | `(8,30)..(55,61)` `[48×32]` | `(8,20)..(55,61)` | 1,336 (1,052) | 8 | **20 px** `(42,36)..(47,41)` | 仅腹右侧多了硬编码 `6×6` 金星（5 个 2×2 块） |
| `10: sleep` | `(4,40)..(59,61)` `[56×22]` | `(4,32)..(59,61)` | 1,096 (836) | 6 | 828 px `(4,30)..(59,61)` | 低矮浅摊（高仅 22px） |
| `11: action_0` | `(6,36)..(57,61)` `[52×26]` | `(6,26)..(57,61)` | 1,260 (980) | 7 | 676 px `(6,30)..(57,61)` | 扁饼撞击压扁帧 |
| `12: action_1` | `(10,24)..(53,61)` `[44×38]` | `(10,14)..(53,61)` | 1,396 (1,140) | 7 | 556 px `(8,24)..(55,61)` | 尖顶泪滴垂直拉伸帧（高 38px） |

#### 2.3.2 `slime` 像素表现问题（`SLIME-P1` ~ `SLIME-P4`）

- **`[SLIME-P1]` `special_0` 为 100% 冗余死帧，且 `special_1` 硬编码腹内金星与动态内核滴露像素碰撞**：`slime.png` 第 8 格 `special_0` 与第 1 格 `normal_1` **差异为 0 px（1,368 像素全等）**；第 9 格 `special_1` 仅在 `(42,36)..(47,41)` 硬编码了一颗 `6×6` 静态金星。当 `slimeProfile.ts` L254-285 触发 `slime_belly_star_pop` 或触发 `core-droplets`（`pixelPetExpressionPrimitives.ts` L808：`px(anchors.rx + 6, anchors.ey - 1, 2, 2, ...)` = `(44, 41)`）时，右侧浮滴精确压盖在静态金星左下角 `(44..45, 40..41)` 上，且金星左缘 `(42,38)` 与右眼 `(38..41, 42..45)` 紧邻粘连。
- **`[SLIME-P2]` 愤怒红态（`angry`）调色板未同步覆写至五官/口腔，导致严重低对比度融合**：`slime.png` 第 5 格将体色切换为珊瑚红 `#FF737C` / `#E83E5D`、描边换为 `#5C1429`，`drawSlimeCrown` 也对应切了深红描边与蓝宝石（L700-711）；但 `pixelPetManifest.ts` L231-233 的 `cheek: '#FF86BA'`、`mouthOpen: '#FF6FAE'` 以及 `drawMouth` `talk-angry-open` 的 `#E04652` 未按愤怒底色做覆写，粉红腮红与正红口腔内腔画在珊瑚红凝胶体上对比度极低，`angry + talking` 时嘴巴几乎融入底色。
- **`[SLIME-P3]` 半透明底图与纯不透明叠加层质感割裂、极端挤压放大锯齿及 `action_1` 皇冠悬空 / `sleep` 嘴型落入暗阴影带**：
  - `slime.png` 凝胶体全部半透明（`alpha=232..248`），而程序化眼/嘴/皇冠全为 `alpha=255`，缺乏半透明果冻折射融合；且 `slime_nap_puddle`（`scaleX=1.24, scaleY=0.70`）与 `poke_pancake_burst`（`scaleX=1.22, scaleY=0.72`）的极端缩放将 `imageSmoothingEnabled=false` 下的 `1px` 液面弧（`drawBrowPair` L1078-1100）和皇冠锯齿放大至严重错行；
  - 在 `action_1`（泪滴拉伸帧）中，顶端凝胶宽仅 `16px`（`x=24..39, y=24..25`），而 `crown-slip` 皇冠宽 `20px`（`x=24..43, y=16..25`），右侧 `x=40..43` 悬空伸出轮廓外；在 `sleep`（`yShift=6`）下 `mouthY=56`，张口嘴型下缘跌至 `y=59`，落入底部暗蓝阴影带 `#1E6BC9`（`y=58..59`）。
- **`[SLIME-P4]` 缩略图硬注入气泡造成小图杂点 + “分裂预览”名不副实**：`resolvePixelPetThumbnailPose('slime')`（`pixelPetDraw.ts` L378-409）单独向缩略图硬插 1 颗固定 `bubble` 粒子 `(47, 22)` 与 `scaleX=1.04, scaleY=0.96`，在 `44px`/`48px` 小缩略图降采样下变为干扰噪点；此外 `slime_bubble_split_preview`（`slimeProfile.ts` L287-303）虽以“分裂预览”命名，实测仅对 `happy_0/happy_1` 做缩放脉动和双核 `core-droplets`，无子液滴微分离或双体分裂动态。

#### 2.3.3 `slime` 生态链问题（`SLIME-E1` ~ `SLIME-E5`）

> 现有前端内核基础：`slimeProfile.ts`（无昼夜节律 `circadian` 四段全 `1.0`、高粘滞凝视滤波 `gazeFilterTauMs: 120`、高熵随机性 `boltzmannTemperature: 0.75`、抛掷/连戳积累 `recentBounceEnergy` 驱动 `slime_belly_star_pop` 与 `slime_doze_puddle`、撞击锁定余震 `slime_jiggle_settle`、超级高弹物理 `floorRestitution: 0.72`）。

- **`[SLIME-E1]` 高频解压物理互动（`recentBounceEnergy` / 揉扁）与语言/记忆互动完全断联**：史莱姆的物种差异化核心是**“可揉捏抛掷解压的凝胶奇物”**（`poke` 不增加 `annoyance`，仅积攒 `recentBounceEnergy += 0.35`，`speciesStateMachine.ts:698-700`）；但用户连续抛掷弹跳、拍扁它吐星星后，后端主动调度与记忆系统对此毫无感知，既不会弹出“被揉扁解压/呼呼吐星”的即时气泡呼应，也不会记住用户高压加班时喜欢揉史莱姆解压的习惯。
- **`[SLIME-E2]` 低矮扁平几何特征与固定 `COMPACT_THRESHOLD_PX = 120` 错位**：史莱姆 `normal_0` 顶部 `top=20`（比猫 `top=10`、狗 `top=12` 低 8~10 逻辑格），`slime_nap_puddle` 压扁至 `scaleY=0.72` 时头顶空间极大，但在 `Live2DPetBubble.vue:43,73-75` 的 `0.5×` 以下小窗口时固定像素阈值 `120px` 仍会强制切入 28 字截断模式；且史莱姆弹起粒子/皇冠掉落恢复（`slime_crown_slip_recover`）时，底部气泡边界未随动态皇冠最高点自适应退让。
- **`[SLIME-E3]` “24h 无昼夜休眠粘液伙伴”定位与通用 `quiet_hours` / 唤醒逻辑冲突**：`slimeProfile.ts:749-754,779` 刻意取消生物钟衰落并设 `powerWakeAction: null`；但创建配置层与后端调度器仍套用人类作息默认规则，未提供针对夜间陪伴或高强度工作流无声视觉伴随的史莱姆专属策略。
- **`[SLIME-E4]` “高熵奇趣非人凝胶体”在人设模板、世界观与微动作上缺席**：`personaTemplates.ts` 全部 4 个模板均为日常人类语气，`prompts.py:12-17` 与 `service.py:440-512` 均无幻想凝胶生物（如“core temperature / 吸收画面情绪气泡 / 拟声词气泡”）的文风提示与世界观模板；且 `reply_done` 丢弃 `micro_action` 使史莱姆对话完毕无法同步吐泡泡或晃皇冠。
- **`[SLIME-E5]` 主聊天开心情绪未同步桌面史莱姆，阻断 `slime_bubble_split_preview` 触发**：同 `DOG-E4`，`speciesStateMachine.ts:1223-1228` 将双核分裂预览门控在 `emotion === 'happy'`，但主聊天 `ChatPanel.vue` 获得的开心回复被 `useLive2DPetStreamDelivery.ts:247-249` 忽略，导致桌面史莱姆失去核心高情绪反馈通道。

---

## 第 3 章：外部同类设计与工程参考调研（可核验来源与可行性对照）

本章所有外部来源均通过真实调研核验并保留完整名称与可访问 URL，重点对照第 1 章确立的 EchoMate 内部约束（`64×64` 精灵表 + `fillRect` 程序化图层 + Electron 透明窗 + FastAPI/JSONB/Redis/SSE）逐一判定工程可行性。

| 编号 | 外部来源名称与准确 URL | 核心设计 / 工程机制 | 对 EchoMate 的具体启发 | 对接第 1 章约束的可行性判定 |
|---|---|---|---|---|
| **`E1`** | **MDN Web Docs — `CanvasRenderingContext2D.imageSmoothingEnabled` & CSS `image-rendering`**<br>- https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/imageSmoothingEnabled<br>- https://developer.mozilla.org/en-US/docs/Web/CSS/image-rendering | 1. 显式锁定 `imageSmoothingEnabled = false` 与 `image-rendering: pixelated` 禁用双线性插值；<br>2. 严格锁定整数绘制坐标（`Math.floor`）与整数缩放倍率，消除亚像素坐标引发的像素块大小不一（mixels）。 | 解释了 `SH-P2` 成因：虽然 EchoMate 外层采用整数 `zoom`，但 `pixelPetDraw.ts` 在内部直接调用浮点 `ctx.scale(sx, sy)` 打破了整数格对齐。引入“逻辑网格内先做整数/离散化重采样再整数倍率 blit”或按 `zoom` 分级形变，可消除闪烁爬行感。 | **✅ 直接可用（低成本重构）**<br>无需修改 PNG 格式与 `silhouetteByFrame` 契约；前置条件是在 `zoom <= 2` 低倍率下用整像素偏移/微帧切换替代浮点 `0.98` 微缩放（否则四舍五入归零）。 |
| **`E2`** | **Saint11 (Pedro Medeiros) Pixel Art Tutorials & Lospec Pixel Art Database**<br>- https://saint11.art/img/pixel-tutorials/<br>- https://github.com/Saint11/Saint11Tutorials<br>- https://lospec.com/pixel-art-tutorials | 1. **Hue Shifting（色相偏移）**：阴影向冷色偏移、高光向暖色偏移，避免单纯降明度发灰；<br>2. **Selective Outlining (Sel-Out)**：按受光面与邻近色做阶梯明度外描边，减少与复杂桌面壁纸的硬切割感；<br>3. **Sub-pixel Animation**：通过边缘像素色阶微调代替整格硬移来表达微弱呼吸与弹性。 | 指导 `SH-P1/P3` 与三宠像素重绘：用色相偏移替换生硬暗色，用 Sel-Out 柔化对深/浅壁纸的边界切割，并用亚像素边缘色阶呼吸替代 `ctx.scale(1.018)` 的浮点爬行锯齿。 | **⚠️ 需前置调整（中低成本）**<br>修改 RGB 色板**不破坏** `silhouetteByFrame` 测试；但若 Sel-Out 引入 `0 < alpha < 255` 半透明外缘像素，需同步核验 `pixelPetHitMask.ts` Alpha 阈值避免膨胀误扩碰撞盒。 |
| **`E3`** | **Shimeji-ee 桌面宠物架构与环境感知**<br>- https://github.com/TigerHix/shimeji-ee<br>- https://github.com/LavenderSnek/ShimejiEE-cross-platform<br>- https://github.com/DalekCraft2/Shimeji-Desktop<br>- https://shimejiko.app/ | 1. **动作（`actions.xml`）与行为条件（`behaviors.xml`）声明式解耦**，按物种打包配置覆盖层；<br>2. **桌面环境边界感知（`environment`）**：不仅感知屏幕边缘，还能识别当前前景应用窗口顶栏与侧边，实现“蹲坐浏览器/IDE 窗口顶栏”。 | ① 将前端行为配置 + 后端人设起点/频率/VLM 策略统一封装为 `SpeciesEcosystemSpec`；<br>② 借鉴窗口顶栏栖息（Window-Perch），为三宠赋予物理环境偏好（猫蹲窗口顶栏打盹、狗沿任务栏跑动、史莱姆贴侧边粘附）。 | **⚠️ 需前置调整（中高成本）**<br>Electron Main 已有 `frontend/src/main/screen/foregroundWindow.ts`（L18、L51 已通过 `get-windows` 读取 `bounds: sanitizeBounds(foregroundWindow.bounds)`），但该 `bounds` 尚未通过状态同步/IPC 转发给 `live2DPetWindowController` 与渲染层；需扩展 Main 进程边界同步通道并加 `>=250ms` 节流防抖以应对多屏 DPI 缩放。 |
| **`E4`** | **BongoCat（Tauri v2 开源桌面伴侣：事件驱动与部件分层）**<br>- https://github.com/ayangweb/BongoCat | 1. **轻量桌面节拍驱动**：在不抢焦点、`click-through` 前提下将系统输入节奏映射为宠物局部微动作；<br>2. **模块化部件分层（Layered Rig）**：眼/爪/道具独立分层重绘，节省整帧重绘开销。 | EchoMate 已具备 `pixelPetExpressionPrimitives.ts` 分层，却缺非侵入式工作节奏感知——无需高频 VLM 截图即可用轻量系统节拍驱动三宠微表情（狗打气点头、猫趴下盯光标、史莱姆 Q 弹）。 | **⚠️ 需严格遵守隐私边界**<br>严禁监听任何按键字符或键位内容！可行安全折中：仅复用 Electron Main 已引入的 `powerMonitor.getSystemIdleTime()` 与前台窗口切换事件，提炼“活跃/专注/空闲”三态节奏摘要，零隐私风险。 |
| **`E5`** | **UIUC 论文：*Controlling Proactive Multimodal AI: Separating Perception from Participation*（SpotMe）**<br>- https://arxiv.org/abs/2611.22431 | 1. **感知与参与分离**：维持宽广的屏幕上下文感知通道，同时将打扰程度独立划分为 *Silence* / *Ask* / *Assist*；<br>2. **可解释的沉默（Inspectable Silence）**：把系统“看到了但选择不打扰”的决策透明展示给用户，消除隐私疑虑并建立信任。 | 精准对应 `ScreenProactiveReply` 已有的 `silent` / `react_only` / `bubble_comment` 三态：① 三物种可差异化配置参与倾向（猫偏 `Silence/react_only`，狗偏 `Assist/bubble_comment`，史莱姆偏 `react_only+micro_action`）；② 在 `ChatPanel`「桌宠记录」展示克制跳过/静默伴随摘要，化黑盒监视感为可见陪伴感。 | **✅ 直接可用（低成本增强）**<br>`ProactiveObserveExecutor` 已在 L1 `ScreenWorkingMemoryNode` 记录 `action` 与 `scene_summary`，只需调整 Prompt 倾向与前端轻量记录视图，无需 SQL 迁移。 |
| **`E6`** | **Spirit City: Lofi Sessions（环境型实用主义与条件解锁）**<br>- https://store.steampowered.com/app/2113850/Spirit_City_Lofi_Sessions/<br>- https://www.gamegrin.com/reviews/spirit-city-lofi-sessions-review/ | 1. **环境型共处（Ambient Utility）**：用外周视野中的微姿态、光影与小徽章传达陪伴，而非高干扰白底弹窗；<br>2. **条件共振解锁（Spiritdex）**：特殊形态/动作由“时段 + 用户当前活动 + 环境条件”共振触发。 | ① 用 `ScreenWorkingMemoryNode.app_category` / `activity`（coding、reading、video、idle）+ 时段驱动物种环境共振动作；② 为 `react_only` 增加非文本轻徽章微气泡，告别“桌宠气泡=通知弹窗”的单调感。 | **✅ 直接可用**<br>`ScreenProactiveReply` 已产出 `activity`、`app_category`、`workstream_pattern`，且 `pet_reaction` SSE 通道已就绪，仅需建立映射表与轻量徽章 UI。 |
| **`E7`** | **Tamagotchi / Neko Atsume / Finch（虚拟宠物养成与人格分化三范式）**<br>- https://finchcare.com/<br>- https://www.nekoatsume.com/ | 对比“高摩擦照料惩罚（Tamagotchi）”、“零焦虑鲜明原型（Neko Atsume）”与“生活习惯双向镜像（Finch）”，现代轻量伴侣应以**“鲜明不可混淆的原型 + 零焦虑记忆成长”**为核心。 | 确立 EchoMate 三宠生态基调：不做会饿死掉好感的电子鸡，而是结合 **Neko Atsume 鲜明性格原型 + Finch 记忆成长**——创建阶段即绑定鲜明物种起点，并将前端摸头/戳击/揉捏短时 `affinity` 接入后端 `character_memories` 与 `topic_affinity` 闭环。 | **⚠️ 需前置调整（Schema & IPC 扩展）**<br>当前 `SpeciesStateMachine` 为纯内存态。可在现有 PostgreSQL JSONB `character_profiles.proactive_policy_state` 内新增 `companion_bond` 子对象持久化轻量关系快照，避免新增 SQL 表或破坏性迁移。 |
| **`E8`** | **NVIDIA / Stanford 论文：*Deep Personalization: Continuous Context Observation for Local Proactive Agents*（Coco）**<br>- https://arxiv.org/abs/2611.13457 | 1. **悬浮桌面伴侣原型（Coco）**：不占主屏的轻悬浮形象结合持续上下文给出微线索；<br>2. **隐式信号自调节时机**：综合用户参与度、主动关闭（dismissal）及当前工作流模式动态校准干预频率。 | 印证 EchoMate 必须打通 `workstream_pattern` + 隐式忽略惩罚 + 长期上下文的统一节律调度：修复 `proactive_trigger.py` 忽略 AIMD 退避的缺口，并防止小狗“邀玩戳击”误触发 `bubble_ignored` 惩罚。 | **✅ 直接可用（已在架构内部分实现）**<br>后端已拥有 `workstream_pattern` 与 AIMD 状态结构，关键是补全 `proactive_trigger.py` 与前端 `ProactiveFeedbackSignal` 信号闭环。 |

---

## 第 4 章：精细化优化方案（规格评估 + 三桌宠独立像素与生态链设计）

### 4.0 像素规格评估与共性基础设施前置改造（`OPT-SH-*`）

遵循“**不预设硬性规格限制，由调研与技术基线客观评估**”原则，首先对像素逻辑网格是否扩容给出定量对比分析：

#### 4.0.1 像素规格演进决策评估：`64×64` 原生 `1×1` 升格 vs `80×80` / `96×96` 网格扩容

| 评估维度 | 方案 A：维持 `64×64` 逻辑网格 + 底图升格为原生 `1×1` 精细绘制（**推荐 Phase 1 主线**） | 方案 B：扩展逻辑画布至 `80×80` / `96×96`（或动态安全边距外延） |
|---|---|---|
| **有效像素密度增益** | 相比当前实质 `32×32` 2× 放大，信息密度**直接提升 4 倍**（毛发渐变、爪垫、方巾纹理、凝胶气泡折射均可在 64 格内精细刻画，且 `1×1` 描边与 `vfx-sheet.png` 天然同精度对齐）。 | 信息密度提升至 6.25×~9×，且头顶/尾侧绝对裕量更宽裕，完全无需裁切高跳/长尾。 |
| **整数 `zoom` 与小窗适配实测**（依 `pixelPetHitMask.ts` L48-56） | - `1.0×` 窗 (`360×520`)：`zoom = 4`，渲染区 `256×256` CSS px（饱满清晰）；<br>- `0.5×` 窗 (`180×260`)：`zoom = 2`，渲染区 `128×128` CSS px；<br>- `0.25×` 窗 (`90×130`)：`zoom = 1`，渲染区 `64×64` CSS px（完全不溢出 `90px` 宽）。 | - `1.0×` 窗：`80×80` 下 `zoom = floor(295.2/80) = 3`（渲染区缩至 `240×240`）；`96×96` 下 `zoom = 3`（`288×288`）；<br>- `0.5×` 窗：`zoom` **骤降至 `1`**（`80×80` 或 `96×96` CSS px，比当前 `128×128` 明显缩水）；<br>- **`0.25×` 窗 (`90×130`)**：`96×96` 即使 `zoom=1` 仍**超出 `90px` 窗口宽发生横向裁切！** |
| **测试与代码迁移成本** | **零破坏性重构**：保留 `PIXEL_PET_GRID_SIZE = 64`、枢轴 `(32, 60)` 与 `computePixelPetLayout` 公式，仅同步更新 `manifest.silhouetteByFrame`（待新底图导出后校准）与 `1×1` 坐标锚点。 | 需重算全量 `64` 相关硬编码常量、`clampPixelPetTransform` 边界逻辑、`live2DPetGeometry` 最小窗口尺寸与全套 `pixelPetDraw.test.ts` 几何断言。 |
| **最终架构结论** | **分两步演进（最优解）**：<br>1. **Phase 1（像素升格）**：保留 `64×64` 逻辑网格，**废除 `32×32` 2× 放大底图，全量升级为原生 `1×1` 精度像素画**（同步统一 `1px` Sel-Out 描边与程序化部件粒度）；<br>2. **Phase 2（VFX 溢出层分离，解决 `SH-P4`）**：保留核心角色体在 `[0..64]` 钳位，**仅允许 Layer 4 VFX 与 Layer 5 粒子绘制到角色外扩 `±8` 逻辑格安全缓冲区**（即 Canvas 逻辑画布维持 `64×64` 主体居中、VFX 通过动态避让锚点落在透明外缘而不占压耳尖/尾巴）。 | 仅当未来规划引入“大型手持道具/坐骑/双宠同框”时才考虑升至 `96×96`（届时须同步废弃 `0.25×` 极小窗口或放宽底窗宽至 `>= 128px`）。 |

#### 4.0.2 共性基础设施优化清单（`OPT-SH-*`）

| 优化编号 | 改造内容 | 回溯对应 | 适配性与前置调整条件 |
|---|---|---|---|
| **`OPT-SH-P1`** | **Mixel 消除与原生 `1×1` 渲染对齐**：① 将三宠底图由 `32×32` 2× 放大重绘为原生 `64×64` `1×1` 精度，引入 Hue Shifting 色阶与 Sel-Out 柔化描边；② `vfx-sheet.png` 按物种描边色动态着色或采用透明适配轮廓；③ 将浮点 `ctx.scale(sx, sy)` 改为“低缩放 `zoom <= 2` 走离散整像素偏移/亚像素色阶呼吸，`zoom >= 3` 先在高倍整数栅格对齐后再 blit”。 | `SH-P1`, `SH-P2`；`E1`, `E2` | 须同步更新 `pixelPetManifest.ts` 中的 `silhouetteByFrame`、`faceAnchor` 坐标及 `pixelPetDraw.test.ts` 边界夹具；若 Sel-Out 含半透明外缘，`pixelPetHitMask.ts` 需设置 Alpha 门限（如 `alpha >= 128` 才计入碰撞掩码）防止膨胀盒误扩。 |
| **`OPT-SH-P2`** | **像素化椭圆接触阴影 & 轮廓内嵌 `dangerTint`**：① 将 Layer 1 单矩形阴影改为 3 层阶梯像素椭圆（外柔内深），并随跳跃高度同步缩窄变淡；② 将 `dangerTint` 由“覆盖 `silhouetteByFrame` 矩形”改为先在离屏缓冲以 `globalCompositeOperation = 'source-atop'` 仅对非透明躯干像素染红后再合入主画布。 | `SH-P3` | 不改变 `clampPixelPetTransform` 钳位逻辑；需在 `PixelPetRendererAdapter` 预留 1 张复用的 `64×64` 离屏 scratch canvas，零每帧 GC 分配。 |
| **`OPT-SH-P3`** | **自适应 VFX 避让锚点 & 分部位命中子区**：① 根据当前 `bodyFrame` + `anatomyState` 的实占 BBox 自动推算 `vfxPrimary`/`vfxSecondary` 避让偏移（优先推向头顶两侧空隙，Phase 2 允许外扩至 `±8` 逻辑格安全缓冲区）；② 扩展 `speciesGestureProfile.ts` 的命中区域为 `crown/ear`、`head/cheek`、`belly`、`tail/rear` 4 个子区域。 | `SH-P4`, `SH-P7` | 需调整 `pixelPetDraw.test.ts` 中针对固定 `vfxPrimaryX/Y` 的断言，改为校验“VFX 实像素与本体+附件实像素交集为 0”；同时 `pixelPetDraw.test.ts` L164-277（`expectRectsInsideGrid`）与 L403-556（`measureTransformedBounds`）当前将**所有** `ctx.fillRect` 调用（含 Layer 4 回退 VFX 与 Layer 5 粒子）均纳入 `[0..64]` 边界检查，因此 Phase 2 启用外扩缓冲时须将上述边界断言精确限定在 Layer 2/3（躯干 + 解剖 + 五官）；`petPointerGestures.ts` 需在逆变换后传回归一化局部坐标 `(gridX, gridY)`。 |
| **`OPT-SH-P4`** | **持续 Lip-Sync 节拍器 + 高清缩略图采样 + 桌面/工作台能力对齐**：① `pixelPetAnimation.ts` 新增 `previewContinuousLipSync` 模式与按情绪分化的开合节拍（如 `sad` 低幅慢动、`happy` 轻快弹跳）；② `PixelPetThumbnail.vue` 乘以 `window.devicePixelRatio` 绘制，若目标尺寸非 `64` 整数倍，先绘制 `2×/3×` 整数倍离屏画布再做高质量抗锯齿缩略或保持 crisp 整数居中；③ `Live2DPreview` 补齐 `microAction` 调试按钮与真实 2D 碰撞盒子沙盒；④ `Live2DPetQuickReply` 在 `scaleMultiplier <= 0.5` 时自动切换为悬浮外置微胶囊输入条或一键拉起紧凑输入框，解决 `8px` 不可输入缺陷。 | `SH-P2`, `SH-P5`, `SH-P6` | `useLive2DPreview.ts` 需新增预览态连续嘴型时钟；`Live2DPetQuickReply.vue` 须通过 `live2DPetGeometry` 确认小窗模式下的弹出锚点与穿透状态释放。 |
| **`OPT-SH-E1`** | **全栈透传 `model_id` 物种身份契约（核心前置工程）**：将 `model_id` 注入 `CharacterReplyContext`（`contracts/runtime.py`）、`CharacterContextResolver`（`context_resolver.py`）、`PromptAssembler`（`prompts.py`）与 `ScreenProactiveRuntimeInput`（`character_runtime/service.py`），新增 `SpeciesEcosystemSpec` 声明式物种策略注册表。 | `SH-E1`, `CAT-E1/E3`, `DOG-E3`, `SLIME-E3/E4`；`E3` | **零数据库破坏性迁移**：`model_id` 已持久化于 `character_profiles.reply_strategy["live2d"]["model_id"]`，只需扩展内存 dataclass 与 `ContextPlanner` 拼装段；同步在 `CharacterRuntimeService._build_screen_proactive_system_prompt` 加入物种短前缀，保持 KV-Cache 帧间字节稳定。 |
| **`OPT-SH-E2`** | **打通 `reply_done.micro_action`、统一 AIMD 退避与 `interaction_id`、校准 `QuickReply` 通道**：① 修复 `useLive2DPetStreamDelivery.ts:151-157` 消费 `reply_done.micro_action` 并触发限时动作；② `Live2DProactiveTriggerExecutor`（`proactive_trigger.py`）强制读取 `policy_state.effective_interval_seconds` 遵守 AIMD 退避，并在 `extra_event_fields` 生成稳定 `interaction_id`；③ `Live2DPetQuickReply` 支持将消息写入 `live2d` 通道（或明确标记跨端同步）并为回复气泡挂上 `scheduleHide()` 自动消失与 `BubbleMetadata`。 | `SH-E3`, `SH-E4`, `SH-E5`；`E8` | 需同步更新 `useLive2DPetStreamDelivery.test.ts` 与 `test_proactive_trigger.py`；注意 `live2dPetState.ts` 对 `reply-done` 后短时 `microAction`（约 `1.8s`）的自动衰减清理。 |
| **`OPT-SH-E3`** | **补全 `ProactiveFeedbackSignal` 前端上报与短时↔长时双向情感闭环**：① 前端补齐 `bubble_positive`、`manual_observe`、`observation_paused`、`app_blocked`、`pet_hidden_after_bubble` 上报；② 在 `proactive_policy_state`（JSONB）新增 `companion_bond`（`pet_affinity`、`play_count`、`cool_down_until`、`last_interaction_kind`），通过轻节流 IPC/HTTP 与前端 `SpeciesStateMachine` 双向同步；③ 主聊天 `ChatPanel` 产生的情绪变化通过共享状态或 IPC 广播同步更新桌宠 `live2dPetState.emotion`。 | `SH-E3`, `CAT-E1/E5`, `DOG-E2/E4`, `SLIME-E1/E5`；`E7`, `E8` | JSONB `companion_bond` 须在 `policy_state.py` 的 `normalize_policy_state` 中做向后兼容缺省填充；前端状态汇报须做防抖节流（如 `>= 10s` 或关键事件结束时批量同步），避免高频点击轰炸 API。 |
| **`OPT-SH-E4`** | **打通主动链路记忆/Lorebook 与透明陪伴记录（SpotMe 模式）**：① `ScreenProactiveRuntimeInput` 开启轻量 Lorebook 关键词匹配（以 `app_name` + `scene_summary` 作为匹配源，预算 `<= 150 tokens`），周期文本问候引入 `recent_memory` 与物种关键词召回；② `ChatPanel`「桌宠记录」页签增加轻量“静默观察/伴随动作摘要”（展示 `react_only` 与关键跳过记录，可一键开关）；③ 在桌面端实现极简 `react_only` 徽章气泡（仅小图标/微表情，无长文打扰）。 | `SH-E6`；`E5`, `E6` | 需评估 `ScreenWorkingMemoryNode` 隐私脱敏边界：前端只展示通用场景标签（如“静默陪伴 · 专注写代码”）而不展示原始截图细节。 |
| **`OPT-SH-E5`** | **重塑创建向导模板绑定 & 治理 `pixelStyleOverride` 边界**：① `personaTemplates.ts` 新增/映射与三物种强绑定的起手模板（含推荐 `model_id`、默认 `proactive_frequency`、`quiet_hours` 与物种世界观词条）；② 右键菜单切换风格区分为「临时试穿体验（气泡提示与角标）」与「应用为当前伙伴形态（写入角色档案）」，消除静默撕裂。 | `SH-E2`, `SH-E7` | `CreateCharacter.vue` 提交创建接口扩展可选 `reply_strategy` 字段；`live2DPetWindowController.ts` 保留 `pixelStyleOverride` 试穿态并在界面显式标示。 |
| **`OPT-SH-E6`** | **隐私零风险工作节奏感知 & 窗口顶栏栖息（Phase 2 可选进阶）**：① 复用 `powerMonitor.getSystemIdleTime()` 与前台窗口切换频率构建本地“活跃/专注/休息”三态节拍驱动状态机微动作；② 扩展 `foregroundWindow.ts` 暴露带 `250ms` 防抖的前台窗口 `bounds`，结合物种物理偏好实现窗口顶栏栖息与真实本体边距碰撞。 | `1.3 物理边界`；`E3`, `E4` | 严格禁止任何键盘内容钩子；窗口栖息需在设置页提供独立开关与多屏 DPI 坐标回退校验。 |

#### 4.0.3 三桌宠差异化定位总览表

| 差异化维度 | `pixel-cat`（像素小猫） | `pixel-dog`（像素小狗） | `pixel-slime`（像素史莱姆） |
|---|---|---|---|
| **视觉与像素气质** | 奶油三花团子猫 · 傲娇灵动（冷暖三花分层、铃铛金属高光、可动猫须与优雅尾巴弧度） | 元气豆柴 · 忠诚活波（暖橘毛色渐变、豆豆眉立体感、抹茶布艺方巾纹理与欢快吐舌） | 晶透凝胶奇物 · 高弹魔幻（半透明层次内折射、宝石皇冠反光、随情绪/撞击变换内部内核物） |
| **物理与核心专属动作** | 空中翻身平衡（Air-Righting）、半侧转身冷战过渡、优雅伸懒腰理毛 | 悬空四肢划水（抱起）、前扑邀玩、激动转圈撒欢、梦中四腿抽动奔跑 | 果冻多向弹性形变（高恢复系数 `0.72`）、平摊融化、真·子液滴微分裂预览 |
| **生态角色定位** | **高冷夜行旁观伴侣**（低打扰、边界感强、嘴硬心软、需哄才融化） | **元气守望陪伴搭档**（高热忱、强作息节律、主动迎宾打气、久坐提醒） | **24h 凝胶解压奇物**（高随机奇趣、无昼夜疲劳、靠揉捏弹跳提供情绪减压） |
| **默认创建模板起点** | 「傲娇伴读猫」（绑定 `pixel-cat` + 铃铛/纸箱/小鱼干词条） | 「元气守望柴」（绑定 `pixel-dog` + 散步/喝水/骨头词条） | 「异界实验凝胶球」（绑定 `pixel-slime` + 核心温度/糖分词条） |
| **参与度分级（`E5` 映射）** | 高 `Silence / react_only` 比例（专注时静默陪夜，卡壳报错才短句毒舌关心） | 高 `Assist / bubble_comment` 比例（阶段完成夸夸、久坐提示休息） | 高 `react_only + micro_action` 比例（高频拟声/奇趣短泡，视觉动效大于长篇说教） |
| **触觉 ↔ 后端情绪闭环** | 触发 `cat_ignore_turnaway` 同步冷战冷却锁（防普通气泡瞬杀破冰）；长摸融化上报 `bubble_positive` | `1~3` 次邀玩戳击视为正向互动（抑制误判 `bubble_ignored`）；点击求关注小狗直达热情迎宾 | 高 `recentBounceEnergy` 解锁专属解压吐星吐槽，记忆“用户焦虑喜欢揉捏史莱姆”的习惯 |

---

### 4.1 像素小猫 `cat`（`pixel-cat`）精细化优化方案

#### 4.1.1 像素精细化设计（`OPT-CAT-P1` ~ `OPT-CAT-P4`）

- **`[OPT-CAT-P1]` 精灵表动作重绘与 `1×1` 三花细节升格**
  - **具体设计**：将 `cat.png` 13 帧重绘为原生 `1×1` 精细像素图，引入可可棕冷暖 Hue Shifting 阴影与 Sel-Out 描边；重点重构低分化帧：① `normal_1` 增加胸口绒毛微鼓与铃铛轻晃（不再仅动 64px 尾尖）；② `happy_0` 增加前爪微收与尾巴高竖心形弧度；③ `sad` 改为缩颈低肩垂爪坐姿（肩线下沉 3~4px）；④ `special_0` 改为明显的“抬右前爪贴近嘴边舔毛”动作；⑤ `action_1`（`cat_loaf_nap` 之前置伏地）与 `sleep` 明确拉开四肢伸展与缩团差异。
  - **回溯对应**：`CAT-P1`、`SH-P1`；`E2`。
  - **适配性与前置调整条件**：重绘不得超出 `64×64` 主体框，完成后须重新提取 13 帧 Alpha 并更新 `pixelPetManifest.ts` 中 `cat.silhouetteByFrame` 以通过 `pixelPetDraw.test.ts` L337-394 校验。
- **`[OPT-CAT-P2]` 补齐背身冷战过渡态并清理无效五官覆盖**
  - **具体设计**：① 在 `catProfile.ts` 的 `cat_ignore_turnaway`（L145-162）中清除背身期无效的正面五官 override；② 利用程序化层或重分配 `special_0`/`action_0` 之间的过渡微帧（在 `1350..1500ms` 与 `0..150ms` 注入半侧身回头瞥一眼过渡态：仅绘制单只斜睨侧眼 + 单侧猫须，尾巴微甩），实现“傲娇扭头不理 → 偷瞄一眼 → 勉强转回”的流畅演出。
  - **回溯对应**：`CAT-P2`。
  - **适配性与前置调整条件**：若通过程序化侧面微眼（新增 `isSideGlance` 分支）而非增加精灵表帧数实现，则完全兼容现有 13 帧格式；仅需在 `pixelPetDraw.ts` L509 扩展半侧身判断并保持总时长 `<= 4000ms` 收敛约束。
- **`[OPT-CAT-P3]` 猫耳/猫须比例重构与 VFX/蝴蝶路径避让**
  - **具体设计**：① 猫须在 `1×1` 坐标系中保留单像素精修感但加长斜向弧度（`4px` 渐淡两根），并绑定呼吸/怒态微颤；② 当 `ears-perked`/`ears-twitch` 激活时，VFX 锚点动态外移至耳侧外缘安全区（避开 `x=40..49, y=8..19` 与 `happy_1` 上跃帧左轮廓）；③ 将 `cat_stalk_butterfly`（`catProfile.ts` L281-288）蝴蝶生成 Y 坐标移至 `y=3..5` 高空弧线或前方低空 `y=26..34`（视窗外边缘安全区），避免横穿猫耳尖。
  - **回溯对应**：`CAT-P3`、`SH-P4`；`E1`。
  - **适配性与前置调整条件**：须先落实 `OPT-SH-P3`（VFX 外扩安全缓冲区与动态避让），否则在 `happy_1`（`top=6`）下 `[0..64]` 内已无完整 `16×16` 不重叠空间。
- **`[OPT-CAT-P4]` 专属空中翻身平衡（Air-Righting）下落帧与分部位摸猫反馈**
  - **具体设计**：为 `catProfile.ts` L476 `physics_fall` 替换 `happy_0` 借用帧——通过程序化叠层或复用 `action_1`（四爪张开伸展）配 `ears-airplane`（飞机耳）与甩尾弧线表现猫科空中转体平衡；同时利用 `OPT-SH-P3` 部位细分，实现“摸头顶呼噜眯眼”、“挠下巴仰头抬下颌”、“碰尾巴炸毛甩开”三段触觉差异。
  - **回溯对应**：`CAT-P4`、`SH-P7`。
  - **适配性与前置调整条件**：部位识别须先更新 `speciesGestureProfile.ts` 部位子框定义并同步更新 `speciesStateMachine.test.ts` 的手势单测用例。

#### 4.1.2 生态链优化设计（`OPT-CAT-E1` ~ `OPT-CAT-E5`）

- **`[OPT-CAT-E1]` 冷战滞回锁与跨端情绪联动**
  - **具体设计**：当 `SpeciesStateMachine` 进入 `poke_hiss -> cat_ignore_turnaway` 时，向 `live2dPetState` 与后端 `companion_bond` 写入短时 `cool_down_until`（并标记 `mood_stance = 'sulking'`）；① 在冷战期内收到非紧急后台定时消息时，**不强制中断背身动作**，而是改为在背身猫旁弹出傲娇短气话（如“……别以为搭话我就原谅你了”）；② 用户持续摸头 `>= 600ms` 融化后，同步向后端上报 `bubble_positive` 与解冻事件。
  - **回溯对应**：`CAT-E1`、`SH-E3`；`E7`, `E8`。
  - **适配性与前置调整条件**：须先改造 `speciesStateMachine.ts:884-905`（允许冷战态在特定 `sulking` 标定下维持背身并仅切换口吻），并依赖 `OPT-SH-E3` 的 `companion_bond` 同步通道。
- **`[OPT-CAT-E2]` 猫系昼夜双峰策略（午后打盹降频 + 深夜低噪陪夜）**
  - **具体设计**：为 `pixel-cat` 配置专属默认作息策略：午后 `13:00-16:00` 自动进入低打扰小憩期（气泡概率 `×0.6`）；深夜 `23:00-03:00` 即使启用了晚间陪伴模式，也优先允许 `react_only`（耳动警觉/追蝴蝶/安静趴下陪夜）而不弹出刺眼气泡打扰用户。
  - **回溯对应**：`CAT-E2`、`SH-E1`；`E5`, `E6`。
  - **适配性与前置调整条件**：须先落实 `OPT-SH-E1`（`SpeciesEcosystemSpec` 注入 `Live2DProactiveDecider`）并调整 `rules.ts` 中针对 `pixel-cat` 的默认 `quiet_hours` 推荐逻辑。
- **`[OPT-CAT-E3]` 猫系 VLM 观察策略与微动作闭环**
  - **具体设计**：向 `ScreenProactiveRuntimeInput` 注入猫系角色策略：`action` 权重优先倾向 `silent` / `react_only`（占比高于均值），在用户专注写代码/阅读时以 `peek`（偷看）或 `nod` 静默陪伴；仅当屏幕出现明确编译报错、长时间停滞或熬夜超时时触发 `bubble_comment`（<=30 字简短嘴硬心软吐槽），配合 `OPT-SH-E2` 修复让 `reply_done.micro_action` 同步带动耳尖微颤。
  - **回溯对应**：`CAT-E3`、`SH-E1`、`SH-E3`；`E5`, `E6`。
  - **适配性与前置调整条件**：依赖 `OPT-SH-E1` 与 `OPT-SH-E2` 前置落地，注意保持 `_build_screen_proactive_system_prompt` 前缀字节不变以维持 KV-Cache 命中率。
- **`[OPT-CAT-E4]` “傲娇伴读猫”创建模板与专属世界观词条**
  - **具体设计**：在 `personaTemplates.ts` 提供绑定的「傲娇伴读猫」起点模板（自动填入 `model_id: 'pixel-cat'`、外冷内热说话风格），并在 `LorebookCard` 提供一键预置词条（触发词：`小鱼干`、`纸箱`、`铃铛`、`熬夜`、`红缎带`），在屏幕观察遇到“深夜”或“卡壳”关键词时自动激活猫系反应。
  - **回溯对应**：`CAT-E4`、`SH-E2`、`SH-E6`。
  - **适配性与前置调整条件**：依赖 `OPT-SH-E4`（开启屏幕观察轻量 Lorebook 匹配）与 `OPT-SH-E5`（创建向导传参 `reply_strategy`）。
- **`[OPT-CAT-E5]` 猫系气泡视觉（羊皮暖白 + 猫耳折角）与轻抚正反馈**
  - **具体设计**：`Live2DPetBubble.vue` 依据 `pixelStyle === 'cat'` 切换暖奶油白底 + 可可棕细边与左上微折角风格，将 `'聊两句 ↗'` 替换为猫系克制文案（如 `'勉强聊聊 ↗'`）；冒泡期间用户连续摸头 `>= 800ms`（触发 `paw_note`）时自动暂停倒计时并向后端上报 `bubble_positive`，同步提升记忆显著度。
  - **回溯对应**：`CAT-E5`、`SH-P6`。
  - **适配性与前置调整条件**：须在 `Live2DPetBubble.vue` 接收 `pixelStyle` prop 并保证 `prefers-reduced-motion` 与深浅色模式对比度达标。

---

### 4.2 像素小狗 `dog`（`pixel-dog`）精细化优化方案

#### 4.2.1 像素精细化设计（`OPT-DOG-P1` ~ `OPT-DOG-P4`）

- **`[OPT-DOG-P1]` 消灭 0px 冗余 `thinking` 死帧 + 重绘情绪体态差异**
  - **具体设计**：① **立即重绘 `dog.png` 第 7 格 `thinking`**：改为“单前爪微抬挠耳/托腮 + 尾垂微停 + 歪头好奇”的专属思索帧，取消 `pixelPetAnimation.ts` L703 对 `special_0` 的强行借用（解放 `special_0` 专供互动歪头）；② 重绘 `normal_1`（前爪微踏步 + 胸毛起伏）、`happy_0`（张胸摇尾坐高 + 舌头准备位）、`sad`（垂头含胸 + 双爪内收低落坐姿），彻底告别仅靠尾尖 104~156px 区分情绪。
  - **回溯对应**：`DOG-P1`、`SH-P1`；`E2`。
  - **适配性与前置调整条件**：更新 `dog.png` 后须移除 `pixelPetAnimation.ts:703` 的 `style === 'dog' ? 'special_0' : 'thinking'` 绕行分支，并同步更新 `dog.silhouetteByFrame`。
- **`[OPT-DOG-P2]` 修复犬耳与 `thought_1..3` / VFX 严重重叠碰撞**
  - **具体设计**：在 `dog` 的歪头 frame（`special_0`）、新 `thinking` 帧及 `happy_1` 摇尾上跃帧上，利用 `OPT-SH-P3` 动态避让算法：当 `shiba-ears-tilt`/`perk` 激活或尾部向右延伸至 `x=63`（`special_1`）时，将 `vfxPrimary` 向右上外扩安全区移出至少 `4px`（与耳廓/尾尖保持 `>= 2px` 净间距），`vfxSecondary` 同步避让左耳轮廓。
  - **回溯对应**：`DOG-P2`、`SH-P4`。
  - **适配性与前置调整条件**：依赖 `OPT-SH-P3` 提供的外扩安全区；同步清理 `dog.png` 全局色板中 16px 异常残留耳粉 `#F7A89E`。
- **`[OPT-DOG-P3]` 修正 `action_0`（Play-Bow）双眼跨橘白横界并约束吐舌与方巾间距**
  - **具体设计**：① 在 `dog.png` 第 11 格 `action_0` 中，将白颊 `#FFF7EA` 上缘从 `y=32` 抬升至 `y=30`（覆盖 `x=18..41, y=30..33` 眼区底色），或配合下调 `resolveFaceYShift('dog', 'action_0')`（由 `4` 调至 `2~3`，下移需避免碰撞下方的方巾），使左眼 `lx=19..22` 与右眼 `rx=37..40` **在纵向上也完整落在奶油白脸颊 `#FFF7EA` 内**，不再骑跨 `y=31/32` 橘白横界；② 保持 `pixelPetDraw.ts:543-544` 在 `action_0` 下的 `pantExtended = false` 约束（或若未来对 `action_0` 开启伸舌动画，同步将抹茶方巾领口描边下移 `2px` 至 `y=46` / 限制舌尖 `<= my + 3`），确保吐舌下缘与方巾描边始终保留安全净距。
  - **回溯对应**：`DOG-P3`。
  - **适配性与前置调整条件**：若在 `dog.png` 内将白颊上缘抬升至 `y=30`，仅改色块不改变外轮廓，可零成本通过 `silhouetteByFrame`；若调整 `resolveFaceYShift` 或放开 `pantExtended`，须同步回归 `pixelPetDraw.test.ts` 的 `action_0` 五官坐标与间距断言。
- **`[OPT-DOG-P4]` 补齐“抱起踩水”与“梦中抽腿奔跑”专属动态并分化快乐表情**
  - **具体设计**：① 在程序化层新增“前爪悬空交替划水”覆写（或将 `action_1` 明确精修为可复用的前爪交替悬空/落地支撑姿态），供 `drag_paddle` 真实呈现小狗被拎起时前脚蹬空气动作；② `dog_dream_run` 改为在 `sleep` 帧下进行局部四肢/耳朵交替 `1px` 微摆与呼气 `bone` 粒子飘出，取代整身横向平移抽搐；③ 区分 `dog_happy_panting`（稳坐吐舌摇尾）与 `headpat_lean_in`（闭眼贴手前倾 + 粉红腮红 + 双倍摇尾频率）。
  - **回溯对应**：`DOG-P4`。
  - **适配性与前置调整条件**：若在程序化层叠加划水前爪，需将绘制矩形计入 `clampPixelPetTransform` 与 `drawBaseSpeciesAttachmentsForMask` 边界校验。

#### 4.2.2 生态链优化设计（`OPT-DOG-E1` ~ `OPT-DOG-E5`）

- **`[OPT-DOG-E1]` 打通“45s 求关注（`dog_attention_beg`）”→“一键点击迎宾对话”通道**
  - **具体设计**：当小狗处于 `dog_attention_beg` 状态且前端冷却就绪时，支持轻点小狗（区别于连戳邀玩）或悬停提示“小狗想跟你说两句”，一键触发带上下文的轻量化欢迎语（调用 `POST /live2d/proactive` 附带 `topic="dog_attention_beg"` 或本地预设元气招呼词兜底，避免受 180s 后台轮询死锁）。
  - **回溯对应**：`DOG-E1`、`SH-E4`；`E8`。
  - **适配性与前置调整条件**：需在 `Live2DPet/index.vue` 与 `proactiveScheduler.ts` 区分“用户主动响应求关注（走 `manual` 通道）”与“后台定时静默轮询”，避免误绕过用户的 `silent` 频率配置。
- **`[OPT-DOG-E2]` 将“前 3 次邀玩戳击”与气泡期摸头识别为正向反馈（消除误杀惩罚）**
  - **具体设计**：① 在 `useLive2DPetPointer.ts` 中，当气泡可见时用户对小狗进行抚摸或 `1~3` 次正向邀玩戳击（`poke_play_bow`），**立即暂停气泡自动隐藏倒计时**并向后端上报 `signal_type: 'bubble_positive'`（而非等到 `5.2s` 后误报 `bubble_ignored`）；② 仅当连戳 `>= 4` 次进入生气态关闭气泡时，才上报 `bubble_dismiss`。
  - **回溯对应**：`DOG-E2`、`SH-E3`；`E8`。
  - **适配性与前置调整条件**：须将 `SpeciesStateMachine` 的当前交互结果（`poke_play_bow` vs `poke_angry`）通过事件回调暴露给 `useLive2DPetPointer.ts` 与 `useLive2DPetBubble.ts`。
- **`[OPT-DOG-E3]` 晨间元气督导 & 久坐护航节律策略**
  - **具体设计**：对接 `dogProfile.ts` 强昼夜节律：在早间 `06:00-11:00` 提升主动问候活跃度（早安打气、计划确认）；结合工作流时长与系统空闲状态，在用户连续高专注久坐（如 `>= 60min` 无休息）时提高 `bubble_comment` + `cheer` 触发权重（提醒喝水、拉伸活动）；夜间 `23:00-06:00` 自动切换低声量晚安守望模式，不再高频率刷屏。
  - **回溯对应**：`DOG-E3`、`SH-E1`；`E4`, `E5`, `E6`。
  - **适配性与前置调整条件**：依赖 `OPT-SH-E1` 注入物种节律上下文及 `OPT-SH-E6` 提供的无隐私风险久坐/活跃时长摘要。
- **`[OPT-DOG-E4]` 跨端开心情绪同步解锁 `dog_spin_zoomies`（转圈撒欢）**
  - **具体设计**：修复主聊天情绪断层——用户在 `ChatPanel.vue`（`channel='chat'`）与小狗互动获得 `emotion === 'happy'` 回复或夸奖时，通过 Electron IPC / 共享状态同步广播 `character-emotion-sync` 至桌宠窗口，驱动小狗立刻在桌面触发 `dog_spin_zoomies`（转圈撒欢 + 骨头/星星粒子），并将高频陪伴事件纳入日常记忆。
  - **回溯对应**：`DOG-E4`、`SH-E3`；`E7`。
  - **适配性与前置调整条件**：需在 `useLive2DPetStreamDelivery.ts` 新增一个极轻量旁路监听器：对当前选中角色的 `'chat'` 通道 `reply_done` 仅同步 `emotion`（不抢占显示主聊气泡文本）。
- **`[OPT-DOG-E5]` “元气守望柴”模板绑定与抹茶方巾/散步世界观**
  - **具体设计**：将 `personaTemplates.ts` 的「元气搭子」升级/关联为「元气守望柴（绑定 `pixel-dog`）」，默认开启适度活力频率与健康休息提醒，并预置 `抹茶方巾`、`骨头`、`散步`、`早安`、`摸头` 等默认 `Lorebook` 触发词。
  - **回溯对应**：`DOG-E5`、`SH-E2`、`SH-E6`。
  - **适配性与前置调整条件**：依赖 `OPT-SH-E4` 与 `OPT-SH-E5` 前置改造。

---

### 4.3 像素史莱姆 `slime`（`pixel-slime`）精细化优化方案

#### 4.3.1 像素精细化设计（`OPT-SLIME-P1` ~ `OPT-SLIME-P4`）

- **`[OPT-SLIME-P1]` 消除 100% 冗余 `special_0` 死帧 + 移除硬编码腹内静态金星防碰撞**
  - **具体设计**：① **重绘 `slime.png` 第 8 格 `special_0`**：改为“凝胶顶冠微倾、内部核心上浮起泡的积蓄姿态”，消灭与 `normal_1` 的 0px 冗余；② **清除 `slime.png` 第 9 格 `special_1` 右腹硬编码的 `6×6` 静态金星**（释放 `#FFE066`/`#E39A28` 残留色，使 `special_1` 变为干净的高弹性微鼓透明帧），把金星彻底交由 `pixelPetExpressionPrimitives.ts` 的 `drawSlimeCore('core-spark')` 在正中或双侧安全区动态绘制，彻底消除与 `core-droplets` `(44, 41)` 及右眼 `(38..41, 42..45)` 的像素碰撞粘连。
  - **回溯对应**：`SLIME-P1`、`SH-P1`。
  - **适配性与前置调整条件**：清理 `special_1` 金星不改变其外轮廓 BBox（仍为 `(8,30)..(55,61)`），可平滑兼容 `silhouetteByFrame`；重绘 `special_0` 后需同步更新 `slime.silhouetteByFrame.special_0`。
- **`[OPT-SLIME-P2]` 按凝胶情绪底色动态覆写五官/腮红/口腔调色板**
  - **具体设计**：在 `pixelPetManifest.ts` 与 `pixelPetDraw.ts` 为史莱姆增加情绪色板覆写表（`emotionPaletteOverrides`）：① `angry`（珊瑚红 `#FF737C`/`#E83E5D` 底色）时，将 `cheek` 覆写为深莓红/炽橙红（如 `#D92B4B`）、`mouthOpen` 覆写为深酒红腔 `#5C1429` 配亮白齿/高光 `#FFF1F0`、`eye` 维持极深紫黑 `#2A0815`；② `sad`/`disappointed`（灰蓝底色）时同步柔化腮红与嘴腔明度。确保任何情绪+说话组合下五官对比度清晰锐利。
  - **回溯对应**：`SLIME-P2`。
  - **适配性与前置调整条件**：仅扩展 `PixelPetStyleManifest` 可选字段并在 `drawFacialExpressionLayer` 中做运行时调色板合并，无需更改 PNG 与 `silhouetteByFrame`。
- **`[OPT-SLIME-P3]` 半透明果冻视觉统一、`action_1` 皇冠贴合及 `sleep` 嘴型防沉底**
  - **具体设计**：① 为史莱姆程序化五官/内核应用与体色协调的微半透内部折射层（或对内悬浮物采用 `globalAlpha = 0.88` 溶入凝胶质感），同时通过 `OPT-SH-P1` 的整数栅格重采样缓解 `scaleX=1.24, scaleY=0.70` 极端压扁下的 `1px` 液面线断裂锯齿；② 针对 `action_1` 尖顶窄轮廓（宽 `16px`），将 `crown-slip` 皇冠宽度收窄为 `14~16px`（或增加皇冠底座微凹贴合弧），消除右侧 `4px` 悬空；③ 在 `sleep` 帧将 `resolveFaceYShift('slime', 'sleep')` 从 `6` 回调至 `3~4`（或微缩 `slime-o-jelly` 高度），确保嘴型下缘保持在 `y <= 56` 的亮蓝体区内，不再沉入底部深阴影带 `#1E6BC9`。
  - **回溯对应**：`SLIME-P3`、`SH-P2`；`E1`, `E2`。
  - **适配性与前置调整条件**：调整皇冠宽度与 `sleep` 面部 Y 偏移后，需同步复核 `slime.silhouetteByFrame.action_1` 与 `pixelPetDraw.test.ts` 的边界覆盖断言。
- **`[OPT-SLIME-P4]` 清理缩略图强插气泡并做实“双核微分裂预览”表现**
  - **具体设计**：① 移除 `resolvePixelPetThumbnailPose('slime')`（`pixelPetDraw.ts` L378-409）中硬注入的 `(47, 22)` 装饰气泡与 `1.04/0.96` 小数缩放，保证 `44px`/`48px` 小头像锐利通透；② 升级 `slime_bubble_split_preview`（`slimeProfile.ts` L287-303）：在 `pixelPetParticles` 新增迷你凝胶子球脱离轨道动画，配合本体左右轻微拉宽脉动与双内核心分离（`core-droplets` 对称外扩），真正展现史莱姆高能欢喜时的“欲分裂出小果冻”奇观。
  - **回溯对应**：`SLIME-P4`、`SH-P2`。
  - **适配性与前置调整条件**：扩展 `gel_drop` 粒子轨道需遵守 `MAX_PIXEL_PARTICLES <= 8` 与单粒子 `fillRect <= 8` 测试预算；清理缩略图硬插气泡需同步检查 `pixelPetDraw.test.ts` 中缩略图快照测试。

#### 4.3.2 生态链优化设计（`OPT-SLIME-E1` ~ `OPT-SLIME-E5`）

- **`[OPT-SLIME-E1]` 解压物理能量（`recentBounceEnergy`）接入即时轻气泡与压力记忆**
  - **具体设计**：当用户短时间内高频揉扁或抛掷弹跳史莱姆，使 `recentBounceEnergy >= 0.85` 并触发 `slime_belly_star_pop` 时，由前端记录一次“解压物理互动事件”：既可在本地触发俏皮拟声微反应，也可通过 `POST /live2d/proactive`（携带 `topic="slime_stress_bounce"`）或 `companion_bond` 上报服务端，让史莱姆吐出一句贴合当下场景的俏皮话（如“弹得晕乎乎吐星星啦，主人压力消掉一点没~”），并将“用户焦虑时偏好揉捏史莱姆”写入长期记忆 `character_memories`。
  - **回溯对应**：`SLIME-E1`、`SH-E3`；`E7`, `E8`。
  - **适配性与前置调整条件**：须加入冷却防刷门限（如每 `>= 5` 分钟最多触发 1 次语言上报），避免用户连续拖拽抛掷反复请求后端 LLM。
- **`[OPT-SLIME-E2]` 史莱姆专属气泡紧凑阈值与动态皇冠顶距避让**
  - **具体设计**：重构 `Live2DPetBubble.vue`（L43, L73-75）的固定 `COMPACT_THRESHOLD_PX = 120` 逻辑：改为结合当前有效 `availableBubbleHeight`（窗口顶留白至宠物当前帧最高实像素顶边，包含 `crown-pop` / 弹起粒子高度），使重心低矮的史莱姆在 `0.8×`~`1.5×` 下充分享受更大展示空间，而在 `slime_crown_slip_recover` 弹冠时气泡底部动态避让上移 `>= 6px`，小缩放下平稳切至 `compactText`。
  - **回溯对应**：`SLIME-E2`、`SH-P6`。
  - **适配性与前置调整条件**：依赖 `PixelPetRendererAdapter.getBubbleAnchor()` 将动态 `anatomyState`（如 `crown-pop` 顶边界）实时纳入 `maxBottomPx` 计算。
- **`[OPT-SLIME-E3]` 全天候无休粘液伴随与视觉异动优先策略**
  - **具体设计**：在 `SpeciesEcosystemSpec` 中为 `pixel-slime` 设定平缓无昼夜衰落的陪伴权重（适配程序员深夜加班/全天候伴读场景），默认弱化机械钟表打扰，转为**视觉画面显著突变或工作流持续过长时**优先触发高弹性 `react_only` 变色/晃皇冠/吐气泡伴随。
  - **回溯对应**：`SLIME-E3`、`SH-E1`；`E5`, `E6`。
  - **适配性与前置调整条件**：依赖 `OPT-SH-E1` 物种策略表注入 `Live2DProactiveDecider` 与 `ProactiveObserveExecutor`。
- **`[OPT-SLIME-E4]` 新增“异界凝胶生物”模板、高熵奇趣文风与微动作对齐**
  - **具体设计**：在 `personaTemplates.ts` 新增第 5 个非人幻想起点模板「奇趣凝胶史莱姆」（绑定 `pixel-slime`），在 `prompts.py` 与 `_build_screen_proactive_system_prompt` 为 `pixel-slime` 注入非人萌物口吻指引（允许拟声“啵唧/咕噜”、把屏幕内容想象成“吸收颜色/尝尝代码味道”），并预置 `皇冠`、`核心温度`、`能量果冻`、`冒泡` 等 `Lorebook` 词条；配合 `OPT-SH-E2` 让 `reply_done.micro_action` 同步带动皇冠晃动。
  - **回溯对应**：`SLIME-E4`、`SH-E2`、`SH-E6`。
  - **适配性与前置调整条件**：依赖 `OPT-SH-E1`、`OPT-SH-E2`、`OPT-SH-E4` 与 `OPT-SH-E5`。
- **`[OPT-SLIME-E5]` 主聊天高喜悦情绪跨端同步激发 `slime_bubble_split_preview`**
  - **具体设计**：与 `OPT-DOG-E4` 共享旁路情绪同步通道：当用户在主聊天发送有趣内容或收到 `emotion === 'happy'` 的回复时，同步更新桌面史莱姆情绪为 `happy`，立刻触发双凝胶核 `slime_bubble_split_preview` 欢跃微分裂动画，形成跨端一致的情绪视觉奇观。
  - **回溯对应**：`SLIME-E5`、`SH-E3`。
  - **适配性与前置调整条件**：共享 `OPT-DOG-E4` 的跨端情绪同步事件与 `Live2DPet` 订阅逻辑。

---

## 第 5 章：仓库驱动的客观验收标准与分阶段迭代路线图

本章所有验收标准均由仓库现有测试套件（`vitest` + `pytest`）、Canvas2D 渲染契约及全栈接口提炼而来，每一项均具备可自动化校验的定量通过线。

### 5.1 像素与渲染客观验收标准（`METRIC-P1` ~ `METRIC-P10`）

| 编号 | 验收指标名称 | 对应测试入口 / 检验方法 | 客观定量通过线 | 关联优化项 |
|---|---|---|---|---|
| **`METRIC-P1`** | **零冗余死帧率** | 扩展 `pixelPetDraw.test.ts`（RGBA 逐帧像素 diff 校验） | 三张精灵表各 13 帧内，任意两帧之间 **0 对 100% 像素全等**（彻底消灭 `dog` `normal_0===thinking` 与 `slime` `normal_1===special_0`）。 | `OPT-DOG-P1`, `OPT-SLIME-P1` |
| **`METRIC-P2`** | **核心动作帧有效分化量** | RGBA 像素 diff 统计（排除仅尾尖微调） | `sad`、`thinking`、`special_0`、`sleep`、`action_0/1` 相对于 `normal_0` 在躯干/头肩/四肢区域的有效变化像素须满足预设几何门槛（单靠尾巴 100px 变化判定不通过）。 | `OPT-CAT-P1`, `OPT-DOG-P1` |
| **`METRIC-P3`** | **Mixel 分辨率一致率** | PNG `2×2` 块非均一率统计 + 程序化格网检查 | 升格后三张 `64×64` PNG 均为原生 `1×1` 精细绘制（非 `2×2` 机械放大块），且程序化描边、高光与 VFX 均统一在 `1×1` 尺度对齐。 | `OPT-SH-P1` |
| **`METRIC-P4`** | **全边界零越界 & `silhouetteByFrame` 一致** | `pixelPetDraw.test.ts` L337-571 & `speciesStateMachine.test.ts` L798-885 | 全部基础状态与状态机复合变换下主体渲染矩形严格位于 `[0..64]`（误差 `<= 0.05`）；所有 39 帧 PNG+基础附件 BBox 与 `manifest.silhouetteByFrame` **0 像素偏差**。 | `OPT-SH-P1`, `OPT-CAT-P1/P2`, `OPT-DOG-P1/P3`, `OPT-SLIME-P1/P3` |
| **`METRIC-P5`** | **VFX 与本体/耳部零遮挡碰撞** | `pixelPetDraw.test.ts` 新增双层实像素掩码交集检查 | 全部 39 帧×各解剖态下，Layer 4 `primaryVfx`/`secondaryVfx` 非透明像素与底图+耳/皇冠非透明像素交集数 **= 0 px**（修复当前 `dog` `special_0` 12px 重叠与 `cat` 压耳）。 | `OPT-SH-P3`, `OPT-CAT-P3`, `OPT-DOG-P2` |
| **`METRIC-P6`** | **五官/内嵌物对比度与零重叠** | 离屏合成像素亮度比与碰撞扫描 | ① `slime` `angry`（红态）腮红/口腔与底色相对对比度显着达标（`>= 3.0:1` 或等价色差 $\Delta E$）；② `drawSlimeCore` 滴露与 `special_1` 区域 **0 px 碰撞**；③ `dog` `action_0` 双眼纵横两向均完整落在奶油白颊 `#FFF7EA` 内（不骑跨 `y=31/32` 橘白横界）且吐舌在 `pantExtended` 下与方巾仍 **0 px 粘连**；④ `slime` `sleep` 嘴型不跌入底阴影带。 | `OPT-DOG-P3`, `OPT-SLIME-P1/P2/P3` |
| **`METRIC-P7`** | **缩略图锐度与 DPR 对齐** | `PixelPetThumbnail` 单测（模拟 `size=44/48`, `DPR=1/1.5/2`） | 缩略图绘制缓冲尺寸严格乘以 `DPR`，`1px` 细线（猫须/眼高光/轮廓）不发生断裂吞没，且 `slime` 缩略图无 `(47,22)` 杂点气泡。 | `OPT-SH-P1`, `OPT-SH-P4`, `OPT-SLIME-P4` |
| **`METRIC-P8`** | **Lip-Sync 持续性与 `dangerTint` 轮廓保真** | `pixelPetAnimation.test.ts` & `pixelPetDraw.test.ts` | ① 连续预览模式下 `talking` 周期张嘴有效帧占比 `>= 50%`（不再退化为 1/6）；② `dangerTint` 在主体轮廓外透明像素的红色 Alpha **= 0**（无矩形红框）。 | `OPT-SH-P2`, `OPT-SH-P4` |
| **`METRIC-P9`** | **帧率预算、粒子上限与统计分化** | `pixelPetFramePacing.test.ts` & `speciesStateMachine.test.ts` | ① 维持 4 档节拍（`14/32/40/65ms`）与 `MAX_PIXEL_PARTICLES <= 8`；② 限时状态 `<= 4000ms` 收敛；③ 4 语义桶 Boltzmann 检验维持 $\chi^2 > 16.27$（$p < 0.001$）且最大桶差 `>= 15%`；④ 非 `cat` 禁出 `cat-w`。 | `OPT-SH-P4`, `OPT-CAT-P2/P4`, `OPT-DOG-P4`, `OPT-SLIME-P4` |
| **`METRIC-P10`** | **全缩放 UI 可用性与工作台能力对等** | `Live2DPet.test.ts` & `Live2DPreview.test.ts`（`0.25×`~`1.5×` 全档位） | ① 6 档缩放下 `Live2DPetBubble` 与头顶/皇冠净间距 `>= 4px`；② `0.25×` 下 `QuickReply` 具备可用输入宽度或优雅降级；③ 工作台可直接触发 `microAction` 与 2D 物理碰撞沙盒。 | `OPT-SH-P4`, `OPT-CAT-E5`, `OPT-SLIME-E2` |

### 5.2 生态链与跨端一致性客观验收标准（`METRIC-E1` ~ `METRIC-E8`）

| 编号 | 验收指标名称 | 对应测试入口 / 检验方法 | 客观定量通过线 | 关联优化项 |
|---|---|---|---|---|
| **`METRIC-E1`** | **后端物种上下文透传覆盖率** | `backend_cloud/tests/character_runtime/test_context_planner.py`, `test_service.py`, `test_screen_proactive_observe_service.py` | `CharacterReplyContext` 与 `ScreenProactiveRuntimeInput` 100% 携带规范化 `model_id`，三宠生成的系统/指令 Prompt 片段具备可断言的物种特征差异（不再字节相同）。 | `OPT-SH-E1`, `OPT-CAT-E3`, `OPT-DOG-E3`, `OPT-SLIME-E4` |
| **`METRIC-E2`** | **`reply_done.micro_action` 与 `interaction_id` 零丢失** | `useLive2DPetStreamDelivery.test.ts` & `test_proactive_trigger.py` | `reply_done` 携带 `micro_action` 时 `live2dPetState.microAction` 不被清零；所有 `display_target === 'live2d'` 主动消息（含文本定时主动）100% 携带非空 `interaction_id`，点击气泡 100% 产出 `ProactiveContextAnchor`。 | `OPT-SH-E2` |
| **`METRIC-E3`** | **`ProactiveFeedbackSignal` 覆盖与记忆权重提升** | `Live2DPet.test.ts` & `proactive-feedback` 集成测试 | 前端对后端 8 种反馈信号消费覆盖率从 `3/8`（37.5%）提升至核心交互全覆盖（补齐 `bubble_positive`、`manual_observe`、`observation_paused`、`pet_hidden_after_bubble`）；正反馈可实测使日级屏幕纪要 `salience +15`（上限 80）。 | `OPT-SH-E3`, `OPT-CAT-E5`, `OPT-DOG-E2` |
| **`METRIC-E4`** | **全链路 AIMD 退避一致性** | `test_proactive_trigger.py` & `test_screen_proactive_observe_service.py` | 连续上报 `N=3` 次 `bubble_ignored` / `bubble_dismiss` 后，`effective_interval_seconds` 按 `base * 2^N` 增长（上限 `14400s`），且**纯文本主动路径与屏幕观察路径严格遵循同一退避间隔**。 | `OPT-SH-E2` |
| **`METRIC-E5`** | **三物种生态策略与状态闭环分化** | 扩展 `speciesStateMachine.test.ts` & `live2d_proactive/domain/test_decider.py` | 同等输入下：① 深夜 `cat` 活跃乘数 `1.25` vs `dog` `0.55`、`slime` 昼夜标准差 `0`；② 连戳 `2` 次 `cat` 进入冷战滞回（且不因普通后台气泡秒破冰）、`dog` 保持正向邀玩（不误报 `bubble_ignored`）、`slime` 积累 `recentBounceEnergy`；③ 编码报错场景 `cat` `react_only` 占比显着高于 `dog`。 | `OPT-CAT-E1/E2`, `OPT-DOG-E1/E2`, `OPT-SLIME-E1/E3` |
| **`METRIC-E6`** | **跨端情绪同步与 `QuickReply` 闭环** | `Live2DPet.test.ts` & `useLive2DPetStreamDelivery.test.ts` | 主聊天 `channel='chat'` 返回 `emotion === 'happy'` 时，桌面小狗/史莱姆同步切换情绪并可触发 `dog_spin_zoomies` / `slime_bubble_split_preview`；`QuickReply` 回复气泡自动隐藏计时与 `ProactiveContextAnchor` 行为同主气泡一致。 | `OPT-SH-E2`, `OPT-SH-E3`, `OPT-DOG-E4`, `OPT-SLIME-E5` |
| **`METRIC-E7`** | **Lorebook 命中与 `pixelStyleOverride` 边界防护** | `backend_cloud/tests/character_runtime/` & `windowControllers.test.ts` | 屏幕观察 `observe_screen` 与定期问候均可命中角色专属 `LorebookEntry`；绑定非 `default` `model_id` 的角色在被临时覆盖皮肤时，界面显式标识“试穿态”而不静默漂移档案身份。 | `OPT-SH-E4`, `OPT-SH-E5`, `OPT-CAT-E4`, `OPT-DOG-E5`, `OPT-SLIME-E4` |
| **`METRIC-E8`** | **性能、隐私与全量回归零破坏** | `proactiveScheduler.test.ts`、前后端 CI 全量套件（`pnpm run test/typecheck/lint` & `uv run pytest -q`） | `proactive_observe` 受理延迟 `< 150ms`（推理不占 DB 连接）；无键盘内容监听钩子；前后端现有全量测试与类型检查 100% 零回归通过。 | `OPT-SH-E6` 及全部优化项 |

---

### 5.3 分阶段迭代开发路线图（Phase 0 ~ Phase 3）

| 阶段 | 阶段目标与核心交付 | 包含优化项 | 依赖关系与关键风险控制 |
|---|---|---|---|
| **Phase 0：契约修复与生态链打通（低风险高回报）** | 修复代码层“已定义未接通”的生态断裂与渲染 bug，暂不重绘 PNG 资产。 | `OPT-SH-P2`（轮廓 `dangerTint`）、`OPT-SH-P4`（连续 Lip-Sync 与 `QuickReply` 自动隐藏/小窗降级）、`OPT-SH-E1`、`OPT-SH-E2`、`OPT-DOG-E2`、`OPT-DOG-E4`、`OPT-SLIME-E5` | **零素材依赖**，优先修复 `proactive_trigger.py` AIMD 退避、`reply_done.micro_action` 丢弃与误报 `bubble_ignored` 等高痛点缺陷；以 `METRIC-E1/E2/E4/E6` 验收。 |
| **Phase 1：像素升格、`1×1` 统一与死帧清理（视觉跃迁）** | 消除 Mixels 与冗余死帧，建立 `64×64` 原生 `1×1` 精细底图与程序化适配。 | `OPT-SH-P1`、`OPT-SH-P3`（VFX 安全外扩与部位子区）、`OPT-CAT-P1~P4`、`OPT-DOG-P1~P4`、`OPT-SLIME-P1~P4` | **强依赖排序**：美术输出新 `cat.png`/`dog.png`/`slime.png` 时必须同步校准 `pixelPetManifest.ts` 的 `silhouetteByFrame` 与 `faceAnchor`；通过 `METRIC-P1..P9` 全量自动化栅格核验后再合入主干。 |
| **Phase 2：三物种差异化生态闭环与 UX 升级** | 完成从创建向导、世界观词条、昼夜/参与策略到气泡皮肤与双向情感记忆的全链路分化。 | `OPT-SH-E3`、`OPT-SH-E4`、`OPT-SH-E5`、`OPT-CAT-E1~E5`、`OPT-DOG-E1/E3/E5`、`OPT-SLIME-E1~E4` | 依赖 Phase 0 透传契约与 Phase 1 部位子掩码；JSONB `companion_bond` 须做好旧数据缺省兼容与防抖节流，以 `METRIC-E3/E5/E7` 与 `METRIC-P10` 验收。 |
| **Phase 3：桌面环境共振与物理体验进阶（可选探索）** | 实现零隐私风险桌面工作节奏驱动与前台窗口顶栏栖息物理。 | `OPT-SH-E6`（窗口顶栏栖息 + 系统空闲节拍感知 + 真实本体边距碰撞） | 须经过多屏 DPI 缩放防抖测试与严格隐私审计（严禁按键钩子），默认提供用户可关闭开关；以 `METRIC-E8` 验收。 |

---

### 5.4 附录：全链路四环追溯总表（问题 → 调研 → 方案 → 验收）

| 问题编号 | 归属对象 | 外部参考 | 对应优化方案 | 对应客观验收指标 |
|---|---|---|---|---|
| `SH-P1`, `SH-P2` | 共性渲染 | `E1`, `E2` | `OPT-SH-P1`, `OPT-SH-P4` | `METRIC-P3`, `METRIC-P7` |
| `SH-P3` | 共性渲染 | `E2` | `OPT-SH-P2` | `METRIC-P8` |
| `SH-P4`, `SH-P7` | 共性交互 | `E1`, `E3` | `OPT-SH-P3` | `METRIC-P4`, `METRIC-P5` |
| `SH-P5`, `SH-P6` | 共性 UI/口型 | `E5`, `E6` | `OPT-SH-P4` | `METRIC-P8`, `METRIC-P9`, `METRIC-P10` |
| `SH-E1` ~ `SH-E7` | 共性生态链 | `E3`, `E5`, `E6`, `E7`, `E8` | `OPT-SH-E1` ~ `OPT-SH-E6` | `METRIC-E1` ~ `METRIC-E8` |
| `CAT-P1` ~ `CAT-P4` | `pixel-cat` 像素 | `E1`, `E2`, `E3` | `OPT-CAT-P1` ~ `OPT-CAT-P4` | `METRIC-P2`, `METRIC-P4`, `METRIC-P5`, `METRIC-P9` |
| `CAT-E1` ~ `CAT-E5` | `pixel-cat` 生态 | `E5`, `E6`, `E7`, `E8` | `OPT-CAT-E1` ~ `OPT-CAT-E5` | `METRIC-E1`, `METRIC-E3`, `METRIC-E5`, `METRIC-E7` |
| `DOG-P1` ~ `DOG-P4` | `pixel-dog` 像素 | `E1`, `E2` | `OPT-DOG-P1` ~ `OPT-DOG-P4` | `METRIC-P1`, `METRIC-P2`, `METRIC-P5`, `METRIC-P6`, `METRIC-P9` |
| `DOG-E1` ~ `DOG-E5` | `pixel-dog` 生态 | `E4`, `E5`, `E6`, `E7`, `E8` | `OPT-DOG-E1` ~ `OPT-DOG-E5` | `METRIC-E1`, `METRIC-E3`, `METRIC-E5`, `METRIC-E6`, `METRIC-E7` |
| `SLIME-P1` ~ `SLIME-P4` | `pixel-slime` 像素 | `E1`, `E2` | `OPT-SLIME-P1` ~ `OPT-SLIME-P4` | `METRIC-P1`, `METRIC-P6`, `METRIC-P7`, `METRIC-P9` |
| `SLIME-E1` ~ `SLIME-E5` | `pixel-slime` 生态 | `E5`, `E6`, `E7`, `E8` | `OPT-SLIME-E1` ~ `OPT-SLIME-E5` | `METRIC-E1`, `METRIC-E5`, `METRIC-E6`, `METRIC-E7`, `METRIC-P10` |
