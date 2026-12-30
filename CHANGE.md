# 变更日志（CHANGE.md）

本文件记录 `agy-aether` 项目的全部重要变更，遵循 Keep a Changelog 风格。

> **版本发布约定**：每次对仓库进行更改时，均须将改动追加记录到下方 `## [Unreleased]` 分区；**当且仅当用户明确宣布发布新版本时**，才按 [docs/versioning.md](docs/versioning.md) 从提交历史自动推导唯一版本号，同步更新版本真源并归档至正式版本号下。

---

## [Unreleased]

### 修复

- **M8.1 界面与布局精修**：
  - **分组卡片防粘连、底部留白与连续引导线**：`partitions-ui.ts` 过滤不可见节点（`[data-aether-limit-hidden]` / `[hidden]` / `[aria-hidden="true"]`）并将分组项目末尾的 `[data-aether-ui="project-limit-toggle"]` 纳入卡片成员序列，保证最后实际可见节点稳定持有 `data-aether-partition-pos="last"`（含底部圆角、底边框与卡片间距），并监听 `aether:sidebar-limit-change` 随展开/收起实时迁移尾标；为分组内展开按钮补充底部留白，并将分组会话左侧竖向引导线重构为连续无断口竖线，平滑收口于最后一条可见会话行。
  - **Git 状态栏与浮窗精修**：`git-branch-bar.ts` 在面板打开瞬间锁定锚点坐标与展开方向并缓存分支列表，消除异步回包偏移；收起态仅在悬停右侧条形状态栏时展示 `新增 x · 更改 y · 删除 z` 提示（分支名上方不弹提示）；浮窗移除仓库名与状态文字行，顶部改为紧凑搜索框（26px 高、聚焦去外框并将内边框高亮为主题色）加右侧等高刷新按钮；列表移除左侧对勾仅用底色标示当前分支，所有选中及未选中分支右侧均展示同款变更窄条（`git-service.ts` 为当前及占用 worktree 分支读取真实变更数），`Worktree 占用` 紧随分支名右侧居左并保持底部基线对齐（间隙支持 `--aether-git-occupied-gap`，默认 `12px`）。
  - **子智能体胶囊文案精简**：`worker-progress-ui.ts` 将单任务运行中聊天栏胶囊精简为 `${backend} · 运行中 ${elapsed}`（移除末尾拼接阶段词），具体阶段词与结构化时间线保留在点击展开的执行进度浮窗中。
  - **轮次目录垂直居中与搜索体验精修**：`turn-outline.ts` 将 Shadow DOM 提示层脱离 Grid 文档流并扣除输入框高度（过滤异常包裹层），使左侧圆点轨在对话阅读区严格垂直居中；将对话搜索按钮按 `Math.floor(N / 2)` 嵌入圆点序列中央（1 轮位于圆点上方，2 轮位于两圆点正中，多轮动态居中重排）；圆点悬停 Tooltip 按正文列左缘动态限制最大宽度（不侵入聊天正文）且最多展示 3 行；`turn-outline-search.ts` 移除「全部 / 用户 / AI」筛选条底色与外框并改用轻量灰标明选中项，搜索框去聚焦外框仅保留单边框并在聚焦时变为主强调色。

### 文档

- 新增 [docs/plan/m8-plan.md](docs/plan/m8-plan.md)（M8 详细执行计划），拆解 M8.1–M8.4 四个独立切片（分组粘连/Git 浮窗偏移/子智能体胶囊/轮次目录居中与搜索重排精修、桌宠 2.5 动态子宠与附件跃落陪伴、设置跨组搜索与流式静默轻提醒、拖放文件夹建项目与代码/大文件粘贴转引用），并同步更新 [docs/roadmap.md](docs/roadmap.md) 与 [AGENTS.md](AGENTS.md) 索引。

---

## [v0.5.0] - 2026-12-29

### 新增

- **对话内容搜索**：左侧轮次目录从首条用户消息起提供搜索入口，可按角色检索本地会话历史和已渲染的新消息。支持键盘选择和居中定位，切换会话时自动清空。

- **应用内分发与更新（M7.5）**：设置弹窗「系统与启动」新增「版本与更新」卡片，展示当前版本和可用更新的发行说明。启动后默认检查 GitHub Stable 发行，复用 12 小时缓存，手动检查可强制刷新。正式安装支持流式下载、强制 SHA-256 校验、同卷目录替换和 Sidecar 优雅重启，新版启动失败时自动恢复上一版本。开发软链仅提示可用版本与发行链接。发现新版本时，标题栏设置图标显示静态红点。

- **单请求掉缓存 / 压缩标记与输入框 Git 分支栏（M7.4）**：
  - **单请求掉缓存 / 压缩标记**：扩展 `TurnMetrics` 与 `src/core/transcript-parser.ts`，新增纯函数 `annotateTurnAnomalies()` 精确识别短间隔（`< 5 分钟`）同模型高基线（上轮命中率 `≥ 50%` 且输入 `≥ 2000 Token`、未压缩）骤降（降幅 `≥ 30` 个百分点且低于 `35%`）的掉缓存轮次，以及自动 `CHECKPOINT` 与用户显式 `/compact` 触发的上下文压缩轮次（显式 `/compact` 归入紧随其后的首轮 AI 回复并标记 `manualCompaction`）；在 `src/injected/telemetry-ui.ts` 每轮回复底栏末尾按需追加 `掉缓存`（柔琥珀）与 `已压缩`（柔紫）低饱和微徽标及精确对比 Tooltip（区分自动/手动压缩），并在设置弹窗「遥测与指标」提供「掉缓存与压缩标记」（`telemetry.showTurnAnomalyBadges`）开关；
  - **单层输入卡片**：插件启用时清除双层输入框外槽的背景、边框、阴影、内边距和 Tailwind 聚焦环，保留原生内卡及桌宠、Git 胶囊与流光的定位。样式随插件关闭或卸载移除，用户 `custom.css` 保持在最后加载。
  - **输入框 Git 分支栏**：新增 Sidecar `src/core/git-service.ts` 与 `git:status` / `git:listBranches` / `git:checkout` RPC（使用 `execFile` 参数数组、剥离继承的 `GIT_*` 环境、并发去重与 2s 短缓存、安全拒绝切换到其他 Worktree 占用的分支）。同一次 Git 状态读取统计新增、更改、删除文件数。输入框左上方的悬浮磨砂胶囊依次展示分支图标、分支名、下拉箭头和变更指示，每类每 10 个文件显示一格，最多五格且每个非零类别至少显示一格，干净时显示三个灰色窄方格。悬停提示与无障碍标签依次显示项目名、分支名和工作区状态。有改动时提示与切换面板展示精确分类计数，桌宠和抛球按胶囊宽度向右避让。面板保留领先/落后、分支搜索、Worktree 占用路径提示和切换错误。分支栏按会话或工作区变更、打开面板、窗口聚焦（5s 冷却）或流式结束刷新，并可在「工作流与分组」设置（`workflow.composerGitBar`）中控制。
