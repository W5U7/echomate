# backend_cloud 社区 Character 架构设计文档

## 1. 文档目标

这份文档用于规划 `backend_cloud` 后续的社区 Character 能力。

这里的“社区 Character”指的是：

- 用户创建自己的 `Character`
- 用户将自己的 Character 发布到社区
- 其他用户浏览、安装、使用这个 Character

这份文档当前不是最终定稿，而是一份适合持续迭代的架构蓝图，目标是：

- 提前把社区功能的领域边界划清楚
- 避免后续把“创作态 Character”和“发布态 Character”混成一个对象
- 让社区能力和消息处理架构自然衔接
- 为后续审核、版本、安装、统计、推荐预留扩展空间

---

## 2. 当前前提

本设计基于你当前项目阶段的几个明确前提：

- `backend_cloud` 是当前唯一后端主线
- 当前不考虑历史数据迁移
- 当前普通消息采用 PostgreSQL 持久化、Redis 合并窗口、独立 Worker 生成，以及 Redis Stream / SSE 分片投递
- 角色社区功能现阶段先做架构规划，不追求一次性全部实现

这意味着我们现在关注的重点不是页面表现，而是后端领域模型是否稳定：

- 社区角色如何建模
- 发布流程如何定义
- 安装流程如何定义
- 运行时聊天如何读取社区角色
- 后续审核和版本机制如何接入

---

## 3. 核心结论

社区 Character 这块最关键的结论只有一句：

**不要把“用户正在编辑的 Character”直接当成“社区里被别人使用的 Character”。**

推荐把它拆成三层：

1. `Character`
   用户自己的可编辑工作副本
2. `CharacterRelease`
   发布到社区的不可变快照版本
3. `CharacterInstallation`
   某个用户安装某个社区版本后的关联记录

如果从使用链路来讲，当前阶段最推荐的运行方式是：

**安装社区 Character 时，复制出一份用户自己的运行时 Character，而不是运行时直接引用社区快照。**

这条路线和你现在的消息处理架构更兼容，也更容易维护。

---

## 4. 为什么现在就值得规划

### 4.1 社区功能会反向影响 Character 模型

一旦有社区能力，`Character` 就不再只是“我自己创建的聊天角色”，它还会涉及：

- 作者归属
- 是否允许发布
- 发布版本
- 社区可见性
- 安装来源
- 审核状态

如果这些语义不提前拆清楚，后面 `Character` 会越来越重，越来越难维护。

### 4.2 社区功能会反向影响权限模型

后面你一定会遇到这些问题：

- 谁能编辑这个 Character
- 谁能发布这个 Character
- 谁能下架一个社区版本
- 用户聊天时使用的是原作者角色，还是自己安装后的副本

这些都不是前端页面问题，而是后端领域建模问题。

### 4.3 社区功能会反向影响消息处理层

消息处理层最终需要拿到的是“当前会话绑定的可运行角色配置”。

这个角色可能来自：

- 用户自己创建的 Character
- 用户从社区安装后生成的本地副本 Character

也就是说，消息处理层最好只依赖“运行时 Character”，而不直接感知复杂的社区发布逻辑。这样分层会更稳。

---

## 5. 推荐的领域拆分

建议先明确下面四类对象。

### 5.1 Character

这是“用户自己的角色工作副本”。

特点：

- 属于某个用户
- 可持续编辑
- 是创作态对象
- 是后续发布的来源
- 是消息处理层真正消费的运行时角色

它不应该直接承担社区发布版本的职责。

### 5.2 CharacterProfile

这是 Character 的详细配置。

特点：

- 和 `Character` 一对一
- 承载 prompt、背景、说话风格、规则、系统配置等
- 属于创作态内容的一部分

发布时，应当和 `Character` 一起被快照化。

### 5.3 CharacterRelease

这是“发布到社区的角色版本快照”。

特点：

- 面向社区展示
- 表示一次发布行为的结果
- 尽量不可变
- 如果角色更新，推荐创建新 release，而不是覆盖旧 release

这层是社区架构里最关键的一层。

### 5.4 CharacterInstallation

这是“某个用户安装了某个社区版本”的记录。

特点：

- 记录谁安装了哪个 release
- 可用于追踪来源
- 可用于升级、卸载、统计
- 可用于判断用户本地副本和社区版本的关系

---

## 6. 总体架构图

```mermaid
flowchart TD
    A[User Editable Character] --> B[Character Profile]
    A --> C[Publish Action]
    B --> C
    C --> D[Character Release Snapshot]
    D --> E[Community Listing]
    E --> F[Install Action]
    F --> G[Character Installation Record]
    F --> H[Cloned Runtime Character]
    H --> I[Cloned Runtime Profile]
    H --> J[Conversation / Message Processor]
    I --> J
```

这张图对应的核心思路是：

- 发布时，不直接暴露原始 Character
- 安装时，不直接让聊天运行时依赖社区发布对象
- 运行时尽量只依赖用户自己的 Character 副本

---

## 7. 为什么不推荐 `character.is_public = true`

最简单的做法看起来像是这样：

- 在 `Character` 上加一个 `is_public`
- 公开后，别人直接使用这个 Character

