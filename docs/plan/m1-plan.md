# M1 详细执行计划（m1-plan.md）

本文档细化 [roadmap.md](roadmap.md) 中 **M1（工程底座、CDP 注入引擎与基础界面定制）** 的架构契约、模块拆分、边界处理、测试矩阵与分切片实施顺序，供主代理审校与 `codex-delegation` 隔离 worktree 实施使用。

---

## 1. 已对齐的核心设计决策

| 维度                            | 锁定方案                                                                                                                                                                                                                                                                                                                                                                                                        |
| :------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **设置弹窗入口与结构**          | 窗口右上角标题栏注入轻量图标按钮 + 快捷键 `Cmd+Shift+,`（非 macOS 映射 `Ctrl+Shift+,`）唤起；左侧分类导航按里程碑渐进挂载，M1 仅展示已落地 4 组：**常规与汉化 / 字体与排版 / 自定义样式 / 系统与启动**（不展示“即将推出”空页）。                                                                                                                                                                                |
| **中 / 英 / 代码三分离字体**    | 聊天正文采用 `@font-face`（`src: local(...)`）+ `unicode-range` 精确分流（拉丁/数字/通用标点走 `fonts.latin`，CJK/全角标点走 `fonts.cjk`，避免混合英文字体误抢中文）；代码字体独立作用于 `pre, code, .monaco-editor` 且严格排除 `.xterm, .xterm *`，支持连字开关。字体列表优先走浏览器 `window.queryLocalFonts()`（含中文字体显示别名表），不可用时降级 Sidecar 枚举 macOS 系统字体，并始终支持手填。           |
| **简体中文适配**                | 内置 Antigravity 2.x 高频精确词典 + **动态正则模式翻译**（如 `N files changed`、`Nm ago`、`Step X of Y`）+ `custom-i18n.json` 热重载覆盖；严格跳过聊天正文 Markdown、代码块、文件路径、终端与可编辑输入框；切回 `native` 时基于原始文本 `WeakMap` 缓存无损还原。                                                                                                                                                |
| **紧凑排版与用户气泡**          | 单开关 `compactChat: boolean`（精调消息间距、段落/列表行高与工具卡片外边距，保留原生字号层级）+ 可选单开关 `userBubbleTint: boolean`（为用户消息气泡叠加适配宿主明/暗色的浅色强调底色与细边框）。                                                                                                                                                                                                               |
| **自定义样式（`custom.css`）**  | 纯文件监听热重载模式（监听 `~/.gemini/antigravity/sidecar_data/agy-aether/custom.css`，首次开启不存在时自动生成注释模板）；弹窗内不内嵌代码编辑器，仅提供开关、路径展示、加载状态及「默认编辑器打开 / Finder 显示」按钮。                                                                                                                                                                                       |
| **macOS 冷启动与 `dev` 热重载** | 启动宽限 6 秒未检测到 `DevToolsActivePort` 且 `autoRelaunchWithDebugPort === true` 时触发 1 次带参冷重启（5 分钟内最多 1 次熔断防循环，检测到已有调试端口则跳过）；弹窗支持一键生成/移除 `~/Applications/Antigravity (Aether).app`；`pnpm run dev` 将 `~/.gemini/config/plugins/agy-aether` 软链至本仓库并启动 `esbuild --watch`，Sidecar 监听 `dist/injected/bundle.js` 哈希变化自动热重注入，无需重启客户端。 |
| **实施与协作模式**              | 拆分为 **M1.1 → M1.2 → M1.3** 三个独立可验证子切片，按 `.agents/skills/codex-delegation/SKILL.md` 流程在 `/tmp/codex-wt/agy-aether` 逐切片落地与独立验收。                                                                                                                                                                                                                                                      |

---

## 2. 共享契约扩展（`src/shared/`）

在进入 M1.1 实施时，需在 `src/shared/` 固化以下纯类型契约（严禁引入 Node/DOM 依赖）：

1. **`src/shared/config.ts`**
   - 在 `AetherConfig` 顶层增加 `userBubbleTint: boolean`（默认 `false`），并在 `sanitizeConfig()` 中完成布尔校验与回退。
