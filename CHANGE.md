# 变更日志（CHANGE.md）

本文件记录 `agy-aether` 项目的全部重要变更，遵循 Keep a Changelog 风格。

> **版本发布约定**：每次对仓库进行更改时，均须将改动追加记录到下方 `## [Unreleased]` 分区；**当且仅当用户明确宣布发布新版本时**，才按 [docs/versioning.md](docs/versioning.md) 从提交历史自动推导唯一版本号，同步更新版本真源并归档至正式版本号下。

---

## [Unreleased]

### 新增

- 聊天遥测栏显示外部子智能体的运行时间，仪表盘显示超时上限和脱敏进展，可二次确认中止任务。MCP 列表提供心跳与存活状态，并新增 `aether_cancel_worker` 工具。

- **聊天底栏遥测整合、分支智能避让与 `SessionStart` 汉化**：
  - 重构 `src/injected/telemetry-ui.ts` 与 `src/injected/selectors.ts`：每轮回复指标挂载至底部功能按钮栏原生时间戳之后。进行中的最新回复每秒更新回复耗时，完成、失焦、隐藏、切换会话或卸载时停止计时；
  - 升级 `src/injected/session-actions.ts` 与 `src/injected/selectors.ts`：探测到回复操作栏已存在 Antigravity 原生分支按钮时自动避让隐藏 Aether 分支按钮，未探测到时继续兜底挂载，完整保留 `branch-session` Skill；
  - 补充 `src/injected/i18n-dict.ts` 与 `src/injected/i18n-engine.ts` 对 `Hook Json SessionStart`（`SessionStart 钩子 JSON`）及 `The following system message was injected by a SessionStart hook`（`以下系统消息由 SessionStart 钩子注入`）的翻译（兼容冒号后缀与系统工具栏拆分文本节点，严格保护正文与代码块）。

- 完成 **M5.6** 桌宠 2.0（12 套 MIT 原创像素角色 + 本地精灵包热加载 + 静音动作/微符号表达 + 自然巡逻与抛接球）：
  - 扩充 `src/shared/mascot-sprites.ts` 至 **12 个原创 MIT 像素角色**（在既有螃蟹 `crab`、小猫 `cat`、小鲸鱼 `whale`、白龙 `dragon` 基础上，新增柴犬 `dog`、赤狐 `fox`、橡皮鸭 `duck`、鸡尾鹦鹉 `cockatiel`、绿史莱姆 `slime`、像素机器人 `bot`、小乌龟 `turtle`、垂耳兔 `bunny`），补齐全部角色 10 态动画（新增 `typing` 专注倾听输入与 `resting` 刚完工舒展歇息）及 `walk` 行走帧，移除文字话术并新增根目录 `THIRD_PARTY_LICENSES.md` 声明合规来源；
  - 扩展 `src/shared/effects.ts` 与 `src/injected/activity-signal.ts`：新增 `typing`（聊天框/原位编辑框真实输入触发，保持 `2.2s`）与 `resting`（`completed` 庆祝后进入 `12s` 放松过渡），沉睡判定改为仅在页面与聊天框连续 `45s` 无任何用户操作后才切入 `sleeping`，任意键鼠/输入/滚轮操作立即延后沉睡或唤醒沉睡桌宠；
  - 新增 `src/shared/mascot-pack.ts` 与 `src/core/mascots-store.ts`，扩展 `src/shared/config.ts`（`mascot.primary/secondary` 支持 `custom:<id>`、新增 `mascot.patrol` 与 `mascot.scale`）与 `src/shared/protocol.ts`（`mascots:get` RPC、`assets:mascotsUpdated` 热推与 `assets:open` 的 `mascotsDir` 支持）：扫描并监听 `~/.gemini/antigravity/sidecar_data/agy-aether/mascots/` 下自定义精灵包（支持 PNG Sprite Sheet 与 GIF/WebP 两种 `manifest.json` 契约，状态兼容可选 `typing`/`resting`），实施 `O_NOFOLLOW` 防符号链接/路径穿越、图片魔数头校验与单包 `2 MiB` 上限；
  - 升级 `src/injected/mascot-canvas.ts` 与 `src/injected/mascot-rig.ts`：桌宠保持**完全沉默**（彻底移除文字聊天气泡，改用纯动作姿态、像素徽标与极简无框上浮微符号 `♥`/`♪`/`✦`/`?`）；统一支持内置像素 Canvas、自定义 Sprite Sheet PNG 与 GIF/WebP 三种渲染管线；巡逻升级为随机目标点漫步 + 启停加减速缓动 + 三档步速 + 停顿张望与双宠减速打招呼；双击抛球支持随机方向/距离/弧线高度、双宠择优追球及随机成功顶回（`✦`）或扑空后两次阻尼弹跳滚停（`?` + 歪头抖动）；支持 `auto`/`compact`/`normal` 尺寸档位，休眠/失焦/隐藏/`prefers-reduced-motion`/卸载严格归零 0 FPS 与零 DOM 残留；
  - 升级「像素桌宠」设置页（`src/injected/settings-modal.ts`、`settings-mascot-preview.ts` 与 `ui-kit.ts` `createSelect.setOptions`）：支持 12 内置角色 + 热加载自定义包实时列表刷新、活跃态小画布预览、巡逻与尺寸控件、「打开桌宠目录」按钮、包加载状态/异常内联反馈与可折叠 `manifest.json` 格式示例。

