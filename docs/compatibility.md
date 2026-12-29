# Antigravity 宿主兼容性与模块契约矩阵（compatibility.md）

本文档维护 `agy-aether` 与 Antigravity 桌面端宿主的已验证版本范围、单模块沙箱熔断策略与核心渲染模块的 DOM / Fiber 依赖契约，供日常排障与宿主升级适配时参考。

---

## 1. 版本兼容矩阵

| `agy-aether` 版本               | 已验证 Antigravity 宿主范围                | 宿主探测真源                                                                                                           | 兼容判定与加载策略                                                                                                                        |
| :------------------------------ | :----------------------------------------- | :--------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.4.x` / `Unreleased` (M7.1+) | `2.35.0 – 2.43.x`（`VERIFIED_HOST_RANGE`） | macOS 优先读取 `Antigravity.app/Contents/Info.plist` 的 `CFBundleShortVersionString`，降级探测本地 CDP `/json/version` | 范围内标记 `verified`；更高版本标记 `unverified-newer` 且**不阻断加载**；低于 `2.35.0` 标记 `unsupported-older`；无法探测时标记 `unknown` |

> **声明**：Antigravity 发布新版时，Aether 仍会自动尝试运行并依靠下方「单模块沙箱熔断」机制隔离失效模块，避免单个 DOM 变更拖垮整套增强能力。设置弹窗「系统与启动」在宿主版本未通过验证或模块降级时显示「兼容性与模块健康」。可通过「复制诊断摘要」导出宿主版本和各模块状态（不含聊天内容与本机路径）。

---

## 2. 单模块沙箱与自动熔断机制

- **模块注册与隔离**（`src/shared/compat.ts`、`src/injected/renderer-supervisor.ts`、`src/injected/index.ts`）：
  - 渲染端全部 19 个功能模块均分配稳定 ID 并经由 `createRendererSupervisor` 隔离执行 `mount()` / `update()` / `unmount()`。
  - 单次异常会被捕获并记录脱敏原因（剥离绝对/相对路径与引号敏感片段，截断至 ≤120 字符），**不会中断同批兄弟模块渲染**。
- **滑动窗口自动熔断**：
  - 单个模块在 `10s`（`MODULE_BREAKER_WINDOW_MS = 10_000`）滑动窗口内累计异常达到 `3` 次（`MODULE_BREAKER_THRESHOLD = 3`）时，自动进入 `degraded` 降级态。
  - 熔断时立即在隔离 `try/catch` 内尝试调用该模块的 `unmount()` 清理残余 DOM，并在后续 `update()` 周期中跳过该模块（直至整页重载或总开关重置）。
  - 首次出现任意模块降级时，通过共享 `Toast` 堆栈发出**一次性**警告通知（「部分界面增强模块已自动降级，可在设置中查看状态」），绝不重复刷屏。

---

## 3. 核心渲染模块 DOM / Fiber 契约清单

| 模块 ID                | 源码路径                               | 核心宿主 DOM / Fiber 依赖                                                                                         | 典型降级与保护机制                                                                                                                     |
| :--------------------- | :------------------------------------- | :---------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| `style`                | `src/injected/style-engine.ts`         | 文档根属性、`.surface-composer`、用户气泡选择器、`.xterm` 隔离                                                    | 纯 CSS 槽位注入，卸载零残留，严格排除 `.xterm`                                                                                         |
| `i18n`                 | `src/injected/i18n-engine.ts`          | 原生菜单、侧栏/设置文案节点、Radix/Floating Popover                                                               | 保护聊天正文、代码块与会话标题，`WeakMap` 无损还原                                                                                     |
| `settings`             | `src/injected/settings-modal.ts`       | 顶部标题栏操作区、Shadow DOM / Modal Portal                                                                       | 找不到标题栏操作区时回退右上角安全固定避让定位                                                                                         |
| `telemetry`            | `src/injected/telemetry-ui.ts`         | 输入框工具栏、`[data-testid="model-selector-trigger"]`、助手回复底栏、Fiber 配额 Context                          | 宿主配额不可读时回退 Sidecar LS RPC 与离线缓存                                                                                         |
| `partitions`           | `src/injected/partitions-ui.ts`        | 侧栏容器、`project-header-container`、`[data-index]` / `@tanstack/react-virtual` Fiber 实例、会话菜单             | 600 行内展开侧栏虚拟器全量原生行后启用单一滚动条 `renderFlow`；缺失虚拟器或超限时自动保底回退原生虚拟滚动，卸载 100% 还原 `setOptions` |
| `session-actions`      | `src/injected/session-actions.ts`      | `[data-testid="user-input-step"]`、助手回复工具栏、Fiber `revertToIndex` / `sendMessage` / Skill 解析器、主输入框 | 新斜杠命令优先走宿主解析器/注册表，否则撤回后回退宿主输入框提交；失败保留恢复草稿横幅                                                  |
| `draft-guard`          | `src/injected/draft-guard.ts`          | 宿主主输入框（`textarea` / `contenteditable` / Lexical）、发送按钮、`conversationId` 会话路由                     | 仅在目标输入框为空时静默回填并附带一键「清空」Toast；非空绝不覆写，草稿原文零进日志                                                    |
| `chat-reading-ux`      | `src/injected/chat-reading-ux.ts`      | 助手回复代码块、行内 Diff 容器与行、用户消息气泡（`[data-testid="user-message-bubble"]`）                         | 严格排除 `.xterm` / `.monaco-editor`，mark-and-sweep 属性还原，进入 `[data-aether-editing-bubble]` 原位编辑自动让位，关闭或卸载零残留  |
| `git-branch-bar`       | `src/injected/git-branch-bar.ts`       | 输入栏卡片顶边（与桌宠共用 `findEffectComposer`）、当前工作区路径（URL / DOM 属性 / React Fiber）、对话流式状态   | 非 Git 目录或无工作区时隐藏并恢复桌宠全宽轨道；零轮询按需刷新（聚焦 5s 冷却），Worktree 占用分支禁用防误切，卸载零残留                 |
| `worker-progress`      | `src/injected/worker-progress-ui.ts`   | 输入框工具栏、`conversationId` 会话路由                                                                           | 严格按 `conversationId` 隔离，无任务/失焦 0-FPS 停表                                                                                   |
| `model-picker`         | `src/injected/model-picker.ts`         | `[data-testid="model-selector-trigger"]`、原生模型下拉菜单                                                        | 面板异常或关闭时完整回退宿主原生下拉菜单                                                                                               |
| `turn-outline`         | `src/injected/turn-outline.ts`         | 对话滚动区、用户/助手消息锚点                                                                                     | 节点缺失时不挂载目录圆点                                                                                                               |
| `file-context-menu`    | `src/injected/file-context-menu.ts`    | 对话正文、工具卡片、同源 iframe、`Changes` 文件行                                                                 | 侧栏/标题栏/输入框短路放行宿主原生右键菜单                                                                                             |
| `smooth-caret`         | `src/injected/smooth-caret.ts`         | 主输入框与原位编辑框（排除 `.xterm` / `.monaco-editor`）                                                          | IME 组合输入自动退让，失焦/停顿 500ms 归零 0 FPS                                                                                       |
| `ambient-backdrop`     | `src/injected/ambient-backdrop.ts`     | 主页/对话背景容器（`overview-panel-host` 等）                                                                     | 隐藏/失焦/减弱动效/波纹衰减归零自动停止 `rAF`（0 FPS）                                                                                 |
| `working-glow`         | `src/injected/working-glow.ts`         | `.surface-composer`、侧栏会话行、`attention-dot` / `inline-permission-card` / `ask-question-*`                    | 空闲 600ms 淡出归零，等待审批/提问优先琥珀态                                                                                           |
| `sidebar-status-icons` | `src/injected/sidebar-status-icons.ts` | 侧栏会话行状态槽位、共享 `ActivitySignal`                                                                         | 空闲保留原生相对时间，悬浮自动让位原生操作按钮                                                                                         |
| `mascot-rig`           | `src/injected/mascot-rig.ts`           | 输入框顶边沿锚点、本地 `mascots/` 精灵包                                                                          | 45s 无操作入睡，失焦/隐藏/减弱动效 0 FPS 静止                                                                                          |
| `sidebar-enhancements` | `src/injected/sidebar-enhancements.ts` | 侧栏项目会话行、原生「Show more / Show less」按钮、窗口标题                                                       | 虚拟滚动列表内自动跳过隐藏虚拟行以防回顶，非虚拟列表支持条数折叠与展开                                                                 |

---

## 4. 宿主升级后的核验与更新流程

1. 升级 Antigravity 后，打开设置弹窗「系统与启动」，查看兼容性和模块异常。可通过「复制诊断摘要」核对宿主版本与各模块运行状态。
2. 实机快速冒烟：侧栏快速滚到底部与回滚、原位编辑含 `/skill` 重发、分支按钮、模型选择器、遥测与右键菜单；
3. 若全部核心契约通过实机验证，更新 `src/shared/compat.ts` 中的 `VERIFIED_HOST_RANGE`、本兼容矩阵与配套回归单测。
