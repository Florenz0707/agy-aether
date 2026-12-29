# 系统总体架构（architecture.md）

本文档说明 `agy-aether` 的进程拓扑、目录分层、单向依赖约束与核心技术选型。

---

## 1. 进程与插件拓扑

`agy-aether` 以标准 Antigravity 插件形态组织，由 3 个松耦合运行面组成，生产运行产物零第三方依赖（仅依赖 Node `>= 22.13` 内置模块与浏览器原生 API）：

```mermaid
flowchart LR
  subgraph Host["Antigravity Desktop (Electron + Language Server)"]
    LS["Language Server (Connect RPC / Hooks / MCP)"]
    Renderer["Main Renderer Window (DOM / WebGL2 / Canvas)"]
    Port["DevToolsActivePort (CDP)"]
  end

  subgraph Plugin["agy-aether Plugin Bundle"]
    Sidecar["Sidecar Daemon (dist/sidecar/main.mjs)"]
    Injected["Injected Bundle (dist/injected/bundle.js)"]
    MCP["External Subagent MCP (dist/mcp/server.mjs)"]
    Hook["PreToolUse Wakeup Hook (dist/mcp/wakeup-hook.mjs)"]
    Skills["Skills (branch-session / external-subagent)"]
  end

  subgraph Storage["~/.gemini/antigravity/sidecar_data/agy-aether/"]
    Cfg["config.json / custom.css / custom-i18n.json / project-partitions.json"]
    Vault["providers.json + macOS Keychain"]
  end

  LS -->|启动并保活| Sidecar
  LS -->|stdio MCP| MCP
  LS -->|PreToolUse| Hook
  Hook -->|唤醒/通知| Sidecar
  Sidecar -->|CDP Attach + Runtime Binding| Port
  Port <-->|双向桥接 RPC| Injected
  Injected -->|DOM / CSS / Canvas| Renderer
  Sidecar <-->|原子读写 + watch| Cfg
  MCP <-->|读取供应商配置| Vault
  MCP -->|调用| Ext["Codex CLI / Claude CLI / Direct-API"]
```

---

## 2. 目录分层与单向依赖规则

源码统一放在 `src/` 下，通过 `esbuild` 打包为 `dist/` 下的独立 ESM 产物。各层严格遵守**单向依赖**，严禁循环引用：