这种方案实现快，但长期问题会很多：

- 作者继续编辑时，社区内容会实时漂移
- 别人正在使用的角色可能突然变化
- 很难做版本管理
- 很难做审核和回滚
- 很难记录“某个用户安装的是哪个版本”
- 很难支持后续升级提醒和差异比较

所以更推荐：

- `Character` 继续作为作者工作副本
- 发布时生成 `CharacterRelease`
- 社区展示与安装优先围绕 `CharacterRelease`

---

## 8. 发布模型的最佳实践

### 8.1 发布不是“公开”，而是“生成快照版本”

发布动作建议被定义为：

- 校验 `Character` 与 `CharacterProfile`
- 生成一份发布快照
- 创建一个新的 `CharacterRelease`

而不是：

- 直接把原始 `Character` 改成公开状态

### 8.2 Release 应该尽量不可变

推荐规则：

- 已发布版本尽量不直接修改内容
- 角色更新时发布新版本
- 社区页面默认展示“当前最新已发布版本”

这样可以获得：

- 稳定的引用语义
- 可追踪的版本历史
- 更容易做审核、回滚、统计

### 8.3 Release 中应保存快照

`CharacterRelease` 不应该只存一个 `character_id`。

它更应该保存：

- 发布时的角色元信息快照
- 发布时的 profile 配置快照

这样即使作者后面继续修改自己的工作副本，社区里的已发布版本仍然稳定。

---

## 9. 安装模型的最佳实践

社区角色安装通常有两种路线。

### 9.1 路线 A：安装后直接引用 Release

也就是：

- 用户安装某个 `CharacterRelease`
- 运行时聊天时直接读取这个 release

优点：

- 数据更集中
- 版本语义更纯粹

缺点：

- 消息处理层要理解社区 release
- 用户想做个性化修改会变复杂
- 社区模型会深度侵入聊天运行时
- 后续权限和隔离成本更高

### 9.2 路线 B：安装后复制为用户自己的 Character

也就是安装时：

- 从 `CharacterRelease` 复制出新的 `Character`
- 复制对应 `CharacterProfile`
- 记录 `CharacterInstallation`

优点：

- 消息处理层最简单
- 安装后的角色天然是“本地可运行对象”
- 用户后续可以基于安装副本继续自定义
- 不受作者后续修改影响
- 社区逻辑和运行时逻辑解耦更好

缺点：

- 数据会有复制
- 后续如果要做“升级到新版本”需要额外机制

### 9.3 当前阶段推荐结论

**优先采用路线 B：安装即复制。**

原因很直接：

- `backend_cloud` 的模块化主线已经完成，但社区发布与安装能力尚未实施
- 普通消息处理链路已经建立 Worker、重试和契约护栏，后续仍需继续提升跨存储可靠性
- 你明确希望按 Character 配置驱动消息处理

在这个前提下，让消息处理层只面对“本地运行时 Character”会明显更干净。

---

## 10. 推荐的数据模型

下面不是最终数据库定稿，而是推荐的领域结构方向。

### 10.1 现有模型继续保留

当前已经有的基础对象可以继续作为运行时主模型：

- `users`
- `characters`
- `character_profiles`
- `conversations`
- `messages`

### 10.2 建议新增 `character_releases`

建议职责：

- 表示某次社区发布的角色快照版本

推荐字段方向：

- `id`
- `character_id`
- `author_user_id`
- `version`
- `title`
- `summary`
- `cover_image_url`
- `status`
- `visibility`
- `snapshot_character_meta`
- `snapshot_profile`
- `published_at`
- `created_at`
- `updated_at`

字段说明：

- `character_id`
  指向来源工作副本
- `author_user_id`
  冗余作者信息，便于查询和权限判断
- `version`
  用于版本管理，建议业务可读，例如 `1.0.0`
- `status`
  建议用 Enum，例如 `draft_review`, `published`, `rejected`, `archived`
- `visibility`
  建议用 Enum，例如 `public`, `unlisted`
- `snapshot_character_meta`
  发布时冻结的角色元信息
- `snapshot_profile`
  发布时冻结的配置快照

### 10.3 建议新增 `character_installations`

建议职责：

- 记录用户安装社区角色的关系

推荐字段方向：

- `id`
- `release_id`
- `user_id`
- `installed_character_id`
- `installed_at`
- `last_synced_release_id`
- `install_source`

字段说明：

- `installed_character_id`
  指向复制出的本地运行时 Character
- `last_synced_release_id`
  后续如果支持升级，可以记录当前同步到哪个 release
- `install_source`
  可选，记录安装来源场景，例如首页推荐、搜索结果、作者主页

### 10.4 可选的扩展表

这些不是第一阶段必须做，但建议提前在架构上留意识：

- `character_release_stats`
  用于浏览量、安装量、收藏量等统计
- `character_release_reviews`
  用于评分和评论
- `character_release_tags`
  用于标签与分类
- `character_release_favorites`
  用于收藏
- `character_release_reports`
  用于举报与审核

---

## 11. 推荐的发布流程

