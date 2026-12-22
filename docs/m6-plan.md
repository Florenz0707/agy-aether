# M6 详细执行计划（m6-plan.md）

本文档为 `agy-aether` **M6 阶段（交互缺陷修复、外部子智能体可观测性与会话隔离、紧凑双排遥测仪表盘、设置体验升级与 Release 收口）** 的产品与技术执行计划书。

本文档基于 `v0.3.0` 现状与 [tmp/todo.txt](../tmp/todo.txt) 需求逐项对齐形成，供后续执行代理（主代理 / 外部子智能体 / `codex-delegation` 隔离 worktree）按切片独立开发与验收，严格遵循 [AGENTS.md](../AGENTS.md)、[docs/spec.md](spec.md)、[docs/architecture.md](architecture.md) 与 [.agents/skills/aether-ui-standards/SKILL.md](../.agents/skills/aether-ui-standards/SKILL.md)。

---

## 1. 已对齐的核心产品决策

| 切片     | 模块名称                                     | 目标分支                      | 核心交付摘要                                                                                                                                                    |
| :------- | :------------------------------------------- | :---------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M6.1** | 交互缺陷修复（侧栏右键边界 + 阻尼光标失焦）  | `fix/m6-1-context-and-caret`  | 禁止侧栏项目/会话行触发文件右键菜单；点击非输入框区域时主动失焦并立即隐藏阻尼光标，杜绝从开头滑到末尾的误动画                                                   |
| **M6.2** | 外部子智能体结构化进度可观测与会话级隔离     | `feat/m6-2-subagent-progress` | 严格按 `conversationId` 隔离聊天栏运行胶囊（无归属孤儿任务仅在设置页可见/可中止）；升级结构化进度时间线（10–20 条动态）并拆分为独立「执行进度浮窗」             |
| **M6.3** | 仪表盘紧凑双排重构与模型触发器去框           | `feat/m6-3-compact-dashboard` | 输入框模型+思考强度去除底色与边框；遥测仪表盘改为约 `540px` 宽的左右双列零滚动紧凑布局；首字耗时改为紧凑纯数值块；彻底移除「实际模型」                          |
| **M6.4** | 设置体验升级、Prism 清理、Release 分级与文档 | `feat/m6-4-settings-and-docs` | 用户气泡预设圆点色板 + 可点击原生取色器；Checkbox 双场景美化（精细 SVG 勾选框 + 行内 Toggle Chip）；彻底清理 Prism 导入代码；Release 仅留重启/诊断；README 重排 |

---

## 2. 跨切片架构与红线约束

1. **单向分层与零外部依赖**：`src/shared/`（纯类型/纯函数，零 Node/DOM）→ `src/core/` → `src/cdp/`、`src/injected/`（纯浏览器 API）、`src/mcp/` → `src/sidecar/`；`package.json` `dependencies` 保持为空。
2. **UI 规范一致**：遵循 [.agents/skills/aether-ui-standards/SKILL.md](../.agents/skills/aether-ui-standards/SKILL.md)，零 `innerHTML`、全量复用 `ui-kit.ts` 控件与浮层原语、全部新增节点携带 `data-aether-ui="..."` 并被所有 `MutationObserver` 忽略。
3. **0-FPS 空闲红线**：子智能体进度浮窗、聊天栏计时器与阻尼光标在无运行任务、失焦、`document.hidden` 或 `prefers-reduced-motion: reduce` 时必须停止计时器与 `rAF` 归零至 0 FPS。
4. **隐私与数据安全**：子智能体进度事件流（命令/文件路径/摘要）必须经敏感信息脱敏并限长截断；彻底移除 Obsidian Prism 导入代码时**绝不破坏或删除用户已有的 `project-partitions.json`**。

---

## 3. 分切片执行计划

---

### 切片 M6.1：交互缺陷修复（项目会话右键边界 + 阻尼光标失焦）