- **对话阅读体验升级（M7.3）**：
  - 新增 `reading` 配置分组（`codeBlockCollapse`、`codeBlockCollapseLines` 默认 25、`inlineDiffDenoise`、`userMessageExpand`、`userMessagePreviewLines` 默认 12）与受单模块沙箱监管的渲染模块 `chat-reading-ux`（`src/injected/chat-reading-ux.ts`），并在设置弹窗「字体与排版」新增独立「对话阅读体验」卡片分组；
  - **长代码块吸顶折叠**：覆盖独立 Markdown 与规划回复容器内的代码块（四重行数统计兼容逐行高亮 DOM，复制保留换行，严格排除 `.xterm`、`.monaco-editor` 与行内 Diff），超阈值默认收敛至约 12 行并附 11.5px 柔和灰「展开全部（共 N 行）」幽灵按钮；展开后顶部挂载磨砂操作栏（语言标签、行数、`收起`、`复制`），滚动进入代码块中段时自动切为 `fixed` 吸顶并原位占位突破宿主 `overflow: hidden` 裁切，收起时仅当第一行已离开可视区才平滑滚回画面顶部；
  - **行内 Diff 视觉降噪与长未改上下文折叠**：明暗自适应低饱和淡绿/淡红增删行底色 + 左侧 `2px` 语义色条 + 行号与未改行弱化，自动折叠连续超过 8 行的未改动上下文（首尾各留 2 行，中间单行按钮原地展开），支持流式与表格布局；
  - **多行用户消息展开**：解除宿主生硬 ~5 行截断，放宽默认预览至 12 行（可调 6–24 行），超出时提供 11.5px 柔和灰「展开全部（共 N 行） / 收起」幽灵按钮；展开超长消息且底部原位「收起」滚出画面时按需显示磨砂悬浮「收起」按钮（无展开项 0 监听 0 功耗）；收起后仅当第一行已离开可视区才平滑将第一行置于画面顶部；进入 `[data-aether-editing-bubble]` 原位编辑态时自动隐藏并解除高度限制、退出后恢复，卸载与关闭零残留。
- **草稿跨刷新 / 重启防丢（M7.2）**：
  - 新增 Sidecar 原子草稿存储 `src/core/drafts-store.ts`（持久化至 `drafts.json`，严格 `0600` 权限 + `O_NOFOLLOW`，自动执行 50 条 LRU 容量上限、7 天过期清理与单条 256 KiB 上限保护，损坏文件自动隔离重建且草稿原文绝不进日志）与 `drafts:get` / `drafts:list` / `drafts:save` / `drafts:delete` / `drafts:clear` RPC；
  - 新增渲染端 `draft-guard` 模块（`src/injected/draft-guard.ts`）与语义化输入框读写工具 `src/injected/composer.ts`（支持 Lexical 有序列表 `1. `、无序/任务列表与引用块语义保真序列化；空输入框跳过清空、非空清空优先 `selectAll` + `delete`，多行回填直接优先单次 `ClipboardEvent('paste')` 避免重复拼接与样式失常，不支持时回退逐行 `insertText` + `insertLineBreak`）：自动采集主输入框内容（400ms 节流、IME 组合态暂缓、`beforeunload`/`pagehide` 立即 flush、发送/清空即时删盘），刷新或重启回到会话且目标输入框为空时静默回填（非空绝不覆写，屏蔽 Lexical 异步回声防误清提示），并弹出带一键「清空」动作按钮的轻量 `Toast`（同步为 `ui-kit.ts` `ToastOptions` 增加可选 `action` 幽灵按钮）；
  - 打通 `session-actions.ts` 原位编辑草稿跨刷新/重启持久化（`edit:<conversationId>:<stepIndex>`，区分未撤回与已撤回状态）：刷新回到会话时若原消息尚未挂载于视口内，自动定位对话滚动容器（含 React Fiber 虚拟器探测）分步滚动寻址原消息（支持滚轮/触摸立即打断），命中后直接在其气泡内原位恢复编辑并做防回拉居中校正，同时新编辑自动清理同会话旧残留草稿，仅原消息已撤回或无法定位时才降级为输入框上方恢复横幅；
  - 设置弹窗「工作流与分组」新增「草稿跨刷新 / 重启防丢」（`workflow.draftPersistence`）开关与带 `PopConfirm` 二次确认的「清空已保存草稿」按钮。
- **宿主升级容错与兼容矩阵（M7.1）**：
  - 新增 `src/shared/compat.ts` 与 `src/injected/renderer-supervisor.ts`，为渲染端全部 16 个模块分配稳定 ID 并纳入统一沙箱监管：单次异常隔离捕获且不牵连兄弟模块，10 秒滑动窗口内异常达到 3 次自动熔断并安全 `unmount()` 清理残余 DOM，首次降级发出一次性 warning `Toast` 提示；
  - 新增 `src/core/host-version.ts`（macOS 优先读取运行中或默认 `Antigravity.app/Contents/Info.plist` 的 `CFBundleShortVersionString`，降级探测本地 CDP `/json/version`），在 `runtime:status` 中返回宿主版本与兼容状态（`verified` / `unverified-newer` / `unsupported-older` / `unknown`，未验证新版不阻断加载）；
  - 设置弹窗「系统与启动」新增「兼容性与模块健康」状态区块，并同步将 `hostVersion` 与 `moduleHealth` 纳入「复制诊断摘要」（脱敏且不含聊天内容与私有路径）；新增 [docs/compatibility.md](docs/compatibility.md) 兼容矩阵。

### 变更

- **子智能体执行详情**：聊天栏按会话展示运行中的任务，任务结束后保留最近一轮的空闲入口。浮窗展示模型与思考强度、Token 用量及终态耗时。空闲时停止刷新计时器，隐藏中止按钮。
- 子智能体空闲与运行胶囊统一使用 12px 字号。执行详情标题同行显示后端、模型和思考强度，任务角色独立一行，用量显示输入、输出和缓存命中率。浮窗固定宽度并缩小底部留白，时间线预留滚动条宽度，新旧长进展均在分隔符处截断并补省略号。
- 「系统与启动」在当前版本旁用同一个按钮检查或安装更新。正式安装和开发软链模式查无更新时，按钮均显示「暂无更新」15 秒，期间可再次检查。「运行状态」同行展示 CDP 和自动重启状态。兼容性区块仅在宿主版本异常或模块降级时出现。
- 遥测仪表盘按钮恢复到指标最左侧，浮窗优先与按钮左边缘对齐并在视口内避边。

### 修复

- 子智能体胶囊移至聊天栏右侧，紧邻「本地权限」或执行模式按钮左侧。浮窗优先在胶囊上方右对齐，每次打开、切换任务或收到新事件时滚到时间线末尾。耗时按最早任务的开始时间对齐整秒，窗口失焦、隐藏或开启减少动态效果时暂停刷新。
- 轮次圆点悬停只显示用户输入正文，去除日志与宿主文案中的请求标签、上下文和系统元数据。虚拟化历史可从本地会话日志补齐。对话搜索将命中行滚至可视区中央，短暂高亮命中词并提示所在段落。
- 开启轮次目录时隐藏宿主导轨，关闭或卸载时恢复。虚拟化对话展示完整轮次，圆点和历史搜索优先复用宿主跳转。搜索定位兼容 Markdown 链接与折叠预览，并将命中的消息居中高亮。
- 对话搜索摘要随文字自然换行，避免结果重叠，并去除助手回复开头的无障碍提示。
- 侧栏设置「项目默认展示会话数」后，使用单一按钮展开宿主尚未显示的会话，收起时恢复设定条数。设定高于宿主默认条数时自动补展。
- 桌宠在子智能体、Git 和遥测浮窗打开时保留原图层，打开设置时也继续显示。草稿清理按钮移至防丢开关左侧，恢复与下方设置的分隔线。侧栏原生和分组内的展开与收起按钮统一为紧凑的次要样式。
- 应用内更新优先查询最新正式版，必要时只查询发行列表首页。GitHub API 限流时改用发行页检查，两条路径均失败时在手动检查中提示稍后重试。网络检查超时放宽至 15 秒。
- 输入框上方出现待处理的提问或审批浮窗时，Git 分支胶囊临时让位并释放桌宠轨道。浮窗关闭后从已有 Git 状态恢复显示。
- 上滑加载历史消息时优先读取浅层会话 Fiber。同会话的工作区暂时无法解析时，Git 分支胶囊沿用已确认的工作区。
- 显式 `/compact` 后的首轮助手回复显示「已压缩」徽标，悬停提示区分手动与自动压缩，并在有数据时显示压缩前后的 Token。
- 回复指标文案与「掉缓存」「已压缩」徽标使用独立的悬停提示触发点，鼠标在文案和徽标之间移动时只显示当前提示。

