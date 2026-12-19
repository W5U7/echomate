# 主流桌面端与 AI 客户端 UI/UX 调研及 EchoMeta 设计决策说明

> 目标范围：面向 EchoMeta 桌面端应用（Electron + Vue 3）全应用视图切换、设置页信息架构与视觉统一化改造，保留现有浅色卡片视觉基因、设置页顶部身份卡片、非贴边浮动双卡片布局及左侧 72px 图标导航栏框架。

---

## 1. 调研范围与分析框架

本次调研选取 6 款具有代表性的现代桌面端与 AI 原生客户端产品：**Claude Desktop**、**ChatGPT Desktop**、**Cursor**、**Linear**、**Notion**、**Raycast**。它们均在跨平台桌面容器（Electron / 原生混合壳）内实现了接近原生水准的响应速度与一致性体验。

评估围绕三个与 EchoMeta 痛点直接相关的核心维度展开：

1. **导航层级（Navigation Hierarchy）**：持久窗口外壳（标题栏 / 左侧一级导航栏）与局部视图二级导航的职责划分，如何避免跨区域重绘与上下文迷失。
2. **视图与标签切换过渡（View & Tab Transitions）**：主路由切换与子标签切换的动效作用域、时长控制、零闪烁（Zero-Flicker）及 `prefers-reduced-motion` 无障碍支持。
3. **设置页信息架构（Settings Information Architecture）**：卡片分组、表单控件高度与对齐密度、按钮/下拉层级以及即时反馈状态（校验、保存、空态/错误态）。

---

## 2. 主流产品 UI/UX 横向对比表

| 参考产品 | 导航层级结构 | 视图与标签切换过渡策略 | 设置页信息架构与视觉节奏 | 对 EchoMeta 的核心启示 |
|---|---|---|---|---|
| **Claude Desktop** | 极简左侧持久栏 + 对话主画布；设置以独立分区面板呈现，不打断主框架 | 主对话与功能区切换近乎即时（0ms 结构位移），仅局部浮层/菜单保留轻量化微交互 | 分区明确（个人资料、外观、能力与隐私），表单宽度受控、描述文字紧随标题，强调冷静留白 | 持久壳层（标题栏、侧栏）绝对静止；隐私开关与模型配置需有清晰边界与克制文案 |
| **ChatGPT Desktop** | 紧凑侧栏切换会话与模型工作区；个人与设置入口收口在左下角用户菜单 | 视图切换无全屏滑入/淡出阻断；面板内部通过轻量状态刷新保持连续感 | 左侧分类目录 + 右侧分组表单，开关与选择器高度统一，危险操作底部隔离 | 保持左下角设置菜单收口习惯，统一表单控件高度与操作栏分割线 |
| **Cursor** | 最左侧固定窄图标栏（Activity Bar）+ 可切换工作面板 + 全局命令面板（`Ctrl/Cmd+K`） | 一级图标切换零整屏动画、无白屏间隙；仅面板内局部列表或标签切换保持快速响应 | 结构化分组（General / Models / Features），搜索与按键提示清晰，高密度但不杂乱 | 保留 EchoMeta 72px 左侧图标栏与 `Ctrl/Cmd+K` 命令面板，强化键盘可达性与列表滚动跟随 |
| **Linear** | 固定极细侧栏 + 稳定主内容区；高频功能与设置分区支持快捷键直达 | 严格遵循“速度即体验”，主视图瞬时切换，拒绝阻塞式 `out-in` 退场等待 | 极克制的表面层级（1px 细边框 + 轻量圆角面板），表格/数字使用等宽对齐，主次按钮语义严格 | 统一全应用卡片圆角（`12px`）、细边框与轻校准阴影；数据指标使用 `tabular-nums` |
| **Notion** | 持久工作区侧栏 + 主文档区；“设置与成员”采用“左分类导航 + 右内容面板”双栏结构 | 一级切换无整屏位移；设置子标签切换时左侧导航与顶部标题完全不动，仅右侧正文更新 | 明确的个人/工作区层级分组、统一的 Section 标题规范（小标签 + 主标题 + 辅助说明）与一致操作区 | 设置页切换子标签时必须固定顶部卡片与左侧子导航，仅局部刷新右侧表单内容 |
| **Raycast** | 键盘优先的命令面板中心 + 简洁头部选项卡式设置窗口 | 命令列表高亮、过滤与子视图切换无拖拽感，微动效控制在 `~100ms` 内，无多余位移动画 | 极高一致性的控件尺寸、搜索栏图标提示、焦点环（Focus Ring）以及内联 Toast 状态反馈 | 统一命令面板图标与键盘滚动定位；所有按钮/输入框采用统一焦点环与内联 `StateBlock` 状态块 |