```mermaid
flowchart TD
    A[User edits Character] --> B[Submit Publish Request]
    B --> C[Validate Character + Profile]
    C --> D[Build Snapshot]
    D --> E[Create CharacterRelease]
    E --> F{Need Moderation?}
    F -- Yes --> G[Pending Review]
    F -- No --> H[Published]
    G --> I[Approved]
    I --> H
```

推荐流程说明：

1. 用户编辑自己的 `Character`
2. 用户提交发布请求
3. 后端校验角色与 profile 是否完整
4. 生成快照数据
5. 创建 `CharacterRelease`
6. 根据你的平台策略决定是否进入审核

如果你现阶段不做人工审核，也建议在模型层保留 `status`，不要把流程写死。

---

## 12. 推荐的安装流程

```mermaid
flowchart TD
    A[User selects CharacterRelease] --> B[Install]
    B --> C[Load Release Snapshot]
    C --> D[Clone Character]
    D --> E[Clone CharacterProfile]
    E --> F[Create CharacterInstallation]
    F --> G[Return Installed Character]
```

推荐流程说明：

1. 用户选择某个社区 `CharacterRelease`
2. 后端读取该 release 的快照
3. 复制出新的本地 `Character`
4. 复制对应 `CharacterProfile`
5. 创建 `CharacterInstallation`
6. 返回这个用户自己的可运行 Character

这样后续聊天、配置修改、会话绑定都继续走现有运行时主链路，不需要特殊分叉。

---

## 13. 与消息架构的衔接方式

这部分非常关键。

你前面已经规划了消息架构主线：

1. `message_factory`
2. `message_window_cache`
3. `message_processor`
4. `response_builder`

社区功能接入时，推荐遵循一个原则：

**消息处理层只关心“当前会话绑定的运行时 Character”，不关心它最初是否来自社区。**

理想状态下：

- 会话只绑定 `character_id`
- `message_processor` 只读取这个 `character_id` 对应的 `Character` 与 `CharacterProfile`
- 如果这个 Character 最初来自社区安装，也只是通过 `CharacterInstallation` 去追踪来源

这样可以保证：

- 聊天链路稳定
- 社区逻辑不会污染核心处理流程
- 后续无论是本地创建角色还是社区安装角色，消息处理层都用同一套逻辑

---

## 14. API 设计建议

第一阶段建议只做最必要的一组社区接口。

### 14.1 作者侧

- `POST /api/community/characters/{character_id}/publish`
  发布一个 Character，生成新的 release
- `GET /api/community/my-releases`
  查看我发布过的角色版本
- `GET /api/community/my-releases/{release_id}`
  查看单个 release 详情

### 14.2 社区浏览侧

- `GET /api/community/releases`
  社区列表
- `GET /api/community/releases/{release_id}`
  社区详情

### 14.3 安装侧

- `POST /api/community/releases/{release_id}/install`
  安装一个社区角色
- `GET /api/community/installations`
  查看我安装过的角色

现阶段不建议一开始就把点赞、评论、举报、收藏全部做进去。先把“发布 -> 浏览 -> 安装 -> 使用”主链打通更稳。

---

## 15. 权限与审核建议

### 15.1 权限边界

建议一开始就明确：

- `Character` 只有所有者能编辑
- `CharacterRelease` 只有作者和管理员能管理
- 社区公开列表只返回 `published` 且可见的 release

### 15.2 审核边界

即使第一阶段你不做复杂审核，也建议保留这些状态语义：

- `draft`
- `pending_review`
- `published`
- `rejected`
- `archived`

这样后续不会因为字段语义太弱而被迫重构。

---

## 16. 第一阶段实施建议

如果按“先把核心链路做稳”的思路推进，我建议第一阶段只做下面这些：

1. 新增 `character_releases` 模型
2. 新增 `character_installations` 模型
3. 实现发布接口
4. 实现社区列表与详情接口
5. 实现安装接口
6. 安装时复制出本地 `Character` 与 `CharacterProfile`
7. 会话和消息处理继续只读取本地运行时 Character

第一阶段先不要急着做：

- 评论
- 点赞
- 收藏
- 推荐排序
- 审核工作台
- 角色在线热更新

这些都适合放到第二阶段。

---

## 17. 当前最推荐的落地原则

最后把最重要的原则收束成几条：

- 社区发布对象和运行时聊天对象要分离
- 发布动作本质上是生成快照版本，不是直接公开工作副本
- 安装动作现阶段优先采用“安装即复制”
- 消息处理层只消费运行时 Character，不直接感知社区复杂性
- 先打通主链路，再做互动型社区功能

---

## 18. 结论

在当前聊天主链路已经建立、社区能力尚未实施的阶段，继续保留独立的社区 Character 领域规划是合适的。

最推荐的路线不是把社区能力硬塞进现有 `Character`，而是把它拆成：

- 创作态 `Character`
- 发布态 `CharacterRelease`
- 安装关系 `CharacterInstallation`

同时在运行时坚持一条简单原则：

**聊天系统只处理本地运行时 Character，社区只负责“发布、分发、安装、追踪来源”。**

这会让你的消息系统、角色系统、社区系统三者之间的边界非常清晰，后续继续扩展也会轻松很多。