- **目标分支**：`fix/m6-1-context-and-caret`
- **问题根因与修复方案**：
  1. **项目会话右键误触文件菜单（[src/injected/file-context-menu.ts](../src/injected/file-context-menu.ts)）**：
     - **现状根因**：`showContextMenu()` 中虽然 `decision.inEffectSurface` 排除了 `excludedEffectSurface`（含 `[data-testid='sidebar'], aside`），但第 1235 行 `const file = probe(() => findFile(target, doc))` 在侧栏内仍被无条件执行；侧栏项目/会话行的 DOM 属性或 React fiber 携带项目路径字段（`path`/`cwd`/`projectPath`），导致右键项目会话弹出「复制绝对路径 / 在访达中显示」并劫持宿主原生侧栏菜单。
     - **修复方案**：
       - 定义明确的侧栏/非对话禁止区选择器（覆盖 `[data-testid='sidebar']`、`aside`、`nav`、`[data-testid='conversation-row-sidebar']`、`[data-testid='conversation-row-history']`、`[data-testid='project-name']`、`[data-testid='workspace-name']`、`[data-aether-partition-member]`、`[data-testid='titlebar']`、`[data-testid='agent-input-box']`）；
       - 在 `showContextMenu()` 开头（`findFile` 调用前）先判断点击路径 `[...path, ...frameChain]` 是否落在上述非对话区域；若命中直接返回 `'excluded'`（不 `preventDefault`，完全放行宿主原生右键菜单与分组二级菜单）；
       - 仅当点击位于 `decision.inChatScope || decision.inEffectSurface`（即主对话内容区、工具卡片、文件引用等合法范围）内时才执行 `findFile()`。
  2. **阻尼光标点击非输入框区域未失焦且从头滑到尾（[src/injected/smooth-caret.ts](../src/injected/smooth-caret.ts)）**：
     - **现状根因**：`smooth-caret.ts` 仅监听 `focusout` 来清理光标，但未拦截或感知起始于输入框之外的 `pointerdown` 手势；在 Electron/Antigravity 中点击对话区空白或消息区域时，宿主容器或浏览器选区会产生瞬态回焦/选区跳到末尾行为，导致光标不但没消失，反而带着弹簧拖尾从开头急滑到末尾。
     - **修复方案**：
       - 在 `syncActivity()` 中对 `doc`（capture 阶段）新增 `pointerdown` 监听：当当前存在活跃 `field` 且事件目标（含 `composedPath()`）不在 `field` 内时：
         - 立即标记外部指针手势态（suppress 随后同一手势周期内的 `selectionchange` / `pointerup` 触发光标重算）；
         - 若点击目标不在输入框自身及其附属交互控件（如提交/语音/模型选择/附件按钮）内，或点击目标为非可聚焦区域（如消息流、空白背景、侧栏），主动调用 `field.blur()` 并立即执行 `clearField()` 清除视觉光标与 `caret-color: transparent`；
         - 注意：主动 `blur()` 不调用 `preventDefault()`，不干扰用户在消息正文拖选复制文本、点击链接或触发按钮；
       - 在 `refresh()` 中新增保护：若 `!doc.hasFocus()` 或 `activeEditor() !== field`，立刻 `clearField()`；当 `field` 从空重新获得焦点（首次聚焦）时直接 `spring = restDualCaret(next)` 瞬时落位而非从旧位置长距离滑入。

- **新增 / 修改文件**：
  - `src/injected/file-context-menu.ts`
  - `src/injected/smooth-caret.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/file-context-menu.test.ts`：新增用例验证右键侧栏项目行、会话行（即便带有 `data-project-path` / `title="/abs/path"` / fiber path）时直接跳过不打开文件菜单、不 `preventDefault`；同时保证对话正文与工具卡片内的文件右键菜单正常生效。
  - `tests/smooth-caret.test.ts`：新增用例验证聚焦输入框后点击外部非输入框区域（含点击后宿主派发瞬态 `selectionchange` 跳至末尾的回归场景），断言 `field` 失焦、视觉光标立即移除且绝不产生滑移动画；再次聚焦后直接落位正常响应键入。

---

### 切片 M6.2：外部子智能体结构化进度可观测与会话级隔离

