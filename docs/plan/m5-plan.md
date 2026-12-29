# M5 详细执行计划（m5-plan.md）

本文档为 `agy-aether` **M5 阶段（全链路热重载重构、单次聊天遥测修复与深度自定义、聊天与侧栏工作流增强、模型选择器升级、阻尼平滑光标、桌宠 2.0）** 的产品与技术执行计划书。

本文档供后续执行代理（主代理 / 外部子智能体 / `codex-delegation` 隔离 worktree）逐切片独立实施与验收，遵循 [AGENTS.md](../AGENTS.md)、[docs/spec.md](spec.md)、[docs/architecture.md](architecture.md) 与 [.agents/skills/aether-ui-standards/SKILL.md](../.agents/skills/aether-ui-standards/SKILL.md) 的全部架构、合规与 UI 红线。

---

## 1. 产品背景与已对齐核心决策

基于用户在 `agy-powertools` 与 `obsidian-prism` 上的高频使用习惯及 `agy-aether` 现状盘点，M5 聚焦三大主线：

1. **补齐关键能力缺口**：热重载断层、单次聊天/单轮遥测修复与三位一体呈现、Powertools 高频聊天与侧栏增强（6 项）、2D 卡片 + 独立思考强度滑动条的模型选择器、阻尼弹簧平滑光标、MIT 合规且可扩展的桌宠 2.0。
2. **全面提升用户自定义能力**：侧栏项目默认展示会话数、剩余额度阈值与明暗配色、遥测细粒度字段/计数单位/配色风格、气泡/流光/光标外观微调。
3. **恪守核心边界**：继续保持 `dependencies: {}` 零运行时第三方依赖、保留 Antigravity 原生明/暗色主题底座、**严禁复制任何 GPL-3.0 源码或未授权美术资源**、空闲与失焦严格 **0 FPS** 静止、所有新增模块支持单开关关闭且零 DOM/样式/监听器残留。

### 1.1 决策总览矩阵

| 切片     | 模块名称                               | 目标分支                     | 核心交付摘要                                                                                                                                         |
| :------- | :------------------------------------- | :--------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M5.1** | 全链路热重载重构与开发/更新无缝闭环    | `fix/m5-1-hot-reload`        | 原子写出构建产物、`install:local` 优雅接管并重启旧 Sidecar、Sidecar 强退兜底、用户资产容错热更、MCP 变更自退出、窗口重载防闪断、一键重载按钮         |
| **M5.2** | 单次聊天遥测修复、三位一体与深度自定义 | `feat/m5-2-telemetry-custom` | 修复 `.pb` 与 `transcript.jsonl` 融合丢弃单轮数据 Bug 与 DOM 锚点匹配；回复顶部耗时与工具明细 + 底栏自定义字段 + 仪表盘汇总；额度阈值与色阶自定义    |
| **M5.3** | 侧栏与聊天工作流增强及外观微调         | `feat/m5-3-chat-workflow`    | 项目默认展示会话数、左侧轮次目录圆点、标题栏 `(N)` 未读提醒、侧栏隐藏原生转圈、右侧纯列表任务进度、文件右键「打开方式 >/复制路径/导出 MD」、外观微调 |
| **M5.4** | 模型选择器体验升级                     | `feat/m5-4-model-picker`     | 2D 家族分组卡片面板（直显配额色阶、键盘搜索与方向键导航）+ **独立于模型选择的思考强度档位滑动条**，异常自动回退宿主原生下拉框                        |
| **M5.5** | 阻尼弹簧平滑光标（Smooth Caret）       | `feat/m5-5-smooth-caret`     | 覆盖主聊天输入框与原位消息编辑框，支持弹簧滑移、可选微光拖尾与宽度/阻尼自定义；中文 IME 组合输入自动退让；静止/失焦 0 FPS 停帧                       |
| **M5.6** | 桌宠 2.0（MIT 精灵扩展 + 本地热加载）  | `feat/m5-6-mascot-v2`        | 引入 MIT 开源精灵体系（扩至 10+ 高质感角色并附许可声明）+ `mascots/` 本地自定义精灵包热加载 + 自主巡逻/打盹/点击安抚/双击抛球互动                    |

### 1.2 明确不纳入 M5 的范围（保持轻量化）

- 不做配置 JSON 导入/导出、WebDAV 同步、多账号切换、免 TUN 代理、多日账单汇率大盘。
- 不做 3D 任务进度粒子球（右侧任务进度明确采用纯文字清单 + 轻量进度条）。
- 不做 macOS 动画帧率上限控制与多套内置整页 CSS 主题预设。
- 不做思维过程翻译、标题自动翻译、Prompt 增强、Office/HTML 离线预览。

---

## 2. 跨模块配置契约与架构约束

### 2.1 `src/shared/config.ts` 新增配置字段（严格向后兼容）

所有新增字段均须在 `DEFAULT_CONFIG` 提供安全默认值，并在 `sanitizeConfig()` 中做强类型校验与边界钳制，旧版 `config.json` 读取时无缝补齐、绝不破坏既有用户偏好：