---

## 3. 提炼的核心设计原则（Design Principles）

基于上述对比分析，提炼出指导本次 EchoMeta 改造的 5 条核心原则：

- **P1 持久框架零位移（Stationary Shell Invariant）**：顶部窗口标题栏（`AppTitleBar`）、左侧 72px 图标导航栏（`Sidebar`）、设置页顶部身份卡片与左侧子菜单在导航及子标签切换过程中保持 100% 静止、不卸载、不闪烁。
- **P2 作用域微过渡（Scoped Motion Restraint）**：彻底移除全屏级 `mode="out-in"` 阻塞动画与整屏 `translateY` 位移；主路由切换瞬时完成以消除空白闪烁，仅在设置子标签、角色配置标签、工作台检查器等**局部内容容器**施加 `≤110ms`、纯透明度的入场微过渡，并完整响应 `prefers-reduced-motion: reduce`。
- **P3 统一卡片几何与表面层级（Unified Surface & Elevation Grammar）**：在保留浮动圆角卡片与渐变背景底色的前提下，统一全应用表面 Token：浮动卡片统一 `12px` 圆角（`--em-radius-md`）、`1px` 细边框（`--em-border`）与校准后的 `--em-shadow-card`，消除同一页面混用 `8px`/`12px`/`16px` 圆角的割裂感，并修复深色模式下的硬编码浅色底色残留。
- **P4 一致的控件与动作层级（Consistent Control & Action Hierarchy）**：标准化输入/选择控件高度（常规 `40px`、紧凑工具栏 `34px`）与 `8px` 控件圆角（`--em-radius-sm`），统一按钮语义层级（`primary` / `secondary` / `ghost` / `danger`）、统一下拉箭头样式与 `:focus-visible` 焦点环，并以标准化 `StateBlock` 承载加载/空态/错误态。
- **P5 渐进式信息密度与清晰反馈（Progressive Disclosure & Immediate Feedback）**：规范分区头部排版（`12px` 强调眉标 + `20px` 标题 + `13px` 辅助说明），对齐表单列宽与底部操作区分割线，对账号时间、Token 用量等数值启用 `tabular-nums`，确保内联提示与离开未保存拦截清晰可靠。

---

## 4. 调研结论与 EchoMeta 改动一一对应表（含 R4 边界约束）