```text
src/
├── shared/          # L0：纯类型、配置 Schema、协议契约、光影/桌宠纯函数（无 Node/DOM 依赖）
│   ├── config.ts            # AetherConfig Schema、默认值与严格合并校验
│   ├── protocol.ts          # Sidecar <-> Injected 双向 RPC 协议与类型守卫
│   ├── telemetry.ts         # 配额快照、上下文拆解与单轮遥测纯类型
│   ├── subagents.ts         # 外部子智能体后端/供应商契约与脱敏工具
│   ├── effects.ts           # ActivityPhase 状态机、波纹衰减、流光配色与桌宠定位纯函数
│   └── mascot-sprites.ts    # 4 角色原创像素精灵矩阵（螃蟹/小猫/小鲸鱼/白龙）与状态文案
├── core/            # L1：数据与领域服务（仅依赖 shared + Node 内置模块）
│   ├── atomic-fs.ts         # 原子写盘、PID 单实例锁、文件监听防抖、路径解析
│   ├── config-store.ts      # config.json 读写与校验合并
│   ├── updater.ts           # Stable 发行检测、流式校验、同卷目录切换与启动回滚
│   ├── partitions-store.ts  # 项目分组原子持久化与文件监听
│   ├── assets-store.ts      # custom.css / custom-i18n.json / 本机字体枚举
│   ├── conversation-db.ts   # 基于 node:sqlite + Protobuf 的会话库只读解析
│   ├── transcript-parser.ts # transcript.jsonl 增量解析与 SQLite 双源上下文/单轮聚合
│   ├── quota-client.ts      # 宿主配额上报持久化 + 本地 LS Connect RPC 兜底
│   ├── branch-service.ts    # 会话已完成轮次索引解析与分支步骤映射
│   ├── keychain.ts          # macOS Keychain 密钥存取（stdin 写入，降级 0600 文件）
│   ├── providers-store.ts   # Direct-API 供应商元数据管理、回滚与脱敏导出
│   └── workers-monitor.ts   # 外部任务目录巡检、异常终态收敛与进程组取消
├── cdp/             # L2：CDP 传输与宿主接管（依赖 shared + core）
│   ├── port-discovery.ts    # DevToolsActivePort 探测与健康检查
│   ├── cdp-client.ts        # 轻量原生 WebSocket CDP 客户端（Node 22+ 内置 WebSocket）
│   ├── target-fsm.ts        # 窗口 Target 生命周期状态机（Attach / Inject / Reload 恢复）
│   ├── native-menu-hook.ts  # Electron 原生会话菜单的按目标、一次性翻译接入
│   ├── macos-launcher.ts    # macOS 冷启动自动带参重启协调 + 直启 App 生成
│   └── fork-session.ts      # CDP 主窗口分支路由与独立 CLI 入口
├── injected/        # L2（Browser）：渲染端模块（仅依赖 shared + Browser API）
│   ├── bridge.ts            # 与 Sidecar 的 Runtime.addBinding / evaluate 双向 RPC 通道
│   ├── selectors.ts         # 集中维护的宿主 DOM 锚点、React Fiber 与容错探测表
│   ├── font-css.ts          # @font-face + unicode-range 中英分流与终端排除 CSS 生成
│   ├── font-enumerator.ts   # queryLocalFonts 优先 + Sidecar 回退系统字体检索
│   ├── style-engine.ts      # 紧凑聊天、紧凑侧边栏、用户气泡着色、三分离字体栈、custom.css 挂载
│   ├── i18n-dict.ts         # 简体中文高频词典、侧栏操作菜单词条、复合步骤正则与本地覆盖合并
│   ├── i18n-engine.ts       # DOM 和 Electron 原生菜单的简体中文翻译，保护正文与代码块
│   ├── host-quota.ts        # 宿主 React/Redux 配额采集桥接
│   ├── subagent-settings.ts # 设置弹窗「外部子智能体」分页（全自定义组件，零明文密钥回显）
│   ├── settings-modal.ts    # 固定尺寸 Shadow DOM 设置弹窗 + 标题栏 Aether Crest SVG 按钮
│   ├── ui-kit.ts            # 统一轻盈柔和桌面组件库（五态按钮、表单/进度控件、五类通知原语、极简以太 “A” SVG）
│   ├── telemetry-ui.ts      # 聊天栏扁平直显指标 + 点击式三板块可视化仪表盘浮窗 + 每轮底栏
│   ├── partitions-ui.ts     # 同级置顶侧栏分组卡片、统一 `+` 分组弹窗、悬浮右侧二级菜单与拖拽
│   ├── session-actions.ts   # 回复操作栏「分支」按钮 + 用户消息气泡内编辑
│   ├── activity-signal.ts   # 共享运行态/审批态/可见性统一调度信号
│   ├── ambient-backdrop.ts  # 主页 3 层极光呼吸微光 + 双波峰防抖星尘波纹场（Canvas 2D）
│   ├── working-glow.ts      # 工作输入框流光 + 侧栏进行中/等待审批流光
│   ├── mascot-canvas.ts     # 整数倍像素网格 Canvas 渲染器
│   ├── mascot-position.ts   # 桌宠水平停靠定位与 localStorage 持久化
│   └── mascot-rig.ts        # 输入框上方像素桌宠引擎（4 角色、单/双宠、状态机、拖拽）
├── mcp/             # L2：外部子智能体（依赖 shared + core）
│   ├── server.ts            # stdio JSON-RPC 2.0 MCP Server（5 个外部子智能体工具）
│   ├── worker-manager.ts    # 异步 Worker 生命周期、并发等待、token 用量与结果汇总
│   ├── diagnostics.ts      # MCP 服务及 Worker 的脱敏限量诊断日志
│   ├── providers/           # Codex CLI / Claude Code CLI / Direct-API 适配器与工具沙箱
│   ├── wakeup-state.ts      # PreToolUse 所有权认领与 Sidecar 唤醒发现状态
│   ├── wakeup.ts            # 按 batchId 合并的原生唤醒中继客户端
│   └── wakeup-hook.ts       # PreToolUse 响应式唤醒 Hook 脚本
└── sidecar/         # L3：Sidecar 常驻进程装配入口（仅单向编排上述模块）
    └── main.ts              # 启动加载配置 -> CDP 守护 -> 桥接 RPC -> 唤醒中继 -> 优雅退出
```

---

## 3. 关键架构决策

### 3.1 零第三方运行时依赖

- `package.json` 的 `dependencies` 始终为空 `{}`。
- Node 22.13+ 原生内置 `WebSocket`、`fetch`、`node:test`、`node:crypto` 与 `fs.watch`，因此 CDP 客户端、Direct-API 请求、JSON-RPC MCP 服务均不引入 `ws`/`axios` 等第三方包，避免安装慢、体积膨胀及原生插件加载兼容问题。
- 所有开发工具（`typescript`、`esbuild`、`eslint`、`prettier`、`@types/node`）仅放在 `devDependencies`。

### 3.2 按需加载与零空闲开销