```ts
// 1. 界面与外观微调（挂在顶层或 appearance / effects 下）
userBubblePreset: 'accent' | 'slate' | 'ocean' | 'sage' | 'sand' | 'plum' | 'custom'; // 默认 'accent'
userBubbleColor: string; // 默认 '#6482F6'（HEX #RRGGBB 校验）
userBubbleStrength: number; // 10..60，默认 20（%）

// 2. 侧栏与工作流增强（workflow.*）
workflow: {
  projectPartitions: boolean;
  branchSession: boolean;
  messageEdit: boolean;
  sidebarProjectLimit: number; // 0=宿主默认, 1..10=指定条数, -1=全部展开；默认 0
  turnOutline: boolean; // 左侧常驻轮次目录圆点；默认 true
  taskbarUnreadBadge: boolean; // 后台会话完成窗口标题 (N) 未读提醒；默认 true
  taskProgressPanel: boolean; // 右侧纯列表任务进度条与步骤清单；默认 true
  fileContextMenu: boolean; // 文件右键「打开方式 >」/ 复制路径 / 导出 Markdown；默认 true
  modelPickerEnhanced: boolean; // 2D 卡片 + 独立思考强度滑动条；默认 true
}

// 3. 遥测与自定义色阶（telemetry.*）
telemetry: {
  enabled: boolean;
  showQuota5h: boolean;
  showQuotaWeekly: boolean;
  showSpeed: boolean;
  showCacheHit: boolean;
  showContext: boolean;
  showTurnFooter: boolean;
  // 新增：
  showTurnTiming: boolean; // 回复顶部耗时与可展开工具明细；默认 true
  turnFooterFields: {
    // 每轮底栏独立展示字段开关
    tokens: boolean; // 默认 true
    cacheHit: boolean; // 默认 true
    duration: boolean; // 默认 true
    model: boolean; // 默认 true
    subagent: boolean; // 默认 true
  }
  tokenUnit: 'compact' | 'zh'; // 'compact'(K/M/B) | 'zh'(万/亿)；默认 'compact'
  indicatorTone: 'semantic' | 'muted'; // 聊天栏指标色阶：语义彩色 | 静谧灰；默认 'semantic'
  quotaThresholds: {
    // 剩余比例降序阈值（0..100 整数，严格校验 critical < warning < healthy）
    healthy: number; // 默认 75（>=75% 健康）
    warning: number; // 默认 35（<35% 预警）
    critical: number; // 默认 15（<=15% 告急）
  }
  quotaColors: {
    // 留空字符串表示跟随默认 light-dark 语义色，填写 #RRGGBB 覆盖
    healthy: string; // 默认 ''
    normal: string; // 默认 ''
    warning: string; // 默认 ''
    critical: string; // 默认 ''
  }
}

// 4. 光影、流光与平滑光标（effects.*）
effects: {
  // 既有字段保留...
  composerGlowThickness: number; // 1..3（px，步进 0.5）；默认 1.5
  sidebarGlowColor: 'sync' | ComposerGlowStyle; // 默认 'sync'（跟随输入框流光）
  sidebarGlowSpeed: number; // 0.25..2.0；默认 1
  sidebarHideNativeSpinner: boolean; // 侧栏流光开启时隐藏宿主原生转圈；默认 true
  smoothCaret: boolean; // 阻尼弹簧平滑光标；默认 true
  smoothCaretWidth: number; // 1.5..4（px）；默认 2
  smoothCaretDamping: number; // 0.5..2.0（动画手感倍率）；默认 1
  smoothCaretTrail: boolean; // 可选微光拖尾；默认 true
  smoothCaretColor: string; // '' 跟随主题前景/强调色，或 #RRGGBB；默认 ''
}

// 5. 桌宠 2.0（mascot.*）
mascot: {
  mode: 'off' | 'single' | 'dual';
  primary: string; // 内置 ID（10+ 角色）或 'custom:<packId>'；兼容旧 4 角色
  secondary: string;
  interactive: boolean;
  patrol: boolean; // 输入框上方自主巡逻漫步（关闭则保持定点停驻）；默认 true
  scale: 'auto' | 'compact' | 'normal'; // 精灵尺寸档位；默认 'auto'
}
```

### 2.2 架构分层与红线要求

- **单向依赖红线**：`src/shared/`（纯类型与纯函数，零 Node/DOM）→ `src/core/`（本地数据/文件/解析）→ `src/cdp/`、`src/injected/`（仅浏览器原生 API）、`src/mcp/` → `src/sidecar/`（总装配）。
- **UI 规范红线**：所有新 UI 严格遵循 [.agents/skills/aether-ui-standards/SKILL.md](../.agents/skills/aether-ui-standards/SKILL.md)，零 `innerHTML`、全量复用 `src/injected/ui-kit.ts` 五态控件与五类浮层原语（`Tooltip`/`Toast`/`Alert`/`Modal`/`PopConfirm`）、统一挂载 `data-aether-ui="..."` 标记并被所有 `MutationObserver` 忽略。
- **0-FPS 空闲红线**：平滑光标、桌宠巡逻/抛球、侧栏与输入框流光在静止、窗口失焦、`document.hidden` 或 `prefers-reduced-motion: reduce` 时必须停止 `rAF`/定时器，归零至 0 FPS。
- **许可证合规红线**：仅允许引入 MIT / Apache-2.0 / CC0 开源桌宠精灵资产，并在仓库根目录新增 `THIRD_PARTY_LICENSES.md` 标明来源与版权声明；严禁复制 `obsidian-prism`（GPL-3.0）任何源码或美术资产。

---

## 3. 分切片执行计划

---

### 切片 M5.1：全链路热重载重构与开发/更新无缝闭环

- **目标分支**：`fix/m5-1-hot-reload`
- **待解决的 5 个已定位根因**：
  1. `scripts/install.mjs` 采用整目录 `renameSync` + `rmSync` 替换 `~/.gemini/config/plugins/agy-aether`，导致运行中 Sidecar 的 `fs.watch(dirname(selfFile))` 永久卡死在已删除旧目录的 inode 上，不会热更也不重启。
  2. `scripts/build.mjs` 的 `esbuild --watch` 采用原位截断写出，与 `watchFile` 100ms 防抖发生竞态，偶发 `Empty injected bundle` 异常被静默吞掉导致漏热更。
  3. `src/sidecar/main.ts` 检测到 `main.mjs` 哈希变化后仅调用 `stop()`，缺少强制 `process.exit(0)` 兜底；且 `main.mjs` 与 `bundle.js` 同步变更时存在并发重注入与自重启竞争。
  4. `src/core/config-store.ts` 在外部编辑器短暂半写或 JSON 语法错误时直接回退返回 `DEFAULT_CONFIG` 并广播给所有窗口，导致用户配置瞬间闪回默认。
  5. `src/mcp/server.ts` 无变更自退出机制；`src/cdp/target-fsm.ts` 在宿主页面 `Cmd+R` 重载时若 `Page.loadEventFired` 早于 `Runtime.executionContextCreated` 到达会直接报错断连并等待 1.5s 轮询重连。