| 调研结论 / 设计原则 | EchoMeta 具体落地改动 | 涉及主要文件 | R4 边界与功能完整性保障 |
|---|---|---|---|
| **P1 持久框架零位移 + P2 作用域微过渡** | 1. 移除 `App.vue` 根 `<Transition name="route-page" mode="out-in">` 及全局 `.route-page-*` / `.content-page-*` 位移规则。<br>2. 移除 `layouts/mainapp/index.vue` 的 `<Transition name="content-page" mode="out-in">` 及 `:key="matchedRoute.fullPath"`；改用 `resolveRouteViewKey(matchedRoute)`，保证切换 `?tab=` 查询参数不再销毁重建 `Settings.vue` 或 `ProfileCreate.vue`，并完整保留 `<KeepAlive include="DashboardView">`。<br>3. 移除 `AuthLayout.vue` 整屏重放入场动画，改为表单/步骤体局部 `110ms` 微淡入。 | `App.vue`<br>`layouts/mainapp/index.vue`<br>`views/Auth/components/AuthLayout.vue`<br>`views/Auth/{Login,Register,ForgotPassword}.vue` | `AppTitleBar` 与 `Sidebar` 全程常驻零位移；切换 `/profile/settings?tab=*` 时顶部身份卡片与左侧导航保持挂载；`DashboardView` 会话缓存与未保存离开拦截完整保留。 |
| **P2 局部面板切换微淡入（零空白帧）** | 在设置右侧面板内容（`.settings-panel-body`）、角色配置标签正文（`.config-tab-body`）、调试工作台（`DebugWorkspace`）与桌宠检查器正文（`.inspector-body`）采用仅入场透明度过渡 `@keyframes em-panel-enter`（`0.4 -> 1`，`0.11s`）。 | `styles/surfaces.css`<br>`views/Profile/Settings.vue`<br>`views/Contacts/ProfileCreate.vue`<br>`views/Contacts/components/DebugWorkspace.vue`<br>`views/Live2DPreview/index.vue` | 不使用 `mode="out-in"`，避免产生任何白屏空档帧；设置页顶部卡片、标签栏、桌宠画布与底部操作栏完全静止。 |
| **P3 统一表面 Token 与深浅色一致性** | 1. 在 `styles/tokens.css` 补充标准间距、圆角、字号、控件高度、动效与浅/深色 `--em-shadow-card`。<br>2. 新建 `styles/surfaces.css` 提供统一卡片/按钮/表单/标题规范并在 `main.ts` 主窗口中按需加载（排除辅助窗口）。<br>3. 统一 `.main-wrapper` 滚动与响应式外边距，消除子页面双重滚动条。<br>4. 清理 `DetailedConfigCard`、`MemoryReviewCard`、`ProactiveTaskList`、`ProactiveTaskDetail` 的硬编码 `#fff`/浅色值，修复深色模式对比度。 | `styles/tokens.css`<br>`styles/surfaces.css`<br>`main.ts`<br>`layouts/mainapp/index.vue`<br>`views/Profile/{index,Settings}.vue`<br>`views/Contacts/components/*.vue` | **严格遵守 R4**：<br>- 保留设置页顶部 `.profile-header` 身份卡片；<br>- 保留 `.profile-shell` 居中非贴边浮动双卡片布局（`SettingsSidebar` + `.settings-panel`），绝不改为贴边分栏；<br>- 保留左侧 72px 图标导航栏基础视觉风格、蓝底激活方块、隐私指示点与弹出菜单。 |
| **P4 一致控件与命令体验 + P5 排版与表单对齐** | 1. `CommandPalette.vue` 增加搜索图标、`ArrowUp`/`ArrowDown` 列表自动滚动跟随及微淡入；`StateBlock.vue` 完善 `prefers-reduced-motion`；`Sidebar` 完善 `:focus-visible` 与弹出菜单阴影圆角。<br>2. 对齐设置页各面板表单列宽（`min(560px, 100%)`）、补充 `.form-actions` 顶部分割线、统一 `AiConfigSettingsPanel` 下拉箭头与按钮高度。<br>3. 在 `Profile/Settings.vue`、`Contacts/index.vue`、`MemoryReviewCard.vue`、`LorebookCard.vue` 统一采用 `StateBlock` 与一致搜索框清除交互。 | `layouts/sidebar/index.vue`<br>`components/CommandPalette.vue`<br>`components/StateBlock.vue`<br>`views/Profile/components/*.vue`<br>`views/Dashboard/**`<br>`views/Contacts/index.vue` | 保留全部既有路由、快捷键（`Ctrl/Cmd+K`）、桌面端 IPC 调用、表单校验、同意弹窗与所有业务入口。 |

---

## 5. 账号与设置用户旅程收口（方案 A：Claude / ChatGPT / Cursor 范式）

在后续交互复审中，为消除「齿轮二次弹窗 + 独立只读主页 ↔ 返回主页 ↔ 编辑资料」的循环折返，进一步对齐主流桌面端 AI 客户端的账号与设置信息架构：

1. **左侧 72px 导航栏底部职责分离（`layouts/sidebar/index.vue`）**：
   - 保留屏幕观察隐私开关及状态指示点；
   - **齿轮图标（设置）**：一键直达 `/profile/settings?tab=desktop`，取消多余二级菜单；
   - **左下角用户头像按钮**：点击展开紧凑账号弹卡（显示头像、昵称、`@账号` 与星座徽章，提供「个人资料」「用量统计」快捷直达与「退出登录」），并接入响应式 `cachedCurrentUser` 实时同步资料更新。
2. **移除冗余独立只读主页，保留路由兼容**：
   - `/profile`（`profile-home`）路由平滑重定向至 `/profile/settings?tab=profile`，删除独立 `Profile/index.vue` 与 `ProfileIdentityCard.vue`；
   - 登录账号、注册时间、最近登录与星座信息收口至「设置 → 个人信息」面板内，做到编辑与查看零割裂。
3. **设置页与命令面板命名统一**：
   - 设置页标题统一为「设置」，移除顶部「返回主页」折返按钮；
   - 命令面板（`Ctrl/Cmd+K`）修正「打开桌面与应用设置」直达 `?tab=desktop`，并将个人入口统一为「编辑个人资料」（`?tab=profile`）。