- 注入端采用模块注册表架构：每个功能模块实现统一的 `mount(ctx)` / `update(config)` / `unmount()` 生命周期接口。
- 任一功能在设置中关闭时立即执行 `unmount()`，移除对应 `<style>`、Canvas、事件监听器与 `MutationObserver`，做到关闭即零 DOM/CPU 开销。
- 动效模块（`ambient-backdrop`、`working-glow`、`mascot-rig`）共享统一的可见性/活跃度调度器：当 `document.hidden === true`、窗口失焦或 Agent 处于完全空闲超过阈值时，自动停止 `requestAnimationFrame` 循环。

### 3.3 字体分离与宿主样式保护

- 聊天正文采用「英文优先、中文兜底」的双层策略：
  - 若用户同时设置了 `fonts.latin` 与 `fonts.cjk`，优先通过局部 `@font-face`（`src: local(...)` + 拉丁 `unicode-range: U+0000-024F, U+2000-206F`）确保包含 CJK 字形的混合英文字体不会抢占中文渲染，再拼接 `fonts.cjk` 与系统无衬线栈。
- 代码字体严格限定于 `pre, code, .monaco-editor` 等代码容器，**显式排除 `.xterm` 与 `.xterm *`**，防止终端框线字符错位。

### 3.4 宿主选择器集中防漂移

- 所有针对 Antigravity DOM 结构的 CSS 选择器与锚点探测逻辑统一收口在 `src/injected/selectors.ts`，禁止在业务模块中散落硬编码 class 名。
- 每次查询均采用「语义属性 (`aria-label` / `data-testid` / `role`) 优先 -> 结构特征兜底」的分层策略，确保客户端小版本升级时单个模块降级而不拖垮整体注入。
- 设置按钮优先进入标题栏操作组。缺少语义锚点时，根据右上方宿主按钮的位置识别横向工具栏，固定定位时按宿主按钮边界避让。
- 遥测、Git 分支和子智能体浮窗挂载到 `document.body`，以固定定位层级显示在输入框桌宠上方。设置打开时用 `data-aether-modal-inert` 标记由设置临时设为 `inert` 的宿主节点，供活动信号继续识别对话与输入框。关闭设置时清理两项属性。
- 默认 Toast 在文档内共享一个堆栈。堆栈按可见聊天容器的右上角定位，空闲时断开窗口和容器的尺寸监听。

### 3.5 原生菜单翻译接入

- DOM 汉化保护聊天正文和代码块，并识别回复内部由宿主挂载的上下文菜单和子菜单。Electron 原生菜单和 DOM 菜单共用同一份词典及本地覆盖。
- 可替换的原生菜单方法由渲染端直接代理。宿主冻结桥接对象时，Sidecar 在 Bundle 注入后通过 CDP 查找菜单闭包，以函数身份校验作用域绑定并确认替换结果。每次探测最多 5 秒，退出时清理调试状态和临时原函数引用。启动时若锚点函数尚未出现，同一渲染上下文内每隔 500 毫秒重试，最多 8 次。最终结果写入 `sidecar.log`，替换成功时附绑定名、作用域、替换方式和脱敏函数签名。探测期间注入状态保持 `ACTIVE`。
- 原生菜单包装器按调用读取渲染端翻译回调，翻译首个菜单数组或菜单包装对象中的标签、副标签和子菜单。切换到英文、关闭汉化或卸载时撤销回调，菜单按原文显示。

### 3.6 应用内更新协议

渲染端通过 `updater:status` 读取当前状态，通过 `updater:check` 请求检查，通过 `updater:install` 提交待安装的发行标签。Sidecar 在进度与阶段变化时广播 `updater:progress`。RPC 返回值和推送使用同一套严格协议校验，设置模块独立刷新更新卡片与标题栏红点。

---

## 4. 构建产物与插件清单

`scripts/build.mjs` 输出以下零运行时依赖产物，并由 `scripts/install.mjs`（或 `./install.sh`）同步到 `~/.gemini/config/plugins/agy-aether/`，同时提供 `scripts/uninstall.mjs`（或 `./uninstall.sh`）执行安全卸载：

- `plugin.json`：Antigravity 插件元数据清单
- `sidecars/aether/sidecar.json` + `dist/sidecar/main.mjs`：常驻 Sidecar
- `dist/injected/bundle.js`：浏览器注入单文件产物（由 Sidecar 按版本哈希注入）
- `dist/cli/fork-session.mjs`：供 `branch-session` Skill 调用的独立分支会话 CLI
- `mcp_config.json` + `dist/mcp/server.mjs`：外部子智能体 MCP Server
- `hooks.json` + `dist/mcp/wakeup-hook.mjs`：响应式唤醒 Hook
- `skills/branch-session/SKILL.md` 与 `skills/external-subagent/SKILL.md`