- **新增 / 修改文件与核心方案**：
  - `scripts/build.mjs`：
    - 为 `esbuild` 增加 `onEnd` 原子落盘插件（先输出至同目录 `.tmp.<pid>` 或 `write: false` 后统一 `atomicWrite` 替换 `dist/sidecar/main.mjs`、`dist/injected/bundle.js`、`dist/mcp/*.mjs`），彻底消除半写与截断竞态。
    - `--watch` 模式打印清晰带时间戳的重构日志（区分渲染端热更与 Sidecar 重启）。
  - `scripts/install.mjs` & `scripts/dev.mjs`：
    - `install(dev)` 完成目录替换或软链切换后，检查 `~/.gemini/antigravity/sidecar_data/agy-aether/sidecar.pid`：若存在存活的旧 Sidecar 进程（通过与 `atomic-fs.ts` 相同的 `isSidecar` 校验防误杀），向其发送 `SIGTERM` 触发优雅退出；Antigravity 宿主侧按 `sidecar.json` 的 `"restart_policy": "always"` 自动从新目录/新软链拉起新版 Sidecar。
    - `dev.mjs` 先执行 `install(true)` 建立软链并重启旧非软链 Sidecar，再启动 `build.mjs --watch`，确保首次进入 dev 模式立即生效。
  - `src/core/atomic-fs.ts`：
    - `watchFile` 升级：在目录 `fs.watch` 基础上，增加针对**父级路径/inode 漂移或文件短暂空读**的重试退避（如 50ms / 150ms / 300ms 三次重试）与可选周期性低频 stat 校验（如每 3s 检查目标绝对路径的 `dev/ino/mtimeMs`，检测到目录整体替换自动重建 watcher）。
  - `src/sidecar/main.ts`：
    - 自重启防竞争：检测到 `selfFile` 哈希变化时立即置位 `restarting = true`，抑制同期 `bundleFile` 变更触发的冗余重注入；调用 `stop()` 后附带 1500ms 兜底定时器强制 `process.exit(0)`，保证宿主可靠拉起新进程。
    - 新增 RPC：`runtime:reloadRenderer`（立即重读 `bundle.js` 并在全部活跃窗口强制执行清理 + 重新注入）与 `runtime:restartSidecar`（执行优雅退出以触发宿主拉起新 Sidecar）。
  - `src/core/config-store.ts` & `src/core/assets-store.ts`：
    - `config-store.ts` 外部文件监听读取失败（JSON 语法错/短暂空文件/权限抖动）时，**严格保留内存中的 `lastGood` 配置**，绝不回退覆盖为 `DEFAULT_CONFIG` 广播，改为记录诊断日志并通过 PushEvent `runtime:notice` 向渲染端弹出轻量 `Toast` 警告（如「`config.json` 格式有误，已保留当前生效配置」）。
    - `assets-store.ts` 读取失败增加短重试（3 次 × 40ms），防编辑器非原子写入瞬态失败；在保持安全边界的前提下，当文件为常规软链时提供明确状态反馈而非静默忽略。
  - `src/cdp/target-fsm.ts`：
    - 修复 `Page.loadEventFired` 与 `Runtime.executionContextCreated` 乱序竞态：若 `inject(true)` 发现主 frame 的 `executionContextId` 尚未到达，标记 `pendingInject = true`，待对应 `Runtime.executionContextCreated` 事件到达时立刻触发注入（设 3s 超时兜底），不再直接抛错断连 CDP。
  - `src/mcp/server.ts`：
    - 监听自身入口文件 `dist/mcp/server.mjs` 哈希变更：当无活跃运行中的子智能体 Worker 时主动优雅退出（由宿主 MCP 客户端按需重新拉起新版）；若有运行中 Worker，标记 `restartPending` 并在最后一个 Worker 结束后退出，不中断正在执行的子任务。
  - `src/injected/settings-modal.ts` & `src/shared/protocol.ts`：
    - 在「系统与启动」设置页新增**「热重载与维护」**卡片：显示当前运行模式（`dev` 软链 / `installed` 正式目录）、当前已注入 Bundle 哈希短码（前 8 位），提供**「重新加载前端注入」**与**「重启 Sidecar 服务」**两个五态异步按钮（带 `Toast` 结果反馈）。

- **核心边界与单测矩阵（`tests/`）**：
  - `tests/hot-reload.test.ts`（新增）：
    - 模拟目录整体 `rename` + `rm` 替换后 `watchFile` 仍能感知新路径变更；
    - 模拟构建产物先空后写的重试容错，不丢热更；
    - `config-store` 遇损坏 JSON 保持 `lastGood` 不广播默认配置；
    - `target-fsm` 模拟 `Page.loadEventFired` 早于 `executionContextCreated` 到达时不误断连且上下文到达后立即完成注入；
    - `sidecar` 变更自重启抑制并发 bundle 注入并触发退出回调；
    - `mcp/server` 变更时在空闲立即退出、有活跃 Worker 时延迟至完成后退出。
  - `tests/cli.test.ts`：验证 `install.mjs` 覆盖安装与 `dev.mjs` 切换软链时能正确识别并优雅通知旧 Sidecar PID。

---

### 切片 M5.2：单次聊天遥测修复、三位一体展示与配额/指标深度自定义