- **原位编辑重发消息无法触发 Skill 与 `@file` 引用（M7.1 / M7.2 补强）**：
  - 增强 `readUserMessagePayload()` 与 `replaceUserMessageText()`，识别原消息中的 Skill / Workflow / SlashCommand / Mention 及 `chunk.case === 'item'` 文件/上下文结构化条目并在编辑态展示可读占位，保留占位则原样保留结构化条目、删除占位则同步移除；
  - 新增 Sidecar 只读 `mentions:suggest` 接口（`src/core/edit-mentions.ts`）与原位编辑补全浮层（`src/injected/edit-mention-menu.ts`）：在原位编辑 `<textarea>` 内输入行首或空白（含空格加 `/` 或 `@`）即刻弹出轻量补全菜单，支持浏览并过滤工作区/全局/插件/内置 Skills & Workflows 与当前工作区文件，支持方向键、`Enter`/`Tab`/点击选中插入，`Esc` 仅关闭菜单不退出编辑框；
  - 编辑时新增 `/<command>` 或 `@<file>`（支持中英文标点及中文紧贴，严格排除路径 `/Users/...`、URL 与邮箱；原消息仅含可文本还原的旧 mentions 时允许与新增 mentions 一并经宿主输入框重建）优先探测并调用宿主解析器/注册表构造结构化条目；若宿主未暴露解析器，则在 `revertToIndex` 撤回完成后通过宿主 Lexical 输入框**分段顺序追加**（将前置空格与触发符 `/` / `@` 分步输入并派发 `keydown`+`insertText`+`keyup`），宽泛探测语义菜单及 Floating/Radix Portal 悬浮层中的候选项（兼容纯 `div` 菜单项、并排子元素叶子文本与两行「文件名 + 目录」复合路径评分、支持深层 `@dir/file` 路径回退 basename 精确匹配），通过 `pointerdown`/`mousedown`/`click` + 菜单激活态 `Enter`/`Tab` 双重确认转为原生 Pill 节点后发送，已显式选中的技能/文件若未能生成 Pill 则拦截报错并保留恢复草稿横幅。
- **启用 Aether 后左侧虚拟滚动侧栏滑到底部瞬移回顶（无限滚动）（M7.1）**：
  - 在 `src/injected/selectors.ts` 新增 `findSidebarVirtualizer()` 经 React Fiber 精准识别侧栏 `@tanstack/react-virtual` 实例（严格校验 `scrollElement` 归属防误匹配）；
  - 在 `src/injected/partitions-ui.ts` 中于安全行数上限（600 行）内拦截 `virtualizer.setOptions` 展开全量原生渲染范围并待全部行挂载后再启用 `renderFlow`，完整保留单一原生滚动条、原生项目/会话节点样式与无重复归组，彻底消除滚到底部卸载顶部行导致的高度坍塌、回顶循环与滚动空白；关闭/卸载或超限时 100% 还原原生 `setOptions`；
  - 同步对齐 `sidebar-enhancements.ts`，仅对已进入文档流的虚拟行应用条数折叠，原生窗口化虚拟滚动模式下零侵入。

### 文档

- 新增 [docs/plan/m7-plan.md](docs/plan/m7-plan.md)（M7 详细执行计划），拆解 M7.1–M7.5 五个独立切片（重发消息触发 Skill 与侧栏无限滚动修复/宿主容错兼容矩阵、草稿跨刷新/重启防丢、长代码块吸顶折叠/行内 Diff 降噪/多行用户消息展开、单请求掉缓存与压缩标记/输入框 Git 分支栏、GitHub Releases 应用内分发与更新），并同步更新 [docs/roadmap.md](docs/roadmap.md) 与 [AGENTS.md](AGENTS.md) 索引。

---

## [v0.4.0] - 2026-12-25

### 新增

- **侧栏会话状态图标美化**：新增默认开启的「美化侧栏状态图标」设置开关，为五种非空闲会话提供 16×16 主题自适应 SVG 状态图标（主对话示波电子脉冲、等待审批/提问轻量暖琥珀双层信标、子智能体青色双星轨道、已完成未读柔光微晕点、出错/终止珊瑚红静态双环），空闲会话完整保留原生相对时间，悬浮自动让位给原生操作按钮，窗口失焦/隐藏或减少动效时 0-FPS 静止。
- **侧栏子智能体等待唤醒四态流光**：侧栏新增青/天蓝色流光标识「子智能体后台执行中、等待唤醒」的会话，形成清晰四态优先级（等待审批/提问琥珀色 > 主对话进行中流光色 > 子智能体等待唤醒青蓝色 > 空闲）。
- **外部子智能体结构化进度可观测与会话级隔离（M6.2）**：
  - 共享协议与持久化新增 `conversationId`、`currentPhase` 与最近 20 条有界 `progressEvents`；Codex / Claude / Direct-API 均上报脱敏后的结构化步骤动态；
  - 从遥测仪表盘解耦外部子智能体，新增独立聊天栏运行胶囊与「执行进度」浮窗（按当前 `conversationId` 严格过滤，零跨会话串台，支持多任务切换、5s 心跳活跃态、时间线与 `PopConfirm` 二次确认中止，空闲/失焦 0-FPS 停表）；
  - 设置弹窗「外部子智能体」分页顶部新增「运行中后台任务」兜底管理区（含孤儿任务标注与一键中止）。

### 变更

- **遥测仪表盘极简无框重构（M6.3）**：遥测仪表盘浮窗重构为宽 `476px` 单层磨砂分割线面板（去套娃卡片），依次呈现极简顶栏、单行横向双条模型配额、上下文分段条与紧密成组图例（`● 颜色 + 类别 + 用量`）、底部 4 列等宽 KPI（生成速率 + Sparkline / 首字耗时 / 缓存命中 / 会话用量）与 3 段用量分布条，移除「实际模型」展示行。
- **模型选择器全面精简与稳态体验**：
  - 输入框模型触发器改为固定 `168px` 透明无边框样式并移除下拉箭头，长模型名自动省略并保留悬停完整名，思考强度字号与模型名对齐且统一使用 `Medium`；
  - 移除搜索栏与底部可见「思考强度」标题（保留无障碍标签），面板收窄至最宽 `514px`、按触发器中心向右微调 `1/8` 视觉居中对齐并保留 `8px` 视口边距；
  - 新增会话级完整目录缓存与全模型思考档位缓存实现 0ms 瞬开、直接改思考强度与切换模型零尺寸抖动，滑块仅在换档时平滑过渡；按模型家族行展示 `5h x% 周 y%`，并移除面板内与原生菜单中的冗余切换入口。
- **设置中心体验升级、Prism 导入清理与 Release 分级（M6.4）**：
  - 「字体与排版」用户消息气泡配色升级为 6 套预设圆点色板 + 原生 `<input type="color">` 取色器与 `#RRGGBB` 双向实时同步；
  - `ui-kit.ts` 升级双场景勾选组件：`17×17px` 精致圆角 SVG Checkbox 与圆角胶囊 Toggle Chip（应用于「每轮底栏展示字段」）；
  - 彻底移除前后端与协议中的 Obsidian Prism 分组导入代码（保留 `doctor` 冲突提示与既有 `project-partitions.json` 兼容）；
  - 「系统与启动」维护卡片按运行模式分级：正式安装版（`installed`）收口为「故障恢复与诊断」（仅保留「重启后台服务」与「复制诊断摘要」），开发软链版（`dev`）保留完整 3 项热重载维护控件；
  - 重排 `README.md` 首屏定位并新增底部「致谢与参考」章节。
- **侧栏项目分组轻量现代底色**：分组卡片改用 `2.8%` 极淡面层与 `5.5%` 极细等宽 Hairline 边框（移除左侧 2px 粗边条），未分组项目行默认透明、仅在悬停或选中时轻微着色。