2. **`src/shared/protocol.ts`**（新增）
   - 定义 Sidecar 与渲染端之间的双向桥接协议（通过 `Runtime.addBinding('__aetherBridge')` 上行 + `Runtime.evaluate` 调用 `window.__aether?.dispatch(...)` 下行）：
     - **Renderer → Sidecar RPC 请求**：
       - `config:get` / `config:patch` / `config:reset`
       - `assets:get`（返回 `customCss`、`customI18n`、文件路径、状态与字节数）
       - `assets:open`（`target: 'customCss' | 'customI18n' | 'dataDir'`, `action: 'open' | 'reveal'`）
       - `fonts:listSystem`（降级返回本机系统字体列表）
       - `launcher:status` / `launcher:create` / `launcher:remove`
       - `runtime:status`（版本号、CDP 连接状态、冷启动熔断状态、当前模式）
     - **Sidecar → Renderer 主动推送事件**：
       - `config:updated`
       - `assets:cssUpdated`
       - `assets:i18nUpdated`
       - `runtime:teardown`（插件关闭或热重注入前通知清理全部副作用）

---

## 3. 分切片执行计划

### 切片 M1.1：Core 存储、CDP 引擎、Sidecar 编排与 CLI 工具链

- **目标分支**：`feat/m1-1-cdp-core`
- **新增 / 修改文件**：
  - `src/shared/config.ts`（新增 `userBubbleTint`）
  - `src/shared/protocol.ts`（双向桥接协议类型与消息编解码校验）
  - `src/core/paths.ts`（跨平台数据目录、`DevToolsActivePort` 路径与环境变量覆盖 `AGY_AETHER_DATA_DIR` / `AGY_AETHER_DEVTOOLS_PORT_FILE`）
  - `src/core/atomic-fs.ts`（临时文件 + `rename` 原子写盘、防抖 `fs.watch`、PID 单实例锁校验）
  - `src/core/config-store.ts`（`config.json` 加载、校验合并、原子写入与变更订阅）
  - `src/core/assets-store.ts`（`custom.css` / `custom-i18n.json` 模板初始化、文件监听、大小上限保护（如 512 KB）、macOS `open` / `open -R` 外部打开与 macOS 字体目录降级扫描）
  - `src/cdp/port-discovery.ts`（解析 `DevToolsActivePort`、HTTP `/json/list` 探测与 Target 过滤 `isEligibleTarget`：仅匹配 Antigravity 主窗口 `page`，排除 `devtools://`、`plugin:`、`launchpad`、`/viewer`、`/sandbox`、`/stream`、`/api`）
  - `src/cdp/cdp-client.ts`（基于 Node 22+ 内置 `WebSocket` 的轻量 CDP JSON-RPC 客户端，支持请求超时、事件订阅与连接清理）
  - `src/cdp/target-fsm.ts`（单 Target 状态机：`DISCONNECTED -> ATTACHING -> INJECTING -> ACTIVE`，处理页面重载 `Page.loadEventFired`、销毁重连与按 `bundleHash` 触发热重注入）
  - `src/cdp/macos-launcher.ts`（冷启动 6 秒宽限检查、`.relaunch-state.json` 5 分钟熔断防循环、`open -a Antigravity.app --args --remote-debugging-port=0` 协调、以及 `~/Applications/Antigravity (Aether).app` 生成/检测/删除）
  - `src/sidecar/main.ts`（完整装配入口：PID 单实例锁 -> 日志与存储初始化 -> CDP 守护与 RPC 分发器 -> `dist/injected/bundle.js` 变更监听 -> 优雅退出与 `teardown` 清理）
  - `sidecars/aether/sidecar.json`（Sidecar 清单，不声明 `has_web_ui`）
  - `scripts/build.mjs`（升级为双目标打包：Node ESM `dist/sidecar/main.mjs` + Browser IIFE `dist/injected/bundle.js`，支持 `--watch`）
  - `scripts/install.mjs`、`scripts/dev.mjs`、`scripts/doctor.mjs` 与 `package.json` 新增 `install:local`、`dev`、`doctor` 脚本