- **目标分支**：`feat/m5-2-telemetry-custom`
- **根因修复（P0 前置）**：
  - [src/core/transcript-parser.ts](../src/core/transcript-parser.ts) `fuseDatabase()` 存在严重 Bug：当 `transcript.jsonl` 存在且解析出 `turns`（即便每轮 `inputTokens/cacheReadTokens/outputTokens` 全为 `0`），第 547 行 `transcript?.turns.length ? transcript.turns : databaseTurns` 会直接丢弃 `.pb` 会话库里真实的单轮 token 与缓存命中统计。
  - 修复策略：改为**按 `stepIndex` / 轮次序深度融合（Merge）**而非二选一——Token 明细（`inputTokens`、`cacheReadTokens`、`outputTokens`、`cacheHitRate`）、实际返回模型（`model`）、`ttftMs` 与工具调用记录优先取自 `.pb` 数据库非零权威数据，起止时间戳与缺失字段由 `transcript.jsonl` 补全；并按单轮维度提取该轮工具调用清单（工具名、状态、耗时、简要参数摘要）供前端点击展开。
  - [src/injected/selectors.ts](../src/injected/selectors.ts) 与 [src/injected/telemetry-ui.ts](../src/injected/telemetry-ui.ts)：加固助手回复 DOM 锚点与轮次映射逻辑（优先 `stepIndex` 属性 → 轮次序号属性 → 排除流式占位/思考块后的稳定顺序对齐），避免新增消息或部分折叠导致整页底栏全部隐藏。

- **三位一体展示与自定义能力**：
  1. **回复顶部耗时与工具明细（`telemetry.showTurnTiming`）**：
     - 在每轮助手回复顶部轻量嵌入单行耗时徽标（如 `用时 12.4s · 4 次工具调用 ▸`），点击平滑展开/收起该轮工具调用清单（展示工具名称、执行状态、单次耗时；保护原生思考块与代码块不受干扰）。
  2. **每轮回复底部精简指标条（`telemetry.showTurnFooter` + `telemetry.turnFooterFields`）**：
     - 展示本轮真实数据，按用户勾选的 `turnFooterFields` 实时拼接：`tokens`（如 `1.8万 Token` / `18.2K Token`）、`cacheHit`（如 `缓存 86%`）、`duration`（`12.4s`）、`model`（实际返回模型简称）、`subagent`（子智能体汇总消耗）。
     - 悬停 `Tooltip` 展示完整四项明细（新输入 / 缓存读取 / 输出 / 合计 + TTFT + 工具次数）。
  3. **聊天栏与仪表盘浮窗升级**：
     - 支持 `telemetry.tokenUnit`（`compact`: `K / M / B` vs `zh`: `万 / 亿`）全局统一应用于聊天栏、每轮底栏与仪表盘浮窗。
     - 支持 `telemetry.indicatorTone`（`semantic`: 语义彩色 vs `muted`: 静谧灰，配额告急态除外或可全静谧）。
     - **剩余额度阈值与颜色自定义**：
       - 替换 `telemetry-ui.ts` 中写死的 `quotaTone()`（`15% / 35% / 75%`）与固定色值；
       - 读取 `telemetry.quotaThresholds`（`healthy / warning / critical` 三个百分比阈值，UI 保证递减合法性）与 `telemetry.quotaColors`（4 档留空跟随主题语义色，或用户自定义 HEX 色值，各配额展示位置直接共用原色）；
       - 该配额色阶同时复用于聊天栏直显、仪表盘进度条以及 M5.4 模型选择器卡片的配额徽标。
       - 设置卡片同步预览四档区间、聊天栏数字和仪表盘进度条。清空颜色后色块显示默认主题色，也可点击色块取色或直接填写 HEX。点击保存后应用阈值与配色。
       - 每轮底栏以 12px、400 字重与宿主时间戳对齐。
     - 仪表盘「速率与会话用量」卡片补齐当前会话各轮汇总与实际模型标注。

- **新增 / 修改文件**：
  - `src/shared/telemetry.ts`：扩展 `TurnMetrics`（新增 `model?: string | null`、`ttftMs?: number | null`、`tools?: TurnToolCall[]`），新增 `formatTokens(value, unit)` 支持 `'compact' | 'zh'`，新增纯函数 `resolveQuotaTone(fraction, thresholds)` 与 `resolveQuotaColorMap(colors)`。
  - `src/shared/config.ts`：新增 M5.2 全部 `telemetry.*` 字段与校验逻辑（严格校验 `critical < warning < healthy`）。
  - `src/core/conversation-db.ts` & `src/core/transcript-parser.ts`：提取每轮模型与工具调用明细，重构 `fuseDatabase()` 按轮次合并 `.pb` 与 `transcript.jsonl`。
  - `src/injected/telemetry-ui.ts` & `src/injected/selectors.ts`：实现回复顶部耗时 + 可展开工具明细、可自定义字段的每轮底栏、计数单位、语义/静谧风格、自定义配额阈值与颜色注入。
  - `src/injected/settings-modal.ts`：「遥测与仪表盘」设置页新增每轮顶部耗时开关、每轮底栏字段复选组、计数单位分段器、指标风格分段器、剩余额度阈值与自定义色卡设置区（附「恢复默认配色与阈值」快捷按钮）。

- **核心边界与单测矩阵（`tests/`）**：
  - `tests/transcript-parser.test.ts`：覆盖 `transcript.jsonl` 存在但 token 为 0 时正确融合 `.pb` 真实每轮 token、缓存命中率、模型与工具明细；覆盖纯 `.pb` 与纯 JSONL 降级。
  - `tests/telemetry.test.ts`：覆盖 `zh`（万/亿）与 `compact`（K/M/B）格式化边界、自定义阈值校验（非法乱序自动纠正）、自定义配色回退默认色。
  - `tests/telemetry-ui.test.ts`：覆盖回复顶部耗时与工具折叠展开、每轮底栏字段开关实时增删、配额色阶随阈值和自定义颜色变化、`unmount()` 零残留。