### 修复

- **Antigravity 2.43.1 等待审批与提问流光识别**：适配宿主真实 `[data-testid="attention-dot"]`、`[data-status-kind="blocked"]`、`[data-testid="inline-permission-card"]` 与 `[data-testid="ask-question-*"]` 标记，统一将审批弹窗与 `ask_question`（含 `/grill-me`）归入琥珀色等待态，后台会话同样精准高亮。
- **配额健康阈值颜色全站零色差统一**：移除 `readableQuotaColor` 40% 混色，使设置页色块与预览、聊天栏、遥测仪表盘与模型选择器严格共用用户自定义原色或统一默认语义色。
- **回复底栏子智能体 Token 消耗恢复与补计**：
  - Codex CLI 超时、中止或失败时保留流式捕获的会话 ID 与部分用量，必要时从本地 `$CODEX_HOME/sessions/.../rollout-*.jsonl` 恢复 `total_token_usage`；
  - 异步 Worker 唤醒后即使主代理未调用 `aether_wait_workers`，也可从 `workersDir` 回查补计并按 `runId` 严格去重（修复 `running` 零 Token 响应阻塞去重的问题）；
  - 将 MCP Worker 回包中的 `usage` 与 `durationMs` 提前至 `output` 之前防截断，并支持截断前缀容错提取与按 `step_index` 补读 `transcript_full.jsonl`。
- **侧栏右键菜单边界与阻尼光标失焦修复（M6.1）**：
  - 侧栏、项目行、分组项、会话行、标题栏与输入框优先短路放行宿主原生右键菜单与分组二级菜单，保留对话正文、工具卡片、同源 iframe 与 `Changes` 文件行的右键操作；
  - 阻尼平滑光标新增捕获阶段外部 `pointerdown` 监听与聚焦瞬时落位窗口，消除点击外部或重新聚焦时从开头滑向末尾的误动画。

### 文档

- 新增 [docs/m6-plan.md](docs/m6-plan.md)（M6 详细执行计划），同步更新 [docs/spec.md](docs/spec.md)、[docs/workflow.md](docs/workflow.md)、[docs/roadmap.md](docs/roadmap.md) 与 [AGENTS.md](AGENTS.md)。

---

## [v0.3.0] - 2026-12-22

### 新增

- **M5.6 桌宠 2.0（12 套 MIT 原创像素角色、本地精灵包热加载与自然互动）**：
  - 扩充至 12 个原创 MIT 像素角色（新增柴犬、赤狐、橡皮鸭、鸡尾鹦鹉、绿史莱姆、像素机器人、小乌龟、垂耳兔）并附 `THIRD_PARTY_LICENSES.md`；补齐 10 态动画（新增 `typing` 专注倾听与 `resting` 完工歇息）与 `walk` 行走帧，仅在页面与聊天框连续 `45s` 无操作后才切入沉睡；
  - 新增本地自定义精灵包热加载（`mascots/` 目录支持 PNG Sprite Sheet 与 GIF/WebP，`O_NOFOLLOW` + 魔数头校验 + `2 MiB` 上限）；桌宠保持完全沉默（移除文字气泡，改用纯姿态、像素徽标与极简上浮微符号），支持自然目标点巡逻、多方向可扑空抛接球与 3 档尺寸缩放；设置页支持实时包列表、活跃预览与目录直达。
- **M5.5 阻尼弹簧平滑光标（Smooth Caret）**：
  - 新增双临界阻尼弹簧与 2D 凸包渐隐彗星拖影物理引擎，覆盖主聊天输入框与原位编辑框（排除 `.xterm` 与 `.monaco-editor`），默认跟随以太蓝主题强调色，兼容 IME 组合输入退让与 `500ms` 停顿后 0-FPS 呼吸闪烁；设置页新增独立「平滑光标」卡片与实时体验预览。
- **M5.4 2D 模型选择器与独立思考强度滑块**：
  - 新增紧凑双列家族模型选择器，支持模糊搜索、配额圆点与百分比、七档思考强度滑块、键盘导航、档位偏好记忆与原生 / Aether 菜单持久切换。
- **M5.3 侧栏与聊天工作流增强及外观微调**：
  - 新增项目默认展示会话数限制、后台完成窗口标题 `(N)` 未读提醒、多轮对话左侧圆点目录、文件/对话右键菜单（复制路径、Finder 定位、本机 VS Code / Cursor / Zed / Antigravity 行列号打开与会话 Markdown 导出）；
  - 新增用户气泡 6 套预设与自定义配色、对话页独立背景微光开关、输入框流光粗细、侧栏流光独立配色/速度与运行态隐藏宿主原生转圈，以及「热重载与维护」隐私安全诊断摘要复制。
- **M5.2 单次聊天遥测自定义与深度融合**：
  - 支持 `.pb` 与 `transcript.jsonl` 权威单轮遥测深度融合，新增 Token 计数单位（`K/M/B` 与 `万/亿`）、指标风格（语义色 / 低饱和）、每轮底栏 5 项字段独立开关与完整 `Tooltip`、剩余配额阈值与 4 档自定义色阶（直显默认主题色、支持原生取色器双向联动及聊天栏数字 + 仪表盘进度条四档实时预览）。
- **M5.1 全链路热重载与维护控制**：
  - 新增 `runtime:reloadRenderer`、`runtime:restartSidecar` RPC 与 `runtime:notice` 共享 `Toast` 通知；设置页新增「热重载与维护」卡片，MCP 服务支持自身产物变更后空闲自动优雅退出。
- **外部子智能体观测、活体心跳与安全中止**：
  - MCP Worker 运行期节流原子落盘 `childPid` / `ownerPid` / `heartbeatAt` / `lastActivity`（脱敏 ≤160 字符）与 `timeoutMs`，列表返回实时 `elapsedMs` 与 `alive`，新增 `aether_cancel_worker` 安全中止工具；
  - Sidecar 新增 `workers-monitor` 监听并自动收敛已崩溃或超时的僵尸 `running` 记录，异常终态推送 `Toast` 告警；聊天遥测栏在任务运行期显示无框轻量运行浮标（1s 本地计时，无任务/失焦 0 FPS），仪表盘顶部卡片支持查看脱敏进展并经 `PopConfirm` 二次确认中止；同步将外部子智能体 MCP 回包的 Token 消耗按 `runId` 去重计入对应轮次底栏。
- **汉化词典补全**：新增 `"User cancelled agent execution"`、`"Hook Json SessionStart"` 与 `"The following system message was injected by a SessionStart hook"` 等系统提示译文。

### 变更

- **回复顶部工具汇总与底栏指标排版升级**：
  - 每轮助手回复顶部独立展示 `n 工具 总用时 x 分钟 y 秒 ▸`，展开明细按连续同名调用聚合为 `command *n total_time`（最短显示 `<1s`，仅展示工具名与耗时，默认显示 10 条并在「展开其余 N 条」左侧提供「收起」按钮），设置开关定名为「回复顶部工具明细」；
  - 回复底栏指标挂载至原生功能按钮与「x 分钟前」时间戳之后，统一采用与原生时间戳一致的 `12px` 常规字重（`400`），进行中回复启用 1s 本地计时并在完成/失焦/隐藏/卸载时归零；
  - 回复操作栏探测到 Antigravity 原生分支按钮时自动避让隐藏 Aether 分支按钮（无原生按钮时保留兜底，完整保留 `branch-session` Skill）。
- **设置页与侧栏层级打磨**：
  - 「外部子智能体 → 默认目标」合并为单一可搜索、可手填的 `Combobox` 控件，支持一键恢复自动选择与就地内联校验；
  - 侧栏所有项目取消白色底色并统一采用分组同款灰底（分组内透底不叠加），建立清晰的「分组 `13.5px` > 项目 `13px`（无多余缩进） > 会话 `12px`（一级缩进 + 竖向导引线）」三级视觉层级。