- 完成 **M5.5** 阻尼弹簧平滑光标（Smooth Caret）：
  - 新增纯函数物理模块 `src/shared/caret-physics.ts`（前端极速 + 后端顺滑双临界阻尼弹簧 `stepDualCaret()`、7ms 首帧预推进、大 `dt` 钳制与零过冲防穿越、双弹簧 0-FPS 收敛判定 `isDualCaretSettled()`，以及基于 2D 凸包 + `tanh` 封顶 + 逐字微移自适应透明度的渐隐彗星拖影几何 `computeCaretComet()`）并扩展 `src/shared/config.ts`（`effects.smoothCaret`、`smoothCaretWidth`、`smoothCaretDamping`、`smoothCaretTrail`、`smoothCaretColor`）；
  - 新增渲染端模块 `src/injected/smooth-caret.ts` 并注册至 `src/injected/index.ts`：覆盖主聊天输入框（兼容 `contenteditable` / `textarea` 及多种宿主容器）与原位消息编辑框，排除 `.xterm` 与 `.monaco-editor`；聚焦折叠选区时接管渲染默认跟随以太蓝主题强调色、带克制柔光光晕的垂直圆角光标与可选 SVG 渐隐彗星拖尾（独立实例 ID 防 ShadowRoot 冲突、行高归一化防中英混排抖动、支持末尾换行定位），非折叠选区自动隐藏，中文 IME 组合输入期间自动退让并恢复原生 `caret-color`，滚动与缩放实时裁切防溢出，收敛后停帧 0 FPS 并经 `500ms` 常亮停顿切入纯 CSS 柔和呼吸闪烁，失焦/隐藏/`prefers-reduced-motion`/卸载时无痕还原；
  - 在「光影与波纹」设置页（`src/injected/settings-modal.ts` & `settings-previews.ts`）新增「平滑光标」独立设置卡片，支持宽度、阻尼倍率、微光拖尾、可选自定义颜色（留空跟随主题强调色，含内联校验）与 ShadowRoot 交互式实时体验预览。

- 完成 M5.4 模型选择器升级。默认启用紧凑双列家族列表、模糊搜索、配额圆点与百分比，以及带七档刻度的单行思考强度滑块。支持键盘导航、档位偏好记忆和原生 / Aether 菜单持久切换。

- 新增默认启用的对话页背景微光开关，与主页共用强度和设置预览。「热重载与维护」可复制仅含界面结构与近期右键判定的诊断摘要。
- 汉化词典新增 `"User cancelled agent execution"` 译文（`用户已取消智能体执行`）。