---

### 切片 M5.3：侧栏与聊天工作流增强及外观微调

- **目标分支**：`feat/m5-3-chat-workflow`
- **功能拆解（全部对应用户确认的 Powertools 6 项高频能力 + 自定义微调）**：
  1. **侧栏项目默认展示会话数（`workflow.sidebarProjectLimit`）**：
     - 选项：`宿主默认 (0)` / `1`–`10` / `全部展开 (-1)`。
     - 指定条数时，在侧栏每个项目的最后一条可见会话下方放置单一展开/收起按钮，隐藏宿主的同类按钮。展开时请求宿主显示其余会话，收起时恢复设定条数。若宿主初始显示的会话少于设定条数，则自动请求展开一次，再按设定条数显示。选择「宿主默认」时恢复原生交互。窗口化虚拟列表仅在 `partitions-ui.ts` 将其转为正常文档流后应用指定条数。
  2. **多轮对话左侧常驻轮次目录（`workflow.turnOutline`）**：
     - 在多轮对话（≥2 轮）左侧边缘挂载极简非侵入圆点/微刻度导航轨（`data-aether-ui="turn-outline"`），当前视口所在轮次高亮；悬浮节点展示该轮用户问题截断摘要（纯文本 `Tooltip`），点击平滑滚动定位到对应轮次；自动响应分支/原位编辑/删除导致的轮次变动，窄窗自动避让或微缩。
  3. **后台会话完成窗口标题 `(N)` 未读提醒（`workflow.taskbarUnreadBadge`）**：
     - 复用 `activity-signal.ts` 与侧栏运行状态探测：当非当前活跃会话（或窗口失焦/隐藏时的当前会话）从运行态转为完成态时累加未读计数并在 `document.title` 前缀追加 `(N) `；用户切回对应会话或窗口重新聚焦阅读后自动清零并精准还原原始 `document.title`（卸载或关闭开关时无痕还原）。
  4. **侧栏流光隐藏宿主原生转圈图标（`effects.sidebarHideNativeSpinner`）**：
     - 在 `working-glow.ts` 中，当侧栏流光激活且该开关开启时，对标记了 `data-aether-sidebar-glow` 的侧栏行通过作用域 CSS 隐藏宿主原生加载旋转器，保留等待审批/错误等非加载图标；关闭流光或关闭该开关立即恢复原生图标。
  5. **右侧纯列表任务进度条与步骤清单（`workflow.taskProgressPanel`）**：
     - 不含 3D 粒子球，保持极简低开销：在对话侧边概览区（或可收起浮动小卡，遵循宿主原生布局不新增 Aux Pane）展示当前会话的步骤进度条（已完成 / 总步骤）与轻量任务清单（复用当前会话工具/步骤解析结果），空闲自动收起或低调展示，失焦不轮询。
  6. **文件右键「打开方式 >」/ 复制路径 / 导出 Markdown（`workflow.fileContextMenu`）**：
     - 监听聊天消息、工具卡片与代码引用中文件路径节点的上下文菜单，向原生/自建右键菜单追加：
       - **复制绝对路径 / 复制相对路径**；
       - **在 Finder 中显示** / **用默认编辑器打开**（复用 Sidecar `assets:openPath` 安全路径白名单校验，支持跳转行号如 VS Code / Cursor `code -g path:line`，探测本机已安装常用编辑器）；
       - **导出当前对话为 Markdown**：在对话操作入口/快捷菜单提供一键导出，由 Sidecar 从本地会话记录安全拼装干净 Markdown（含用户提问与助手正文，可选不含敏感工具环境变量）并唤起保存或写入下载目录 + `Toast` 提示文件路径。
  7. **外观微调参数落地**：
     - **用户消息气泡着色**：`style-engine.ts` 支持 6 套内置柔和预设（`accent`/`slate`/`ocean`/`sage`/`sand`/`plum`）+ `custom` 自定义色 + `userBubbleStrength`（10%–60%）混合强度，明/暗双主题均保持正文对比度。
     - **工作流光微调**：`working-glow.ts` 支持输入框流光边框粗细 `composerGlowThickness`（1–3px）、侧栏流光独立配色 `sidebarGlowColor`（`sync` 跟随输入框或独立选 6 套配色）与速度 `sidebarGlowSpeed`（0.25x–2.0x）。

- **新增 / 修改文件**：
  - `src/shared/config.ts`、`src/shared/protocol.ts`：新增 M5.3 配置与 Sidecar RPC（`workspace:detectEditors`、`workspace:openFile`、`conversation:exportMarkdown`）。
  - `src/core/workspace-actions.ts`（新增）：macOS 本机编辑器探测（VS Code / Cursor / Zed / Antigravity / 系统默认）、路径安全校验（防命令注入，仅 `execFile` 传参）、对话 Markdown 导出器。
  - `src/injected/sidebar-enhancements.ts`（新增，`RendererModule`）：负责 `sidebarProjectLimit`（项目默认显示条数）与 `taskbarUnreadBadge`（窗口标题未读数）。
  - `src/injected/turn-outline.ts`（新增，`RendererModule`）：左侧常驻轮次目录圆点与跳转。
  - `src/injected/task-progress.ts`（新增，`RendererModule`）：右侧纯列表任务进度条与步骤清单。
  - `src/injected/file-context-menu.ts`（新增，`RendererModule`）：文件右键菜单扩展与导出 Markdown 入口。
  - `src/injected/style-engine.ts`、`src/injected/working-glow.ts`、`src/injected/settings-modal.ts`、`src/injected/index.ts`、`src/sidecar/main.ts`：接入微调参数、模块注册与设置页控件。