### 修复

- 修复热重载全链路 5 项根因（`esbuild` 原子替换、安装/开发脚本安全重启旧 Sidecar、`watchFile` 父目录替换重建、Sidecar 自重启防并发注入、坏配置保留 `lastGood` 与 CDP 主 frame 上下文就绪竞态）。
- 修复单次聊天遥测 `.pb` / JSONL 融合丢数、流式回复期间底栏误隐藏，以及桌面布局/同源 `iframe`/页内焦点切换下文件右键菜单误关闭与宿主设置/弹窗打开时微光消失的问题。
- 修复 M5.4 模型选择器行对齐、配额匹配与思考强度徽标重复显示，以及测试 DOM 替身循环引用在断言失败时的内存膨胀隐患。

### 文档

- 新增 [docs/m5-plan.md](docs/m5-plan.md)（M5.1–M5.6 执行计划与验收矩阵），并同步更新 [docs/spec.md](docs/spec.md)、[docs/architecture.md](docs/architecture.md)、[docs/workflow.md](docs/workflow.md)、[docs/roadmap.md](docs/roadmap.md)、[skills/external-subagent/SKILL.md](skills/external-subagent/SKILL.md) 与 [AGENTS.md](AGENTS.md)。

---

## [v0.2.0] - 2026-12-16

### 新增

- 新增项目级发版与 CI/CD 规范 Skill（`.agents/skills/aether-release-cicd/SKILL.md`），固化预构建发行包标准、SemVer 自动定版、仅 Tag 触发与 SHA-256 仓库 CI 避坑清单，以及「version tag 所在 commit 必须为 `chore(release): <tag>`、失败返工须修复后再提交 release commit」硬规则。
- 新增本地自动定版、变更归档和双格式发行打包命令，并提供可直接运行的发行包安装与卸载脚本。
- 新增仅在推送版本标签（`v*`）时触发的 GitHub Actions 验证与发布流程，兼容 SHA-256 Git 仓库，覆盖 Linux、macOS 门禁测试、安装冒烟和 SHA-256 校验。
- 新增项目级前端 UI 规范 Skill（`.agents/skills/aether-ui-standards/SKILL.md`），沉淀渲染端色彩对比、五态控件、五类通知与浮层原语、无边框幽灵按钮、侧栏分组、聊天栏遥测、原位编辑与宿主 CSS 隔离等统一设计标准。
- 重构并完善渲染端五类标准通知与浮层原语（`src/injected/ui-kit.ts`）：`Tooltip`（微三角 + 快捷键胶囊 + 自动避边）、`Toast`（四语义态 + 悬浮暂停）、`Alert`（页内持久化语义横幅）、`Modal`（居中磨砂模态弹窗）与 `PopConfirm`（锚定气泡二次确认 + 异步加载态），并新增方案 B 彩色版品牌标志 `docs/assets/aether-logo.svg` 更新至 [README.md](README.md)。
- 增加 MCP 服务和 Worker 的本地脱敏诊断日志，记录生命周期、进程号和内存指标。当前日志和上一代日志各限制为 1 MiB。
- 新增渲染端统一自定义组件库 `src/injected/ui-kit.ts`（柔和桌面卡片风、`light-dark()` 明暗主题自适应），提供原创 **极简以太“A”（Aether Crest）** SVG 标志、`Primary / Secondary / Ghost / Danger / Icon` 五态按钮（正常/悬浮/按下/加载中/禁用）以及滑动开关、分段控制器、圆角浮层下拉菜单、填充轨道滑块、可搜索 Combobox、自定义复选框、自定义单条/多色堆叠进度条，全面替代渲染端原生表单与进度控件。
- 新增「紧凑左侧边栏」（`compactSidebar`）独立开关与 `compact-sidebar` 样式槽位（适度收紧分区卡片、项目与会话行间距，严格保护聊天正文与 `.xterm` 终端）；补全侧栏会话/项目操作菜单中文 i18n（含 `Rename`、`Split`、`Pin`、`Archive`、`Duplicate`、`Delete` 等）并在宿主侧栏操作菜单中原位集成「加入分组」。

### 变更

- 分组、会话操作和设置弹窗共享同一 Toast 堆栈，定位在聊天区右上角并避开辅助栏，无会话时回退到视口右上角。
- 调轻整体 UI Kit 主题强调色与高亮层次（`light-dark(#6482f6, #9ab7ff)` 轻盈主色与更柔和的悬浮/卡片边界），并在设置页品牌头采用彩色版极简以太 “A” 标志。
- 全面升级侧栏分组交互与命名：统一所有用户可见文案为「分组」（不再使用「分区」）；分组顶部操作精简为单一 `+` 按钮，点击或编辑已有分组均打开统一「分组管理 Modal」（分组命名 + 可搜索项目多选与迁移标签），删除分组接入 `PopConfirm` 二次确认；宿主会话/项目操作菜单中的「加入分组」改为悬浮右侧展开二级菜单（带 150ms 移出宽容延迟），并修补会话操作菜单 i18n 作用域覆盖 `Rename`、`Pin`、`Mark Unread`、`Split`、`Plugins` 等高频项。
- 重构会话操控体验：将「编辑已发送消息」精简为直接融入宿主用户消息气泡的原位编辑（仅保留透明输入区与「取消 / 发送」按钮，不叠加卡片外壳或说明文字）；将「分支会话」简化为单一纯图标按钮直接融入助手回复 `复制 | 喜欢 | 不喜欢 | 分支` 同排右侧，搭配 `Tooltip`、内联加载态与顶部 `Toast` 反馈；设置页「恢复默认设置」与子智能体「删除供应商」均接入 `PopConfirm` 二次确认。
- 将 Aether Crest 简化为单线拱形与悬浮光点。聊天栏按「仪表盘按钮、速度、5h、周、命中、上下文」显示已启用的指标，5h 和周配额保留数值颜色并移除圆点。
- 重构侧栏项目分区 UI：将「分区」区块提升至与原生「项目」同级并展示在其上方，去除白色按钮底色改为完全融入原生侧栏的透明/Ghost 图标按钮，各分区以微抬升柔和圆角卡片包裹下属项目并与下方未分组原生项目清晰区隔，操作按钮改为悬浮显现并全面接入 `ui-kit` 自定义控件。
- 固定设置弹窗尺寸为 `min(780px, 92vw)` × `min(560px, 86vh)`，升级为左侧 `184px` 分组图标导航栏 + 右侧独立滚动柔和卡片区，并将标题栏纯文本齿轮按钮替换为 **Aether Crest（双翼以太“A”）** SVG 图标按钮；设置弹窗与「外部子智能体」分页全部替换为 `ui-kit` 自定义控件与异步加载五态按钮。
- 重构聊天栏遥测与仪表盘：取消胶囊外框与圆环设计，将 5 项核心指标（`showQuota5h`、`showQuotaWeekly`、`showSpeed`、`showCacheHit`、`showContext`）拆为独立开关并以无框扁平数值直接平铺于聊天栏（读取旧配置时自动迁移 `showQuotaRing`/`showContextRing`/`showSpeedAndCache`）；右侧改用简洁点击式仪表盘图标按钮展开约 `400px` 宽的三板块柔和卡片面板（模型配额双横向进度条 + 重置倒计时、上下文多色分段堆叠条、Token 速率迷你折线 Sparkline + 缓存命中率与用量比例条）。
- 增强主页背景微光与交互波纹动画：主页微光升级为 3 层极光呼吸星云光斑（深浅主题自动校准可见度，失焦/隐藏自动暂停 0 FPS）；字符波纹升级为双波峰缓出与色相渐变动画，新增 `effects.rippleTrigger`（「仅点击显示」/「点击和移动显示」）设置，移动波纹内置 `≥32 px` 位移与 `≥180 ms` 冷却双阈值防抖；会话操作栏（分支/原位编辑）按钮同步接入统一五态组件。