- **核心边界与单测矩阵（`tests/`）**：
  - `tests/atomic-fs.test.ts`：原子写入、并发不损坏、PID 锁冲突识别
  - `tests/config-store.test.ts`：损坏 JSON 自动回退默认、补丁合并、持久化往返
  - `tests/assets-store.test.ts`：首次开启自动生成 `custom.css` 模板、超大文件拒载、`custom-i18n.json` 非法 JSON 降级
  - `tests/cdp-discovery.test.ts`：`DevToolsActivePort` 解析、`isEligibleTarget` 正负样本矩阵
  - `tests/target-fsm.test.ts`：Mock CDP 传输下附着、注入、重载恢复、哈希变化热重注入与 `teardown` 幂等性
  - `tests/macos-launcher.test.ts`：6 秒宽限判定、5 分钟熔断阻断、已有调试参数跳过、直启 App 脚手架生成与移除（使用临时目录 Mock，不触碰真实 `~/Applications`）

---

### 切片 M1.2：渲染端桥接与样式引擎（三分离字体 / 紧凑排版 / 气泡着色 / `custom.css`）

- **目标分支**：`feat/m1-2-style-fonts`
- **新增 / 修改文件**：
  - `src/injected/bridge.ts`（封装 `__aetherBridge` RPC 调用与 Promise 超时、订阅 Sidecar 推送事件、版本哈希与重复注入前先调用旧实例 `teardown()` 的幂等保护）
  - `src/injected/selectors.ts`（集中维护 Antigravity 2.x 宿主 DOM 锚点：标题栏操作区、聊天滚动区、用户消息气泡、Markdown 正文容器、代码块与 `.xterm` 排除区）
  - `src/injected/font-css.ts`（纯函数模块，便于 Node 单测直接覆盖：生成 `@font-face` `unicode-range` 中英分流 CSS、转义字体名防 CSS 注入、生成代码字体与 `font-variant-ligatures` 规则并显式 `:not(.xterm):not(.xterm *)` 隔离）
  - `src/injected/font-enumerator.ts`（封装 `window.queryLocalFonts()` + 常见中文字体显示别名表 + 降级调用 `fonts:listSystem` RPC + 结果缓存）
  - `src/injected/style-engine.ts`（统一管理 4 个独立 `<style data-aether-style="...">` 标签：`compact`、`user-bubble`、`fonts`、`custom-css`；实现 `mount / update / unmount`，关闭任意开关或总开关时立即移除对应 `<style>` 节点，零残留）
  - `src/injected/index.ts`（渲染端模块注册表与总控入口，暴露受控 `window.__aether` 供 Sidecar 推送更新与热替换 `teardown`）
- **核心边界与单测矩阵（`tests/`）**：
  - `tests/font-css.test.ts`：
    - 仅配英文字体 / 仅配中文字体 / 中英双配（验证 `@font-face` `unicode-range` 生成准确）
    - 含特殊字符或引号的恶意字体名转义防注入
    - 代码字体连字开关（`contextual` vs `none`）与 `.xterm` 排除断言
  - `tests/style-engine.test.ts`：轻量 DOM 桩测试，验证开关切换、总开关关闭 `unmount` 后全部 `<style>` 节点清空、重复热注入无重复标签

---

### 切片 M1.3：简体中文汉化引擎、原生内嵌设置弹窗与真机验收