- **核心边界与单测矩阵（`tests/`）**：
  - `tests/sidebar-enhancements.test.ts`：项目条数限制 `0 / 4 / -1`、与手动展开兼容、未读 `(N)` 标题前缀累加与精准还原。
  - `tests/turn-outline.test.ts`：多轮圆点同步、点击定位、编辑/分支后不产生错位与残留。
  - `tests/task-progress.test.ts`：纯列表进度条百分比计算、运行态与空闲态切换、零 3D/WebGL 开销。
  - `tests/workspace-actions.test.ts`：路径合法性校验（拒绝控制字符/非法参数）、行号参数拼接、Markdown 导出格式正确性。
  - `tests/working-glow.test.ts` & `tests/style-engine.test.ts`：覆盖气泡预设/强度、流光粗细/侧栏独立配色与速度、隐藏原生转圈开关。

---

### 切片 M5.4：模型选择器体验升级（2D 家族分组卡片 + 独立思考强度滑动条）

- **目标分支**：`feat/m5-4-model-picker`
- **产品交互设计**：
  1. **入口与安全降级**：
     - 复用 Antigravity 输入框下方的原生模型触发按钮（`workflow.modelPickerEnhanced: true` 时拦截点击或接管展开层，同时保留 `Shift+Click` 或面板底部「原生菜单」按钮一键回退宿主原生下拉框；若探测不到原生模型列表，立即静默放行原事件，绝不阻断用户切模型）。
  2. **2D 家族分组卡片矩阵**：
     - 居中或锚定于输入框上方展开柔和毛玻璃 2D 分组面板（遵循 `ui-kit.ts` 卡片视觉语言与 `light-dark()` 双主题）：
       - 顶部提供轻量**即时搜索过滤框**（自动聚焦，支持按模型名/别名/家族模糊过滤，如输 `sonnet`、`4`、`pro`）。
       - 主体按**模型家族分列**（如 `Gemini` / `Claude` / `GPT` / `其他`），每个模型为简洁信息卡片，展示：模型名称、能力标签（如高推理/极速/长上下文）、**直显该模型所属分组的剩余配额百分比与微进度条**（自动复用 M5.2 自定义配额阈值与颜色）。
       - 支持全键盘导航：方向键在列/行间移动、`Enter` 确认切换、`Esc` 关闭并把焦点安全还回触发按钮。
  3. **独立思考强度档位滑动条（核心解耦设计）**：
     - 面板底部固定独立区块 **「思考强度 / 推理档位」**，放置带分段刻度标签的自定义滑动条（如 `自动 / 关闭 / Low / Medium / High / Max`，动态匹配当前所选模型实际可用档位，不可用档位明确灰显/跳过）。
     - **与模型选择完全解耦**：
       - 点击模型卡片时只切换基础模型，保留用户当前设定的思考强度偏好（若新模型无该档位则自动就近映射并给出轻量提示）；
       - 拖动或点击思考强度滑动条时，自动映射并同步写入宿主模型/思考级别状态（将宿主原本平铺的 `Model (Low)` / `Model (High)` 变体或独立 effort 控件聚合抽象为「基础模型 × 思考档位」二维矩阵）；
       - 在触发按钮旁以轻量微标显示当前生效的思考档位，无需二次点开即可一眼确认。

- **新增 / 修改文件**：
  - `src/shared/model-picker.ts`（新增，纯函数）：模型名称归类解析（拆分基础模型名、家族归属、变体/思考档位归一化）、思考档位就近映射算法、模糊搜索排序算法、模型到配额分组的匹配函数。
  - `src/injected/selectors.ts`：补充宿主原生模型选择器触发器、原生选项列表与思考级别控件的语义优先选择器探测。
  - `src/injected/model-picker.ts`（新增，`RendererModule`）：2D 家族分组卡片面板、独立思考强度滑动条、键盘导航、与宿主模型状态双向同步及降级放行机制。
  - `src/injected/index.ts`、`src/injected/settings-modal.ts`：注册模块并在「工作流与分组」设置页增加「增强模型选择器（2D 分组卡片 + 思考强度滑块）」开关。

- **核心边界与单测矩阵（`tests/`）**：
  - `tests/model-picker.test.ts`：
    - 覆盖原生平铺变体（如 `Gemini 3 Pro (Low/High)`、`Claude Sonnet 4.6 (Thinking)`）自动去重聚合为基础模型 + 思考档位；
    - 覆盖跨模型切换时思考档位记忆与就近降级映射；
    - 覆盖键盘搜索、方向键网格导航、`Enter` 提交、`Esc` 关闭还原焦点；
    - 覆盖宿主 DOM 未匹配时的安全放行降级与 `unmount()` 零残留。

---

### 切片 M5.5：阻尼弹簧平滑光标（Smooth Caret）

- **目标分支**：`feat/m5-5-smooth-caret`
- **产品交互与物理设计**：
  1. **覆盖范围**：同时覆盖主聊天输入框（`[data-testid='agent-input-box']` 内的 `contenteditable` / `textarea`）与原位消息编辑框（`[data-aether-ui='edit-inline'] > textarea`）。
  2. **弹簧物理与拖尾**：
     - 当输入框聚焦且存在折叠选区（`isCollapsed`）时，隐藏原生硬跳光标（`caret-color: transparent`），在输入框叠层内渲染自定义绝对定位光标（`data-aether-ui="smooth-caret"`，`pointer-events: none`）；
     - 采用**临界阻尼弹簧（Critically Damped Spring）**插值更新位置 `(x, y)` 与行高 `height`，位移瞬间叠加轻微拉伸形变（与速度成正比并设安全上限）及可选柔和微光拖尾（`effects.smoothCaretTrail`）；
     - 选中多字文本（非折叠选区）时自动隐藏自定义光标，保留原生高亮选区。
  3. **中文 IME 组合输入与多行滚动安全**：
     - 监听 `compositionstart` / `compositionend`：中文拼音/五笔等 IME 组合输入期间立即暂停自定义光标并恢复原生 `caret-color`，确保不与系统选词框打架或错位，组合结束后平滑接管；
     - 兼容 `textarea`（通过离屏镜像节点 `mirror div` 精确计算坐标，跟随 `scrollTop`/`scrollLeft` 裁剪）与 `contenteditable`（通过 `Range.getClientRects()` + 空行兜底锚点计算坐标）；
     - 监听输入框 `scroll` 与 `ResizeObserver`，防止滚动溢出输入框可视边界（应用 `clip-path` 或容器裁切）。
  4. **0-FPS 性能红线与自定义参数**：
     - 仅在光标位置变化后启动 `rAF`，位置误差 `< 0.25px` 且速度收敛后立即停止 `rAF` 切入纯 CSS 呼吸闪烁（0 JS 每帧开销）；
     - 窗口失焦、`document.hidden`、`prefers-reduced-motion: reduce` 或关闭开关时立刻停止动画并 100% 恢复宿主原生 `caret-color`。
     - 在「光影与波纹」设置页提供开关及微调项：光标宽度（`1.5–4px`）、阻尼手感倍率（`0.5x–2.0x`）、微光拖尾开关、自定义颜色（留空跟随主题）。