### 修复

- 原位编辑的「发送」和分组管理的「保存分组」改为透明无边框按钮。
- 原生菜单 Hook 根据函数身份验证作用域绑定，避开同名遮蔽变量，确认替换后记录脱敏诊断。菜单汉化兼容包装对象、后续参数、嵌套子菜单和副标签。
- 汉化回复正文内的上下文菜单和二级菜单，继续保护正文与代码。修复 Antigravity 2.41.1 的 Electron 原生二级菜单汉化接入，支持启动时重试，随语言切换和词典热重载更新。
- 修复 Antigravity 2.41.1 中原位编辑气泡过窄及文本区的方形背景、边框和聚焦环。编辑时沿用宿主最大宽度，退出时恢复各包裹层的原有属性。
- 降低外部 CLI 输出缓冲的内存抖动，回收取消或退出时的子进程组，限制终态 Worker 记录数量。Codex CLI 禁用嵌套 MCP，单次问答使用临时会话，Worker 保留续跑能力。
- 修复二级菜单及嵌套浮层中 i18n 失效问题：修正 `i18n-engine.ts` 中 `actionDecoration` 误向上命中外层 `aria-hidden="true"` 祖先导致菜单文本被还原的缺陷，补全 Radix/slot/popover 子菜单与 `data-state="open"` / `hidden` / `aria-expanded` / Shadow DOM 监听，增强快捷键/箭头/省略号剥离并补齐会话操作词条。
- 优化非全屏组件错误提示与按钮配色：分组 Modal、设置弹窗状态栏、供应商表单、遥测 Popover 与原位消息编辑器出错时全部改为组件内就地内联提示（移除非全屏组件内的 Alert 框与外弹错误 Toast）；全面取消主按钮、下拉选中项、设置导航与展开图标的主题色铺底配黑字样式，在浅色模式下统一保持清晰黑色主字体与柔和中性底色。
- 修复「分支会话」图标按钮在真实回复工具栏中错位换行的问题：增强对复制/喜欢/不喜欢图标、Tooltip 与兄弟横排工具栏的识别，跳过非水平列容器并将分支按钮严格挂载到同排原生操作按钮最右侧。
- 对齐分区标题与宿主项目、会话行的左右边界，超长标题使用省略号。
- 修复设置按钮覆盖右上角宿主控件的问题。自动探测右侧操作栏，固定定位时随窗口尺寸避让原生按钮。
- 修复桌宠盖住遥测仪表盘的问题。浮窗挂载到文档顶层并跟随按钮，展开时同步降低桌宠层级。

### 文档

- 新增 [docs/versioning.md](docs/versioning.md) 确立 SemVer 2.0.0 + Conventional Commits 自动定版规则与发布真源同步清单，同步更新 [AGENTS.md](AGENTS.md) 与 [CHANGE.md](CHANGE.md)（归档已打标的 `v0.1.0` 并切换未发布分区为 `## [Unreleased]`）。

---

## [v0.1.0] - 2026-12-15

### 新增

- 初始化 TypeScript + `esbuild`（零运行时依赖 ESM 产物）+ `node:test` 工程底座与运行时锁定配置（`.nvmrc`、`tsconfig.json`、`eslint.config.mjs`、`.prettierrc.json`、`plugin.json`）。
- 新增强类型配置模型 `src/shared/config.ts`、最小 Sidecar 入口 `src/sidecar/main.ts` 与单元测试 `tests/config.test.ts`。
- 新增 `.pre-commit-config.yaml`，接入基础文件校验、`prettier`、`eslint`、`tsc` 与 `node:test` 门禁。
- 新增根目录治理文档（`AGENTS.md`、`README.md`、`CHANGE.md`）与 `docs/` 核心设计文档（`spec.md`、`architecture.md`、`workflow.md`、`roadmap.md`）。
- 安装项目级外部 Skills（`mcp-builder`、`frontend-design`、`typescript-advanced-types`、`browser-testing-with-devtools`、`node`）并生成 `skills-lock.json`。
- 新增根目录 [COMPOSE.md](COMPOSE.md) 使用与部署启动指南，并在 `AGENTS.md` 与 `README.md` 中同步文档索引。
- 新增 [docs/m1-plan.md](docs/m1-plan.md) M1 详细执行计划（拆分为 M1.1 / M1.2 / M1.3 三个子切片），并同步细化 [docs/spec.md](docs/spec.md) 中 M1 交互与配置规格。
- 新增 [docs/m3-plan.md](docs/m3-plan.md) M3 详细执行计划（拆分为 M3.1 会话操控 / M3.2 外部子智能体核心与设置面板 / M3.3 MCP Server 与响应式唤醒 Hook 三个独立子切片）。
- 新增 [docs/m4-plan.md](docs/m4-plan.md) M4 详细执行计划（拆分为 M4.1 共享运行态信号/背景微光与字符波纹/工作流光与设置页、M4.2 4 角色原创像素桌宠/安装卸载脚本闭环与最终打磨两个独立子切片）。
- 完成 **M1.1** 核心底座与 CDP 注入引擎：新增 `userBubbleTint` 配置与 `src/shared/protocol.ts` 双向桥接协议，实现 `src/core/`（路径、原子写入/PID 锁、配置与资源热监听、macOS 系统字体扫描）、`src/cdp/`（端口探测、原生 WebSocket CDP 客户端、Target 状态机、macOS 冷启动熔断与直启 App 脚手架）、完整 Sidecar 编排、`sidecars/aether/sidecar.json`、双目标 `esbuild` 打包与 `install:local`/`dev`/`doctor` CLI 脚本，并补充 28 项单元测试。
- 完成 **M1.2** 渲染端桥接与样式字体引擎：实现 `src/injected/bridge.ts`、`selectors.ts`、`font-css.ts`（`@font-face` + `unicode-range` 中英分流与 `.xterm`/图标字体隔离）、`font-enumerator.ts`（`queryLocalFonts` 优先 + Sidecar 降级与中文别名）、`style-engine.ts`（`compact`/`user-bubble`/`fonts`/`custom-css` 四槽位零残留生命周期）与模块化 `src/injected/index.ts` 注册表，单元测试扩展至 46 项。
- 完成 **M1.3** 简体中文汉化引擎与原生内嵌设置弹窗：实现 `src/injected/i18n-dict.ts`（307 条高频词条 + 动态正则文案 + 本地词典覆盖 + 非 UI 文本跳区）、`i18n-engine.ts`（`MutationObserver` + rAF 批处理、`WeakMap` 无损还原与保护区隔离）及 `settings-modal.ts`（右上角标题栏按钮 + `Cmd/Ctrl+Shift+,` 快捷键、Shadow DOM 原生明暗主题适配与 4 个 M1 分类面板），单元测试扩展至 60 项，M1 全部代码切片交付完毕。
- 完成 **M2** 遥测体系、每轮指标与侧栏项目分区：新增 `src/shared/telemetry.ts` 与 M2 双向桥接协议，实现 `src/core/transcript-parser.ts`（增量字节偏移解析、断行 UTF-8 拼接与单轮/上下文聚合）、`src/core/quota-client.ts`（本地 LS `GetUserStatus` 5h/周配额查询、原子缓存与离线降级）、`src/core/partitions-store.ts`（原子持久化与只读 `obsidian-prism` 一键迁移）、`src/injected/telemetry-ui.ts`（输入框旁配额双环/上下文圆环/速度缓存浮窗 + 每轮底栏指标）及 `src/injected/partitions-ui.ts`（侧栏项目分组折叠、右键归组与拖拽，卸载无损还原），并在设置弹窗挂载「遥测与指标」「工作流与分区」两项分类，单元测试扩展至 93 项。
- 完成 **M3.1** 分支会话、用户消息原位编辑与 `branch-session` Skill/CLI：扩展 `src/shared/protocol.ts`（`BranchTurnInfo`、`BranchStepResolution`、`ForkSessionResult` 与 `branch:resolveStep` RPC），新增 `src/core/branch-service.ts`（融合 SQLite 与 JSONL 的已完成轮次索引解析）、`src/cdp/fork-session.ts`（CDP 主窗口路由与 `dist/cli/fork-session.mjs` 独立 CLI）、`src/injected/session-actions.ts`（历史回复一键分支会话、含子智能体会话 side-question 自动提升与清理、自动重命名与路由跳转；用户消息原位编辑、显式 `conversationOnly: true` 撤回重发保留附件、流式拦截、发送失败草稿恢复条与防死循环 `MutationObserver`），在设置弹窗「工作流与分区」页接入「启用分支会话」「启用消息原位编辑」开关，新增 `skills/branch-session/SKILL.md` 并同步更新 `scripts/build.mjs` 与 `scripts/install.mjs`，单元测试扩展至 168 项。
- 完成 **M3.2** 外部子智能体核心、密钥库、Direct-API 工具循环与设置面板：扩展 `src/shared/config.ts`（`subagents` 新增 `defaultTarget`/`defaultEffort`/`permissionCeiling`/`lockDefaultTarget`/`nativeWakeup`）、新增 `src/shared/subagents.ts` 领域纯契约与脱敏函数、扩展 `src/shared/protocol.ts` 接入 5 个 `subagents:*` RPC；新增 `src/core/keychain.ts`（macOS `/usr/bin/security -i` stdin 写入 Keychain，密钥零进 argv，降级 `0600` 原子私有文件）与 `src/core/providers-store.ts`（零明文元数据管理、失败回滚与脱敏导出）；新增 `src/mcp/providers/`（Codex CLI 与 Claude Code CLI 探测/续跑/权限映射/看门狗进程组清理、零依赖原生 `fetch` 的 4 协议 Direct-API 适配器 `openai`/`openai-responses`/`anthropic`/`gemini` 与 7 工具本地工作区自治循环，含 `realpath`/符号链接防越狱、只读双重屏蔽、`full-access` 拒绝与 OS 级命令沙箱）；在 `src/sidecar/main.ts` 接线后端探测与供应商自测，并在 `src/injected/settings-modal.ts` / `subagent-settings.ts` 新增第 7 页「外部子智能体」（表单永不回显明文密钥），单元测试扩展至 201 项。
- 完成 **M3.3** 外部子智能体 MCP Server、`PreToolUse` 响应式唤醒 Hook、Sidecar 唤醒中继与构建安装闭环：
  - 扩展 `src/shared/subagents.ts` / `protocol.ts` 新增 `WakeupStatus` 与 `subagents:wakeupStatus` RPC，在 `src/injected/subagent-settings.ts` 展示原生唤醒与 Hook 就绪状态，并在 `src/mcp/providers/cli.ts` 补充代理环境变量白名单及代理凭据脱敏；
  - 新增 `src/mcp/wakeup-state.ts`、`src/mcp/wakeup.ts` 与 `src/mcp/wakeup-hook.ts`（`dist/mcp/wakeup-hook.mjs`），实现仅匹配 `aether_(worker_run|wait_workers)` 且 fail-open 的 `PreToolUse` 所有权认领、按 `batchId` 合并的单次 `<SYSTEM_MESSAGE>` 唤醒、`127.0.0.1` 临时端口 + `0600` 随机 bearer token 的 Sidecar 唤醒中继（`src/sidecar/main.ts`）与优雅 `schedule_fallback` 降级；
  - 新增 `src/mcp/worker-manager.ts` 与零第三方依赖 stdio JSON-RPC 2.0 `src/mcp/server.ts`（`dist/mcp/server.mjs`），提供 `aether_list_workers` / `aether_ask` / `aether_worker_run` / `aether_wait_workers` 四工具、150 秒安全等待上限、会话续跑、批量等待（`all`/`any`）与退出子进程组清理；
  - 新增根目录 `mcp_config.json`、`hooks.json` 与 `skills/external-subagent/SKILL.md`，更新 `scripts/build.mjs`、`scripts/install.mjs`（自动生成指向本机 Antigravity Helper 或 Node 的绝对路径 `hooks.json`）与 `scripts/doctor.mjs`（新增 MCP/Hook/Keychain/CLI 诊断），单元测试扩展至 225 项，M3 全部代码切片交付完毕。