- **目标分支**：`feat/m6-2-subagent-progress`
- **核心设计方案**：
  1. **严格按 `conversationId` 会话隔离**：
     - **数据真源补全**：
       - 在 `src/shared/subagents.ts` 的 `WorkerSummary` 与 `src/core/workers-monitor.ts` 的 `StoredWorker` 中新增可选字段 `conversationId?: string`（校验符合 `isConversationId()`）。
       - 在 `src/mcp/worker-manager.ts` 中，不仅在 `notifyOnComplete` 武装唤醒时，而是对**所有** `aether_worker_run` 与 `aether_ask` 任务在启动时统一解析归属会话 ID（复用 `resolveVerifiedWakeOwner` 并持久化写入 `conversationId` 字段）；`workers-monitor.ts` 汇总推送 `workers:updated` 时完整透传 `conversationId`。
     - **渲染端严格过滤**：
       - 聊天栏运行胶囊与独立「执行进度浮窗」**仅过滤展示 `worker.status === 'running' && activeId !== null && worker.conversationId === activeId` 的任务**；
       - 切换聊天会话时，胶囊与浮窗内容即时随 `activeId` 刷新，零跨会话串台；
       - 无归属 `conversationId` 的孤儿/遗留运行中任务**绝不污染任何聊天栏**，统一收纳至设置弹窗「外部子智能体」分页顶部的「运行中后台任务」区块，支持查看状态与 `PopConfirm` 一键中止。
  2. **结构化执行进度时间线（最近 10–20 条动态）**：
     - **共享协议扩展（`src/shared/subagents.ts`）**：
       - 新增 `WorkerProgressKind = 'phase' | 'thinking' | 'read' | 'edit' | 'command' | 'tool' | 'output' | 'error'`；
       - 新增 `WorkerProgressEvent = { at: number; kind: WorkerProgressKind; summary: string }`（`summary` 经脱敏并截断至 `≤ 120` 字符）；
       - `WorkerSummary` 新增 `currentPhase?: string`（如 `读文件` / `改文件` / `执行命令` / `思考中` / `生成结果`）与 `progressEvents?: WorkerProgressEvent[]`（有界队列，最多保留最近 20 条，单文件体积可控）。
     - **后端结构化解析（`src/mcp/providers/cli.ts`、`codex.ts`、`claude.ts`、`direct-api.ts`、`worker-manager.ts`）**：
       - **Codex CLI**：解析 `--json` 输出流中的 `item.started` / `item.updated` / `item.completed` 具体类型——识别 `command_execution`（提取脱敏命令摘要）、`file_change`（提取相对文件名/修改数）、`mcp_tool_call`（工具名）、`reasoning`（思考中）、`agent_message`（阶段摘要），替代原先笼统的「开始执行步骤」；
       - **Claude Code CLI**：解析 `stream-json` 中 `assistant` 内容块的 `thinking` 与 `tool_use`（如 `Read` / `Edit` / `Write` / `Bash` / `Grep` / `Glob` 及其脱敏目标文件/命令摘要）；
       - **Direct-API**：在 `workspace-tools.ts` 工具调用与多轮推理循环中回调上报结构化步骤事件；
       - **节流原子落盘**：`worker-manager.ts` 收到结构化事件时追加到环形数组（去重连续重复状态、上限 20 条），沿用节流策略与心跳原子写入 worker JSON，再由 `workers-monitor.ts` 实时推送渲染端。
  3. **独立「执行进度浮窗」（与遥测仪表盘解耦）**：
     - 从 `telemetry-ui.ts` 遥测仪表盘中**移除 `workerCard`**（仪表盘只关注配额、上下文与会话用量）；
     - 新增独立模块 `src/injected/worker-progress-ui.ts`（或由 `telemetry-ui.ts` 拆出独立子视图组件），挂载在聊天栏右侧/遥测栏旁：
       - **聊天栏胶囊**：无任务时完全隐藏（0 FPS）；有归属当前会话的运行中任务时显示精简胶囊（如 `Codex · 运行中 1m12s · 改文件`；多任务时显示 `N 个子任务运行中 · 1m12s`），支持 1s 本地计时（失焦/隐藏自动暂停）；
       - **独立执行进度浮窗**（点击胶囊展开，`data-aether-ui="worker-progress-popover"`）：
         - 顶部显示当前会话的运行中任务列表（单任务直展，多任务支持紧凑切换标签或折叠展开）；
         - 展示角色/目标模型、已运行时间 / 超时上限、心跳新鲜度（如 `3s 前活跃`）、以及**最近 10–20 条结构化时间线**（按时间倒序或自动贴底，含类型色点/微标、相对时间或 `HH:mm:ss`、脱敏摘要）；
         - 底部提供 `PopConfirm` 二次确认的「中止任务」按钮（调用 `subagents:cancelWorker`）。