- **新增 / 修改文件**：
  - `src/shared/caret-physics.ts`（新增，纯函数）：阻尼弹簧单步积分器 `stepSpringCaret()`、静止收敛判定 `isCaretSettled()`、拖尾拉伸系数计算。
  - `src/injected/smooth-caret.ts`（新增，`RendererModule`）：`contenteditable` / `textarea` 双引擎光标坐标探测、IME 退让保护、自定义光标与拖尾渲染、0-FPS 自动停帧。
  - `src/injected/index.ts`、`src/injected/settings-modal.ts`、`src/shared/config.ts`：注册模块与设置页控件。

- **核心边界与单测矩阵（`tests/`）**：
  - `tests/caret-physics.test.ts`：弹簧数值稳定性（大 `dt` 钳制防发散）、目标跳变平滑收敛与 0-FPS 停止判定。
  - `tests/smooth-caret.test.ts`：聚焦激活与失焦还原 `caret-color`、选区非折叠时隐藏、IME `compositionstart/end` 自动退让与恢复、`prefers-reduced-motion` 自动降级、`unmount()` 零残留。

---

### 切片 M5.6：桌宠 2.0（MIT 开源精灵扩展 + 本地精灵包热加载 + 自主互动）

- **目标分支**：`feat/m5-6-mascot-v2`
- **资产合规与角色扩充**：
  1. **内置 10+ 高质感像素角色（MIT 合规）**：
     - 保留并精修既有 4 个原创角色（螃蟹 `crab`、小猫 `cat`、小鲸鱼 `whale`、白龙 `dragon`）；
     - 参考并合规引入 **MIT 协议开源精灵资产**（对齐 `vscode-pets` 经典像素风格，如柴犬 `dog`、赤狐 `fox`、橡皮鸭 `duck`、鸡尾鹦鹉 `cockatiel`、绿史莱姆 `slime`、像素机器人 `clippy`/`bot`、小乌龟 `turtle` 等，扩充至 **10–12 个内置角色**），所有精灵打包为轻量内联像素数据或纯本地静态资产（零外部网络请求）；
     - 在仓库根目录新增 `THIRD_PARTY_LICENSES.md`，完整记录开源精灵资产的原始仓库、作者与 MIT 许可证文本。
  2. **本地自定义精灵包目录与热加载**：
     - 用户数据目录下新增 `~/.gemini/antigravity/sidecar_data/agy-aether/mascots/`；
     - 支持用户放入子目录或标准精灵包（`manifest.json` + PNG Sprite Sheet 或动画 GIF，单包大小上限 `2 MiB`、严格路径安全校验与扩展名白名单 `png/gif/webp`、`O_NOFOLLOW` 防路径穿越）；
     - `manifest.json` 契约简洁易写（支持两种模式：① Sprite Sheet 网格定义帧宽/帧高与各状态行号；② 按状态映射多张 GIF，缺失状态自动回退到 `idle`）；
     - Sidecar 监听 `mascots/` 目录变更（复用 M5.1 加固后的 watcher），通过 PushEvent `assets:mascotsUpdated` 热推给渲染端，新增或修改精灵包无需重启 Antigravity 立即出现在设置页下拉列表与舞台上。
  3. **行为状态机与互动升级**：
     - **自主巡逻漫步（`mascot.patrol`）**：在空闲或等待态下，桌宠可沿输入框顶部安全轨道自主慢速散步、随机驻足东张西望、自动翻转朝向（`scaleX(-1)`），避让边缘与双宠碰撞；关闭 `patrol` 则保持经典的拖拽定点停驻。
     - **更生动的对话联动与打盹**：空闲 45s 自动趴下打盹并浮现轻量 `zZ` 气泡；思考/工具运行/审批等待/完成庆祝/出错受惊均具备差异化动作与微气泡。
     - **丰富手动互动**：
       - 单击：开心弹跳 + 状态/安抚短微气泡（随机暖心短句或当前工作状态）；
       - 双击（巡逻开启时）或悬停快捷微动作：在输入框上方抛出一颗像素小球，桌宠追球接球后开心地顶回去（完成后自动清理小球节点并归零 `rAF`）；
       - 水平拖拽：随时抓起放到心仪位置；双宠模式下两只宠物相遇时触发轻量打招呼气泡，互不重叠。
     - **性能与无障碍红线**：窗口失焦、隐藏、`prefers-reduced-motion` 时立即暂停巡逻、抛球与帧定时器（0 FPS）；支持尺寸档位 `mascot.scale`（`auto` / `compact` / `normal`）。