- 完成 **M5.3** 侧栏与聊天工作流增强及外观微调：
  - 扩展 `src/shared/config.ts`、`src/shared/protocol.ts` 与 `src/sidecar/main.ts`：新增用户气泡配色预设/自定义色/强度、`workflow.sidebarProjectLimit`/`turnOutline`/`taskbarUnreadBadge`/`fileContextMenu` 与 `effects.convGlow`/`composerGlowThickness`/`sidebarGlowColor`/`sidebarGlowSpeed`/`sidebarHideNativeSpinner` 配置契约，并接入 `workspace:detectEditors`、`workspace:openFile` 与 `conversation:exportMarkdown` 三个 Sidecar RPC；
  - 新增 `src/core/workspace-actions.ts`：实现 macOS 本机编辑器探测（VS Code / Cursor / Zed / Antigravity / 系统默认）、严格防命令注入的 `execFile` 安全文件打开（含行列号跳转与 Finder 定位）与会话 Markdown 原子导出；
  - 新增 3 个渲染端工作流模块并注册至 `src/injected/index.ts`：`sidebar-enhancements.ts`（项目默认展示会话数 `0 / 1..10 / -1` 与后台完成窗口标题 `(N)` 未读提醒，卸载无痕还原）、`turn-outline.ts`（多轮对话左侧常驻圆点目录与摘要 Tooltip 跳转，窄窗自动避让）与 `file-context-menu.ts`（支持 Shadow DOM `composedPath()` 与同源 `iframe`、聊天正文/已更改文件/工具卡片/文件树与标签页右键菜单，区分 macOS 右键自动选词与用户预选文本、兼容多子元素变更行/多行工具卡片/行号范围/深层 React Fiber 与工作区根目录反推，提供复制绝对/相对路径、在 Finder 中显示、「打开方式 ▸」二级菜单与聊天区导出 Markdown）；
  - 升级 `src/injected/style-engine.ts`（6 套明暗对比度安全气泡预设 + 自定义 HEX + 10%–60% 混合强度）、`src/injected/working-glow.ts`（输入框流光边框粗细、侧栏流光独立配色与速度、运行态隐藏宿主原生转圈且保留审批/错误图标）、`src/injected/ambient-backdrop.ts` / `selectors.ts`（主页与对话页独立背景微光开关、支持宿主设置页及弹窗打开时持续显示微光、避让侧栏并校准明暗可见度）及 `src/injected/settings-modal.ts` / `settings-previews.ts`（对应设置控件、四组同源实时预览与隐私安全界面诊断摘要复制）。
- 完成 **M5.2** 单次聊天遥测三位一体展示与配额/指标深度自定义：
  - 扩展 `src/shared/telemetry.ts`、`src/shared/config.ts`、`src/shared/protocol.ts` 与 `src/core/config-store.ts`：新增 `TurnToolCall`、`TurnMetrics` 可选 `model`/`ttftMs`/`tools` 字段、`formatTokens(value, 'compact' | 'zh')`（`K/M/B` 与 `万/亿` 单位）、`resolveQuotaTone` / `resolveQuotaColorMap` / `sanitizeQuotaThresholds` 纯函数、递归深层 `ConfigPatch` 局部合并，以及 `telemetry.showTurnTiming`、`turnFooterFields`、`tokenUnit`、`indicatorTone`、`quotaThresholds`、`quotaColors` 配置契约（旧版 `config.json` 严格向后兼容）；
  - 渲染端 `src/injected/telemetry-ui.ts` 落地回复顶部单行耗时徽标与可展开工具调用明细（记忆展开态、保护原生思考块与代码块）、可逐项开关字段的每轮底栏与完整四项明细 `Tooltip`、全局统一 `compact`/`zh` 计数单位、`semantic`/`muted` 指标风格、自定义配额阈值与对比度安全自定义色阶，并在仪表盘「速率与会话用量」卡片补齐会话各轮汇总与实际模型标注；
  - 「遥测与仪表盘」设置页（`src/injected/settings-modal.ts`）新增回复顶部耗时开关、每轮底栏 5 项字段复选组、Token 计数单位与指标配色分段控制器、剩余额度阈值与四档色卡配置（带内联校验提示、`PopConfirm` 与「恢复默认配色与阈值」按钮），单元测试扩展至 379 项。
- 完成 **M5.1** 全链路热重载重构与开发/更新无缝闭环：
  - 新增 `runtime:reloadRenderer`、`runtime:restartSidecar` 维护 RPC、`runtime:notice` 通知推送事件、`RuntimeStatus.bundleHash` 与 `Asset.status: 'symlink'` 协议契约；
  - 在「系统与启动」设置页新增「热重载与维护」卡片，展示当前运行模式（开发软链模式 / 正式安装目录）与已注入 Bundle 哈希短码，并提供「重新加载前端注入」与「重启 Sidecar 服务」两个五态异步按钮（含 `Toast` 结果反馈与组件内联错误提示）；
  - 渲染端接入 `runtime:notice` 共享 `Toast` 提示堆栈，在配置文件外部语法损坏保留当前生效配置时及时提醒用户；
  - `src/mcp/server.ts` 新增自身入口产物哈希变更监听，空闲时自动优雅退出供宿主按需拉起新版，有活跃 Worker / Ask 任务时自动延迟至任务完成后退出，单元测试扩展至 364 项。

### 修复

- 外部子智能体的默认目标合并为一个可搜索、可手填的组合框，支持一键恢复自动选择与就地报错。
- 配额色阶显示默认主题色，支持可视化取色、清空回退，以及聊天栏数字和仪表盘进度条的四档实时预览。
- 侧栏分组用卡片边线、逐级缩进和导引线区分分组、项目与会话。回复底栏指标使用与原生时间戳一致的 12px 常规字重。