- **新增 / 修改文件**：
  - `src/shared/subagents.ts`、`src/shared/protocol.ts`
  - `src/core/workers-monitor.ts`
  - `src/mcp/providers/cli.ts`、`src/mcp/providers/codex.ts`、`src/mcp/providers/claude.ts`、`src/mcp/providers/direct-api.ts`、`src/mcp/worker-manager.ts`
  - `src/injected/worker-progress-ui.ts`（新增，`RendererModule` 或组合到 `index.ts`）
  - `src/injected/telemetry-ui.ts`（移除内部 `workerCard` 与 `workerTrigger`）、`src/injected/subagent-settings.ts`（新增「运行中后台任务」兜底管理区，支持查看/中止无归属孤儿任务）、`src/injected/index.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/worker-manager.test.ts` & `tests/workers-monitor.test.ts`：覆盖 `conversationId` 持久化与透传、Codex/Claude/Direct-API 结构化进度事件解析、脱敏与 20 条上限截断。
  - `tests/worker-progress-ui.test.ts`（新增）：覆盖双会话严格隔离（A 会话任务绝不出现在 B 会话）、孤儿任务不出现在聊天栏但出现在设置页、独立浮窗时间线渲染与 `PopConfirm` 中止、窗口失焦/无任务 0 FPS 停表与 `unmount()` 零残留。

---

### 切片 M6.3：仪表盘紧凑双排重构与模型触发器去框

- **目标分支**：`feat/m6-3-compact-dashboard`
- **核心设计方案**：
  1. **输入框模型+思考强度触发器去底色与去边框（[src/injected/model-picker.ts](../src/injected/model-picker.ts)）**：
     - 修改 `[data-aether-model-trigger="c3"]` 样式：
       - 默认态：`background: transparent !important;`、`border: 0 !important;`（或 `border-color: transparent`）、适度收紧水平内边距（如 `padding: 3px 6px`），与宿主输入框底部原生按钮融为一体；
       - 悬浮态（`:hover`）：仅施加极轻微的无边框底色反馈（`color-mix(in srgb, var(--aether-ui-fg) 6%, transparent)`），不出现描边；
       - 展开态（`[data-aether-model-trigger-open="true"]`）：无边框、极轻强调底色或仅靠文字高亮 + 箭头旋转表达状态；
       - 保留清晰的 `模型名 · 思考强度 ▾` 排版层级与 `:focus-visible` 键盘焦点环。
  2. **遥测仪表盘紧凑左右双列无滚动布局（[src/injected/telemetry-ui.ts](../src/injected/telemetry-ui.ts)）**：
     - **尺寸与防滚动硬约束**：
       - 浮窗宽度设为 `min(548px, calc(100vw - 16px))`，内部采用左右双列网格（`grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); gap: 8px;`）；窄视口（`< 520px`）自动收敛宽度与间距；
       - 整体视觉高度压缩至约 `250–320px`，取消依赖内部纵向滚动条的松散排版（仅保留极端小屏兜底 `max-height: calc(100vh - 24px)`，正常桌面视口**绝不出现滚动条**）。
     - **左列：「模型配额」紧凑卡片**：
       - 顶行保留卡片标题与连接状态微徽标（合并原顶栏或保持极简 `28px` 顶栏，减少纵向浪费）；
       - 每个配额分组采用紧凑排布：组名小标题 + `5h` 与 `周` 两列极简进度条（进度条压细至 `5px`、倒计时直接内联至标题右侧如 `5h · 3h12m` + 百分比，不再另起一行占高度）；
       - 当配额分组 ≥ 3 个时进一步收紧组间距与内边距，保证与右列高度平衡。
     - **右列：上下双紧凑卡片**：
       - **上卡「上下文窗口」**：标题右侧直显 `已用 / 上限 · 压缩 N 次`，下方为 1 条 `7px` 多色分段堆叠条 + 2×2 紧凑图例（零多余空白行）；
       - **下卡「速率与会话用量」**：
         - 顶部为 **3 格横向并排紧凑指标块**（`grid-template-columns: repeat(3, minmax(0, 1fr))`）：
           1. **生成速率**：数值（如 `48 tok/s`）+ 紧贴下方/右侧的轻量 Sparkline 迷你折线；
           2. **首字耗时（TTFT）**：**纯数值紧凑显示**（标题 `首字耗时` + 粗体数值如 `1.2s`，**不使用任何条状进度条或全宽横条**）；
           3. **缓存命中**：**纯数值紧凑显示**（标题 `缓存命中` + 粗体百分比，可选极简色点，不占独立长条高度）；
         - 中部为 3 段堆叠用量分布条（输入 / 缓存读取 / 输出）+ 3 列一行紧凑图例；
         - 底部单行汇总脚标：`N 轮 · 总耗时 Xs · 均速 Y tok/s`；
         - **彻底移除「实际模型」展示行**（多模型对话无法单一表达，单模型又与输入框触发器重复）。