- **新增 / 修改文件**：
  - `THIRD_PARTY_LICENSES.md`（新增）：MIT 开源像素精灵版权与许可声明。
  - `src/shared/mascot-sprites.ts` & `src/shared/mascot-pack.ts`（新增）：内置 10+ 角色定义、自定义精灵包 manifest Schema 校验、巡逻/抛球物理与双宠避让纯函数。
  - `src/core/mascots-store.ts`（新增）：扫描与监听 `dataDir/mascots/`，校验安全边界并编码为安全 data URL / 元数据供渲染端消费，提供打开 `mascots/` 目录的 `assets:open` 支持。
  - `src/injected/mascot-rig.ts` & `src/injected/mascot-canvas.ts`：支持 Canvas 像素点阵 + Sprite Sheet PNG + GIF 三种渲染管线，落地自主巡逻、抛球互动、双宠社交与 0-FPS 调度。
  - `src/injected/settings-modal.ts`、`src/sidecar/main.ts`、`src/shared/protocol.ts`：升级「像素桌宠」设置页（10+ 内置角色 + 已加载的本地自定义包分组选择、动态小画布预览、自主巡逻开关、尺寸档位、打开本地桌宠目录与查看精灵包格式说明）。

- **核心边界与单测矩阵（`tests/`）**：
  - `tests/mascots-store.test.ts`（新增）：有效 Sprite Sheet / GIF 包解析、越界大小/非法扩展名/路径穿越拒绝、新增/删除包实时触发热加载回调。
  - `tests/mascot-rig.test.ts`：10+ 内置角色与自定义包渲染切换、自主巡逻边界反弹与双宠避让、抛球物理完成自动停帧、关闭 `patrol` 回退定点拖拽、失焦/隐藏/`reduced-motion` 0 FPS 与 `unmount()` 零残留。

---

## 4. 实施顺序与协作建议（给执行 Agent）

建议按以下串行 + 可控并行顺序推进，每个切片在独立分支开发，合并至 `dev` 前必须通过全量门禁：

1. **第一阶段（地基优先，强前置）**：`M5.1`（热重载）→ `M5.2`（单次聊天遥测修复与自定义）
   - 先把开发与覆盖安装热重载修顺，后续 4 个 UI 密集切片的调试效率会直接翻倍；同时优先修复 `.pb` 遥测融合 Bug 并产出配额自定义色阶（供 M5.4 复用）。
2. **第二阶段（高频效率）**：`M5.3`（侧栏与聊天工作流增强）→ `M5.4`（模型选择器升级）
   - `M5.3` 补齐用户最常用的 6 项 Powertools 效率能力与外观微调；`M5.4` 复用 `M5.2` 配额色阶打造 2D 模型卡片与独立思考强度滑动条。
3. **第三阶段（质感打磨）**：`M5.5`（阻尼平滑光标）→ `M5.6`（桌宠 2.0）
   - 两个视觉与交互质感模块彼此完全解耦，验收重点放在中文 IME 兼容、0-FPS 空闲功耗与精灵包安全热加载。

---

## 5. 统一质量门禁与 macOS 实机验收清单

### 5.1 每个切片必过自动化门禁

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm test && pre-commit run --all-files
```

### 5.2 全量完成后 macOS 真机端到端验收

1. **热重载闭环验收（M5.1）**：
   - 在已打开 Antigravity 窗口的情况下直接执行 `pnpm run install:local`，不重启 Antigravity，确认旧 Sidecar 优雅退出、新版自动拉起并重新注入所有窗口；
   - 运行 `pnpm run dev` 修改一处渲染端文案保存，确认 1 秒内无感刷新且无空包报错；
   - 故意在 `config.json` 写入语法错误并保存，确认界面保留当前配置不回退默认并弹出 `Toast` 提示；
   - 点击设置页「重新加载前端注入」和「重启 Sidecar 服务」均流畅恢复；在 Antigravity 内按 `Cmd+R` 重载窗口，插件秒级无闪断重新挂载。
2. **单次聊天遥测与自定义验收（M5.2）**：
   - 对比真实长会话，确认每轮回复底部显示准确 Token / 缓存命中率 / 耗时 / 实际模型（不再为 0 或缺失），顶部点击耗时徽标可流畅展开该轮工具明细；
   - 在设置页逐一取消勾选底栏字段、切换 `万/亿` 与 `K/M`、切换静谧灰、修改剩余额度阈值与颜色，确认聊天栏、底栏与仪表盘实时联动。
3. **侧栏与聊天工作流验收（M5.3）**：
   - 将项目默认展示会话数设为 `4`，确认各项目默认收敛至 4 条且手动展开不受阻；
   - 多轮对话左侧显示轮次圆点且点击可精准跳转；后台会话跑完时窗口标题显示 `(1)`，切入阅读后清零；
   - 侧栏流光点亮时宿主原生转圈已隐藏；右侧纯列表任务进度条与步骤清单同步更新；
   - 右键对话中文件路径可用「打开方式 >」跳转指定编辑器并支持复制路径，导出 Markdown 内容完整清晰。
4. **模型选择器验收（M5.4）**：
   - 点击输入框模型按钮弹出 2D 家族分组卡片，每张卡片带剩余配额色阶，支持输入关键词过滤与方向键切换；
   - 拖动面板底部独立思考强度滑动条，切换模型后思考强度偏好得以保持或平滑对齐，且宿主实际发出的请求模型/档位吻合。
5. **平滑光标与桌宠 2.0 验收（M5.5 & M5.6）**：
   - 在主输入框与原位编辑框快速打字、方向键移动与鼠标点选，光标呈阻尼弹簧丝滑位移；切中文拼音输入法连续打字选词，无遮挡错位；
   - 桌宠可切换 10+ 内置角色；往 `sidecar_data/agy-aether/mascots/` 放入测试精灵包，无需重启立即可选；开启巡逻后桌宠在输入框上方自主散步、双击可抛球互动；
   - 窗口失焦或静置后，通过 DevTools Performance 面板验证平滑光标、桌宠与流光全部停止 `rAF` 归零至 0 FPS。