- 将外部子智能体 MCP 回包中的 Token 消耗计入对应轮次的底栏指标，按运行 ID 在同一会话内去重。

- 外部子智能体进程崩溃或超过执行期限后自动收敛运行记录，Sidecar 推送失败或超时提醒。

- 每轮回复顶部显示工具调用数和已记录的工具总用时。明细按连续同名调用聚合，默认显示前 10 条，可查看其余条目或直接收起。设置开关更名为「回复顶部工具明细」，工具与回复指标均使用常规字重。
- 修复 M5.4 模型行与配额对齐、搜索聚焦样式和思考强度徽标换行及重复显示。过滤宿主配额操作和推广入口，补齐共享配额及当前模型匹配，关闭面板或切换模式后仍可复制最近的打开与应用诊断。
- 修复文件右键菜单将页内焦点切换误判为窗口失焦而立即关闭的问题。
- 修复宿主设置页及 Aether 或宿主弹窗打开时背景微光消失的问题。微光继续避让侧栏，字符波纹仅在可交互的主页或对话页启用。

- 对话右键菜单兼容缺少标准会话标记的桌面布局、同源 iframe、带行号范围和状态徽标的文件行与工具卡片。右键按下时跳过字符波纹。

- 修复单次聊天/单轮遥测数据丢失与 DOM 锚点匹配缺陷（M5.2）：
  - 重构 `src/core/conversation-db.ts` 与 `src/core/transcript-parser.ts` 的 `fuseDatabase()`：修复 `transcript.jsonl` 存在但每轮 Token 为 0 时直接丢弃 `.pb` 会话库真实单轮统计的 Bug，改为按 `stepIndex` 区间与轮次序深度融合 `.pb` 权威 Token、缓存命中率、实际返回模型、TTFT 与脱敏工具调用明细，并兼容多 generation 单轮聚合与纯 `.pb` / 纯 JSONL 降级；
  - 加固 `src/injected/selectors.ts` 与 `src/injected/telemetry-ui.ts` 的助手回复锚点探测与轮次映射（优先 `stepIndex` / React Fiber → `turnIndex` → 排除流式与纯思考块后的稳定对齐，忽略插件自身 `aria-busy` 加载态且不监听高频 `characterData`），避免新增流式回复或局部折叠导致整页底栏隐藏；
  - `src/sidecar/main.ts` 的 `telemetryEnabled` 判定同步纳入 `telemetry.showTurnTiming`。
- 修复热重载全链路 5 项根因：
  - `scripts/build.mjs` 改为 `esbuild` `write: false` + `onEnd` 临时文件原子替换（内容未变时跳过写入，消除半写/空包竞态），并在 `--watch` 模式输出带时间戳的分类重建日志；
  - `scripts/install.mjs` 与 `scripts/dev.mjs` 在覆盖安装或切换软链后校验 `sidecar.pid` 进程身份并向旧 Sidecar 发送 `SIGTERM` 触发宿主自动重启拉起新版（防误杀无关进程）；
  - `src/core/atomic-fs.ts` 升级 `watchFile`，新增瞬态读错退避重试与父目录 `dev/ino` 周期校验，父目录被整目录替换后自动重建原生 watcher；
  - `src/sidecar/main.ts` 在自身入口变更自重启时置位抑制并发渲染端重注入，并附带 `1500ms` 强制退出兜底定时器，且在维护 RPC 响应送达后再执行清理/重启；
  - `src/core/config-store.ts` 与 `src/core/assets-store.ts` 在运行期遇坏 JSON 或非原子写瞬态故障时重试并保留内存中的 `lastGood` 配置（不再闪回默认），且对符号链接资产返回明确 `symlink` 状态反馈；
  - `src/cdp/target-fsm.ts` 修复 `Page.loadEventFired` 早于 `Runtime.executionContextCreated` 到达时的竞态，改为等待主 frame 默认上下文到达后立即注入（附 `3000ms` 超时兜底），避免窗口重载时误断连。

### 文档

- 新增 [docs/m5-plan.md](docs/m5-plan.md)（M5 详细执行计划），拆解 M5.1–M5.6 六个独立切片（全链路热重载重构、单次聊天遥测修复与自定义、侧栏与聊天工作流增强、2D 模型选择器与独立思考强度滑块、阻尼平滑光标、桌宠 2.0），并同步更新 [docs/roadmap.md](docs/roadmap.md) 与 [AGENTS.md](AGENTS.md) 索引。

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