- 完成 **M4.1** 共享运行态信号、背景微光与字符波纹、工作输入框/侧栏流光及「光影与动效」设置页：
  - 新增纯契约 `src/shared/effects.ts`（`ActivityPhase` 状态机、`waiting_approval`/`tool_running`/`streaming`/`thinking`/`completed`/`error`/`sleeping` 优先级与 45s 休眠推导、波纹指数衰减与 0-FPS 判定、6 套明/暗流光色板、3 种侧栏样式与 M4.2 桌宠位置纯函数）；
  - 扩展 `src/injected/selectors.ts` 并新增 `src/injected/activity-signal.ts`，统一收口主页/对话视图判定、运行与审批信号、侧栏运行/审批会话行状态、`visibilitychange`/`focus`/`blur`/`prefers-reduced-motion` 可见性调度及防死循环 `MutationObserver`；
  - 新增 `src/injected/ambient-backdrop.ts`（主页 CSS 径向微光 + 主页/对话页轻量 Canvas 2D 字符点阵波纹，衰减归零或失焦/隐藏即自动停止 `rAF` 归零 0 FPS）与 `src/injected/working-glow.ts`（1.75px 流动渐变细边框 + 柔和外光晕 6 套配色与速度调节、侧栏 3 种流光样式、等待审批双处同步琥珀呼吸态、空闲 600ms 平滑淡出并零残留清理）；
  - 在 `src/injected/index.ts` 接入共享信号与光影模块生命周期，并在 `src/injected/settings-modal.ts` 新增第 8 页「光影与动效」（零 `innerHTML`），完整对齐 Antigravity 2.35.1 宿主 DOM（`overview-panel-host`、`.surface-composer` 圆角外壳、`aria-hidden` 装饰性状态点/加载指示器与等宽字符波纹），单元测试扩展至 237 项。
- 完成 **M4.2** 4 角色原创像素桌宠、「像素桌宠」设置页与安装/卸载脚本闭环：
  - 新增纯像素精灵模块 `src/shared/mascot-sprites.ts`（100% 原创 4 角色 `crab` 螃蟹 / `cat` 小猫 / `whale` 小鲸鱼 / `dragon` 白龙，覆盖全部 8 种运行态多帧动画与中文状态文案）；
  - 新增 `src/injected/mascot-canvas.ts`、`mascot-position.ts` 与 `mascot-rig.ts`（贴合输入框顶边沿停驻、整数倍像素渲染与窄屏自适应、按状态节拍绘制且隐藏/失焦/减弱动态效果自动 0 FPS 停绘、点击弹跳与 1.8s 纯文本状态微气泡、水平拖拽防重叠与 `localStorage` 记忆、双击与设置复位及零残留卸载），在 `src/injected/index.ts` 接入生命周期并在 `src/injected/settings-modal.ts` 新增第 9 页「像素桌宠」（静态像素预览 + 重置停靠位置，零 `innerHTML`）；
  - 新增 `scripts/uninstall.mjs`、`package.json` `uninstall:local` 脚本与根目录可执行脚本 `install.sh` / `uninstall.sh`（默认仅卸载插件目录并保留个人数据，支持 `--purge-data` 与 `--purge-launcher` 按需清理且绝不触碰 `agy-powertools` / `obsidian-prism`），单元测试扩展至 253 项，M4 全部代码切片交付完毕。

### 变更

- 适配 `.agents/skills/codex-delegation/SKILL.md` 至本项目 Node.js / TypeScript / `pnpm` 技术栈与验证门禁。

### 修复