- **目标分支**：`feat/m1-3-i18n-settings`
- **新增 / 修改文件**：
  - `src/injected/i18n-dict.ts`（精选 Antigravity 2.x 高频精确映射表 + 动态正则模式规则表，纯数据/纯函数模块）
  - `src/injected/i18n-engine.ts`（`MutationObserver` + `requestAnimationFrame` 微批处理树遍历；翻译文本节点、`aria-label`、`title`、`placeholder`；严格黑名单跳过聊天正文容器、`pre`/`code`/`.monaco-editor`/`.xterm`、`[contenteditable]`、`input`/`textarea` 与路径/URL 形态字符串；`WeakMap<Node, string>` 记录原文，切回 `native` 或 `unmount` 时无损恢复；支持 `custom-i18n.json` 覆盖热重载）
  - `src/injected/settings-modal.ts`（宿主原生明/暗色 CSS 变量适配的内嵌设置弹窗 + 标题栏右上角图标按钮 + `Cmd+Shift+,` 快捷键监听；采用 Shadow DOM 或强命名空间隔离样式防止污染宿主；包含 4 个分类面板：
    1. **常规与汉化**：插件总开关、语言切换（简体中文 / 宿主原生）、本地词典热重载开关与「打开 `custom-i18n.json`」按钮；
    2. **字体与排版**：中文字体/英文字体/代码字体下拉检索 + 手填输入框、代码连字开关、更紧凑聊天排版开关、用户消息气泡着色开关；
    3. **自定义样式**：`custom.css` 开关、文件路径与当前加载状态、一键「默认编辑器打开」与「在 Finder 中显示」按钮；
    4. **系统与启动**：CDP 连接与运行状态、macOS 冷启动自动带参重启开关、直启 App（`~/Applications/Antigravity (Aether).app`）状态检测与一键生成/移除按钮、恢复默认设置。）
  - `src/injected/index.ts`（注册 `i18n-engine` 与 `settings-modal`）
- **核心边界与单测矩阵（`tests/`）**：
  - `tests/i18n-dict.test.ts`：精确翻译、正则动态文案（`3 files changed`、`12m ago`、`Step 2 of 5`）、`custom-i18n.json` 优先级覆盖、URL/文件路径不误翻
  - `tests/i18n-engine.test.ts`：文本节点替换、黑名单区域（聊天正文/代码块/终端/输入框）零改动、切换 `native` 与 `unmount()` 后 100% 还原原始文本与属性

---

## 4. M1 真机端到端验收清单（macOS）

每个子切片均须先通过自动化门禁：

```sh
pnpm run typecheck && pnpm run lint && pnpm test && pre-commit run --all-files
```

M1.3 合并后，在真实 Antigravity Desktop 窗口执行以下验收：

1. **开发热重载**：运行 `pnpm run dev`，在插件页停用 `agy-powertools` / `obsidian-prism` 并启用 `agy-aether`，重启客户端；修改 `src/injected/` 一行代码保存，确认 2 秒内自动热重注入生效且无控制台报错、无重复 DOM 节点。
2. **设置弹窗与总开关**：点击右上角标题栏图标及按 `Cmd+Shift+,` 均可平滑开关弹窗；明/暗色主题下文字对比度正常；关闭插件总开关后所有样式、汉化与按钮即时撤销。
3. **字体与终端保护**：同时配置英文字体（如 `Inter` / `FiraCode Nerd Font Mono`）、中文字体（如 `PingFang SC` / `LXGW WenKai`）与代码字体（开启/关闭连字），确认聊文中英文分别按指定字体渲染，且内置终端（`.xterm`）框线与字符对齐无任何错位。
4. **紧凑排版、气泡着色与 `custom.css`**：切换紧凑排版与用户气泡着色实时生效；外部编辑器修改 `custom.css` 保存后 1 秒内热生效。
5. **简体中文与保护区**：侧栏、菜单、工具栏及含数字动态文案正确汉化；聊天正文英文、代码块、文件路径、终端输出零误翻；切回 `native` 原样恢复。
6. **macOS 启动接管**：验证 `pnpm run doctor` 输出清晰诊断；验证生成与移除 `~/Applications/Antigravity (Aether).app` 正常；验证冷启动自动带参重启与 5 分钟熔断保护逻辑正常。

---

## 5. 启动 M1.1 前的 Worktree 初始化提醒

当前基线提交已存在（`31178d8`），开始执行 M1.1 前由主代理按 `codex-delegation` 规范执行一次隔离 worktree 初始化：

```sh
git worktree add -b idle /tmp/codex-wt/agy-aether dev
```

随后在 `/tmp/codex-wt/agy-aether` 中基于 `dev` 切出 `feat/m1-1-cdp-core` 派发 Codex 实施，验收交接后再依次推进 M1.2 与 M1.3。