- **新增 / 修改文件**：
  - `src/injected/model-picker.ts`
  - `src/injected/telemetry-ui.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/model-picker.test.ts`：断言 `[data-aether-model-trigger="c3"]` 默认样式不含实体底色与边框，展开与悬浮反馈正常。
  - `tests/telemetry-ui.test.ts`：断言仪表盘为双列结构（`.aether-telemetry-columns` / 左配额右上下文+速率）、不再渲染「实际模型」、首字耗时不含 `.aether-progress` 条状结构且不再挂载 `workerCard`。

---

### 切片 M6.4：设置中心升级、勾选组件美化、Prism 彻底清理、Release 分级与文档更新

- **目标分支**：`feat/m6-4-settings-and-docs`
- **核心设计方案**：
  1. **用户消息气泡可视化自定义配色（[src/injected/settings-modal.ts](../src/injected/settings-modal.ts)）**：
     - 将「字体与排版」页中原有的下拉菜单 + 隐藏式 `#RRGGBB` 文本框升级为更直观的**预设色点 + 原生取色器**交互：
       - 一行展示 6 个预设圆点色块（主题强调色 / 石板灰 / 蔚蓝 / 鼠尾草 / 暖沙 / 梅紫，选中态带外环高亮与清晰 `Tooltip`）+ 末尾「自定义取色」彩色圆点（点击直接唤起原生 `<input type="color">` 取色盘）；
       - 选中自定义颜色时下方展开紧凑的**可点击色块（联动 `<input type="color">`）+ `#RRGGBB` 输入框**双向实时同步，并实时驱动下方气泡着色强度滑块与气泡预览卡；
       - 完全兼容现有 `userBubblePreset` / `userBubbleColor` / `userBubbleStrength` 配置字段，无需破坏旧配置。
  2. **勾选组件双场景美化（[src/injected/ui-kit.ts](../src/injected/ui-kit.ts) + [src/injected/settings-modal.ts](../src/injected/settings-modal.ts) + [src/injected/partitions-ui.ts](../src/injected/partitions-ui.ts)）**：
     - **精细圆角 SVG Checkbox（`createCheckbox` 默认形态，用于分组项目多选列表等）**：
       - 淘汰原先纯 CSS 旋转边框的粗糙 `L` 对勾，改用内置 `12×12` 精细圆角 `<svg>` 勾号（`stroke-width="2.2"`、`stroke-linecap="round"`、`stroke-linejoin="round"`）；
       - 盒体升级为 `17×17px`、`border-radius: 5.5px`，补充清晰五态（常态柔和描边、悬浮微提亮边框与淡底色、按下微缩放 `scale(0.93)`、选中态主题填充 + 柔和高光与勾号淡入动效、聚焦环）；严格遵守 `prefers-reduced-motion` 与 `forced-colors`。
     - **紧凑可切换胶囊 Toggle Chip（`createCheckbox` 新增 `variant?: 'box' | 'chip'` 或独立导出 `createToggleChip`）**：
       - 应用于设置页「遥测与仪表盘 → 每轮底栏展示字段」（Token / 缓存命中 / 耗时 / 模型 / 子智能体）；
       - 采用圆角胶囊形态（`border-radius: 999px`、紧凑高度 `26px`），未选中为淡描边柔和底，选中切为淡强调底色 + 强调边框 + 左侧微型 SVG 勾号，兼顾可访问性（`role="checkbox"` + `aria-checked`）。
  3. **彻底清理 Obsidian Prism 分组导入功能**：
     - **前端清理**：移除 `settings-modal.ts` 中「工作流与分组」分页的 `prismCard`（自动检测、一键导入、选择本地 JSON 导入按钮及全部 `prismStatusText` / `importPrism` 逻辑）。
     - **协议与后端清理**：
       - `src/shared/protocol.ts`：移除 `partitions:prismStatus`、`partitions:migratePrism`、`partitions:importPrismJson` RPC 定义与结果校验；
       - `src/shared/telemetry.ts`：移除 `MAX_PRISM_JSON_BYTES`、`PrismMigrationStatus`、`PrismMigrationResult`；
       - `src/core/partitions-store.ts`：移除 Prism 读取、迁移与导入方法，仅保留纯净的 `get` / `save` / `watch`；
       - `src/core/paths.ts`：移除 `prismPartitions`、`prismPartitionsCandidates` 与 `AGY_AETHER_PRISM_PARTITIONS_FILE`；
       - `src/sidecar/main.ts`：移除对应 3 个 RPC 分支与 `prismPath` 传参；
       - **安全保障**：用户的 `~/.gemini/antigravity/sidecar_data/agy-aether/project-partitions.json` 格式与读写完全不变，既有分组零丢失。
     - **文档与脚本同步**：清理 `docs/spec.md`、`docs/architecture.md`、`COMPOSE.md` 中关于「从 Obsidian Prism 一键导入分组」的说明（保留 `scripts/doctor.mjs` 中对已安装冲突插件的友好检测提示）。
  4. **Release 正式版「故障恢复与诊断」分级收口（[src/injected/settings-modal.ts](../src/injected/settings-modal.ts)）**：
     - 根据 `runtime:status` 返回的 `mode`（`'dev' | 'installed'`）控制「系统与启动」页维护卡片：
       - **正式安装版（`mode === 'installed'`）**：卡片标题改为**「故障恢复与诊断」**，隐藏「重新加载前端注入」按钮、隐藏 `Bundle` 哈希与「开发软链模式 / 正式安装目录」技术字样，**仅保留「重启后台服务」与「复制诊断摘要」**两个面向用户的自救与反馈按钮；
       - **开发软链版（`mode === 'dev'`）**：保留完整「热重载与维护」卡片，展示 `开发软链模式 · Bundle <8位哈希>` 以及「重新加载前端注入」「重启 Sidecar 服务」「复制界面诊断」全部 3 个按钮。
  5. **README 参考项目位置重排（[README.md](../README.md)）**：
     - 删除 `README.md` 顶部（第 11 行）关于参考 `agy-powertools` 与 `obsidian-prism` 的段落，使首屏聚焦 `agy-aether` 自身定位与核心能力；同时同步移除「核心能力」中已取消的 Prism 分组导入描述并补充 M5/M6 能力摘要；
     - 在 `README.md` 最底部新增 **`## 致谢与参考`** 章节，列出参考项目并附带链接：
       - [agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)
       - [obsidian-prism](https://github.com/RMvdesi/obsidian-prism)
       - [vscode-pets](https://github.com/tonybaloney/vscode-pets)（像素桌宠交互灵感参考，详见 [THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md)）

- **新增 / 修改文件**：
  - `src/injected/ui-kit.ts`、`src/injected/settings-modal.ts`、`src/injected/partitions-ui.ts`
  - `src/shared/protocol.ts`、`src/shared/telemetry.ts`、`src/core/partitions-store.ts`、`src/core/paths.ts`、`src/sidecar/main.ts`
  - `README.md`、`docs/spec.md`、`docs/architecture.md`、`COMPOSE.md`
- **核心单测矩阵（`tests/`）**：
  - `tests/ui-kit.test.ts`：覆盖精细 SVG Checkbox 渲染/五态切换，以及 Toggle Chip 变体的 `role="checkbox"`、`aria-checked` 与键盘空格/回车交互。
  - `tests/settings-modal.test.ts`：
    - 覆盖用户气泡预设圆点与原生 `<input type="color">` 取色器双向同步；
    - 覆盖 `mode === 'installed'` 仅显示「重启后台服务」与「复制诊断摘要」（隐藏「重新加载前端注入」与 `Bundle` 哈希），`mode === 'dev'` 显示全量 3 按钮与哈希；
    - 移除原 Prism 迁移单测并断言工作流设置页不再渲染 Prism 导入卡片。
  - `tests/partitions-store.test.ts` & `tests/sidecar.test.ts`：同步移除 Prism 迁移测试，保留常规分组增删改/原子持久化/文件监听测试并验证通过。

---

## 4. 实施顺序与协作建议（给执行 Agent）

推荐按 **M6.1 → M6.2 → M6.3 → M6.4** 依次在独立分支开发与验收：

1. **M6.1** 先修掉高频日常干扰的两个交互 Bug（侧栏右键劫持 + 阻尼光标失焦错滑），改动范围聚焦、风险最低；
2. **M6.2** 完成子智能体跨会话隔离与独立执行进度浮窗后，自然把 `workerCard` 从遥测仪表盘迁出，为 M6.3 的紧凑双排重构扫清布局障碍；
3. **M6.3** 专注重构模型触发器去框与左右双列零滚动仪表盘，视觉验收直观；
4. **M6.4** 统一收口设置项、组件美化、Prism 彻底清理、Release 分级与 README 文档更新，随后即可准备下一版本发版。

---

## 5. 统一质量门禁与 macOS 实机验收清单

### 5.1 每个切片必过自动化门禁

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm test && pre-commit run --all-files
```

### 5.2 全量完成后 macOS 真机端到端验收

1. **项目会话右键与阻尼光标（M6.1）**：
   - 在侧栏对着项目行、分组内项目、会话行右键，确认弹出宿主原生菜单（及分组二级菜单），不再出现「复制绝对路径 / 在访达中显示」等文件操作；在对话正文/工具卡片右键文件路径仍正常弹出文件菜单；
   - 在输入框输入文字后点击对话空白区或助手消息，确认输入框立刻失焦、阻尼光标直接消失且不发生从开头滑到末尾的动画；重新点回输入框时直接落位并恢复平滑打字。
2. **子智能体可观测与会话隔离（M6.2）**：
   - 在会话 A 启动一个 Codex/Claude 子任务，切到会话 B 确认聊天栏不显示会话 A 的运行胶囊；切回会话 A 胶囊正常显示当前阶段与计时；
   - 点击胶囊展开独立「执行进度浮窗」，观察读文件/改文件/执行命令等结构化时间线实时刷新（10–20 条），验证 `PopConfirm` 中止任务正常生效；
   - 切出窗口失焦后计时器自动停止（0 FPS）。
3. **紧凑双排仪表盘与无框触发器（M6.3）**：
   - 检查输入框底部的模型+思考强度触发器无底色、无边框，悬浮反馈自然；
   - 点击展开遥测仪表盘，确认左右双列紧凑排布且**无纵向滚动条**，首字耗时为紧凑纯数值无条状，且不再显示「实际模型」。
4. **设置、Release 分级与文档（M6.4）**：
   - 打开「字体与排版」，通过预设圆点与点击色轮取色器自定义用户消息气泡颜色，实时预览与对话气泡同步生效；
   - 检查分组管理弹窗的 SVG Checkbox 与设置页底栏字段的 Toggle Chip 视觉质感与明/暗主题对比度；
   - 确认「工作流与分组」中已无 Obsidian Prism 导入卡片且既有分组完好；
   - 分别在 `pnpm run dev`（`dev` 模式）与 `pnpm run install:local`（`installed` 正式模式）下检查「系统与启动」，确认正式版仅展示「重启后台服务」与「复制诊断摘要」、隐藏「重新加载前端注入」与 `Bundle` 哈希；
   - 核对 `README.md` 顶部简洁无参考项目说明、底部「致谢与参考」含正确项目链接。