- 修复简体中文汉化覆盖不足、`nonUiText` 误拦含 `/` 或反引号词条及大小写/复合步骤短语漏翻问题：完整覆盖 Antigravity 2.x 原生设置页各板块、侧栏、会话操作（如 `See less`、`This computer`、`Advanced`、`Input Box`、`Queue`、`Not Set`、`Change`、`System Default`、`Notification settings`、`Version`、`Contrast` 等）、内置斜杠命令与技能说明、审批权限选项与动态规则及 `Thinking Effort`；新增精确优先 + 小写兜底查表与任意多段逗号组合步骤摘要翻译（如 `Explored files, ran commands, edited file` → `已探索文件、已运行命令、已编辑文件`），并保护侧栏会话标题与短词菜单/控件作用域，放行会话行操作按钮翻译。
- 修复 Antigravity 2.x 实机无法获取模型配额的问题：新增渲染端 `src/injected/host-quota.ts` 通过 React Context（`retrieveUserQuotaSummary`）与 Redux `modelQuotaApi` 读取实时/缓存配额，经 `quota:report` RPC 回传 Sidecar 原子持久化并广播，保留 LS RPC 与离线缓存兜底，同时在设置弹窗展示各模型分组配额百分比。
- 修复实机上下文窗口与会话遥测无法获取的问题：修复 `selectors.ts` 识别 Antigravity 2.x 真实路由 `/c/<id>` 并新增 React Fiber 会话 ID 兜底，将遥测胶囊精准挂载到 `.surface-composer-card [data-testid="model-selector-trigger"]` 所在 flex 工具栏行；增强 `telemetry-ui.ts` 追踪 SPA `pushState`/`replaceState` 路由切换、修复 `setActive` 并发推送丢包并在瞬断/空态时自动重试；新增零依赖 `src/core/conversation-db.ts`（基于 Node 22 内置 `node:sqlite` 与 Protobuf 解析只读 `~/.gemini/antigravity/conversations/<id>.db`，支持无 `-shm` WAL 临时副本安全读取），并与 `transcript.jsonl` / `transcript_full.jsonl` 双源融合（优先真实 `providerInputTokens`、同模型 `maxTokens` 继承、覆盖 `Mcp Tools`/`Rules`/`Plugins`/`Subagents` 与 `USER_INPUT` 分类拆分、支持 `/compact` 后即时估算回落）；同时在 `src/sidecar/main.ts` 新增自身产物哈希变更监听与优雅自重启机制。
- 修复卸载 `obsidian-prism` 后无法读取分区文件的问题：改为多候选路径探测（优先 `plugins/obsidian-prism/project-partitions.json`，回退 `~/.gemini/config/obsidian-prism-sidebar.json` 与 `sidecar_data`），兼容嵌套与别名 JSON 结构，新增 `partitions:importPrismJson` RPC 与设置弹窗「选择本地 JSON 导入」入口，并增强侧栏项目 UUID 提取。
- 修复 macOS 冷启动自动重启在 Antigravity 2.38+ 下退出未重新拉起、5 分钟冷却到期中途反复强杀进程及透传 Sidecar 环境变量的问题：将 `src/cdp/macos-launcher.ts` 改为 `trap "" HUP TERM` + double-fork 脱离进程树，并在启动前通过 `cleanGuiEnv` 清理 `ELECTRON_RUN_AS_NODE`/`NODE_OPTIONS`/`ANTIGRAVITY_*` 等环境变量，记录 `/usr/bin/open` 非零退出告警；每个 Sidecar 生命周期内冷启动仅评估一次并按 `ANTIGRAVITY_LS_ADDRESS` 去重，彻底杜绝冷却到期后使用中途被重启。
- 进一步加固 macOS 冷启动自动重启可靠性：将 `src/cdp/macos-launcher.ts` 的退出等待改为先监测主进程退出（`wait_for_bundle main`），主进程退出后再快速收尾孤儿 Helper/sidecar 并将重启缓冲缩短至 `0.5s`，消除长达 ~8 秒的黑窗竞态；将重启冷却重构为「20 秒短防抖 + 连续 2 次未连上 CDP 才触发 5 分钟熔断 + `recordConnected()` 连上 CDP 即刻清零状态」，并在 `src/sidecar/main.ts` 记录单次跳过原因日志，避免 5 分钟内正常重开 Antigravity 被误熔断导致插件静默失效。
- 修复 M3.1 在真实 Antigravity 2.35.1 宿主下点击「分支会话」报「无法确认该回复对应的分支步骤」以及用户消息编辑/重命名/导航的宿主 Fiber 契约对齐问题：`src/injected/selectors.ts` 支持从助手回复父 Fiber `container.steps` 读取 `metadata.sourceTrajectoryStepInfo.stepIndex`（兼容 `number`/`bigint`）与 `trajectoryLength - trajectorySteps.length + offset` 切片偏移（兼容 `/compact` 与截断对话），优先选中内层 `[data-testid="user-input-step"]` 并读取 `userStepIndex`、`userResponse` 及 `artifactComments`/`fileDiffComments`/`fileComments`，同时适配 3 参数签名 `updateConversationAnnotations([id], { title }, true)`、TanStack Router `navigate` 与带 `projectId` 的 `forkConversationUrl`。
- 修复新建或存在项目分区后导致 Antigravity 主线程卡死以及实机「归组项目」按钮不可用的问题：
  - `src/injected/partitions-ui.ts` 与 `src/injected/telemetry-ui.ts` 的 `MutationObserver` 先跳过自有 `[data-aether-ui]` 节点再判定属性变更，属性写入改为按值变更触发（`setAttr`），并在 `sync()` 结束时清空 `observer.takeRecords()` 且增加重入与突发合并保护，阻断无限微任务循环；
  - `src/injected/selectors.ts` 与 `src/injected/partitions-ui.ts` 完整适配 Antigravity 2.x 真实虚拟化侧栏（`conversation-list-sidebar`、`project-header-container`、`data-sidebar-section-drop-id`、`data-project-label`、`data-index`），避免误挂载到空 `sidebar-navigation-items` 导致「归组项目」按钮禁用；虚拟列表模式下不移动宿主 DOM 节点，通过 CSS Flex + `order` 将项目标题与其下属会话行整体分组排序与折叠，并保持末尾 `standalone` 独立对话区顺位及卸载零残留还原。单元测试扩展至 152 项。
- 修复用户消息气泡着色在 Antigravity 原生样式下未生效的问题：为根元素切换 `data-aether-user-bubble` 属性并提升选择器权重与 `!important` 背景/边框混色规则（带 CSS 变量回退，停用或卸载时零残留清理）。
- 修复 Direct-API 工作区工具 `run_command` 在真实 macOS `sandbox-exec` 环境下因缺少 `file-map-executable`、`file-read-metadata`、`/` 与 `/private/var/db/dyld` 只读规则导致子进程触发 `SIGABRT` 的问题。
- 修复外部子智能体 Codex CLI 与 Claude Code CLI 适配器未解析 `token_usage` 的问题：`src/mcp/providers/codex.ts` 累加 `turn.completed` 事件 `usage`、`src/mcp/providers/claude.ts` 解析 `result.usage`（含缓存读取与创建 Token），并由 `src/mcp/worker-manager.ts` 在 `aether_ask` 与 `aether_worker_run` 中完整回传。
- 修复 `src/mcp/providers/codex.ts` 在非 Git 仓库目录（例如 `aether_ask` 省略 `cwd` 时）触发 `Not inside a trusted directory and --skip-git-repo-check was not specified.` 的问题：为 `codex exec` 与 `codex exec resume` 统一补加 `--skip-git-repo-check` 参数并补充单元测试。

### 文档

- 核对并同步 `README.md`、`COMPOSE.md`、`docs/architecture.md` 与 `docs/roadmap.md` 至 M1–M4 完整交付状态，清理历史过渡标注，完成 `v0.1.0` 发布前全量文档对齐。
