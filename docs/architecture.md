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
├── shared/          # L0：纯类型、AetherConfig Schema、常量、格式化纯函数（无 Node/DOM 依赖）
├── core/            # L1：数据与领域服务（仅依赖 shared + Node 内置模块）
│   ├── atomic-fs.ts         # 原子写盘、文件监听防抖、路径解析
│   ├── config-store.ts      # config.json 读写与校验合并
│   ├── partitions-store.ts  # 项目分区持久化 + obsidian-prism 迁移导入
│   ├── assets-store.ts      # custom.css / custom-i18n.json / 本机字体枚举
│   ├── transcript-parser.ts # 本地 transcript.jsonl 解析、单轮统计、上下文与速度估算
│   ├── quota-client.ts      # 本地 LS Connect RPC 查询 5h / 周配额快照
│   ├── branch-service.ts    # 会话截断与分支会话创建逻辑
│   └── keychain.ts          # macOS Keychain 密钥存取（跨平台降级 0600 文件）
├── cdp/             # L2：CDP 传输与宿主接管（依赖 shared + core）
│   ├── port-discovery.ts    # DevToolsActivePort 探测与健康检查
│   ├── cdp-client.ts        # 轻量原生 WebSocket CDP 客户端（Node 22+ 内置 WebSocket）
│   ├── target-fsm.ts        # 窗口 Target 生命周期状态机（Attach / Inject / Reload 恢复）
│   └── macos-launcher.ts    # macOS 冷启动自动带参重启协调 + 直启 App 生成
├── injected/        # L2（Browser）：渲染端模块（仅依赖 shared + Browser API）
│   ├── bridge.ts            # 与 Sidecar 的 Runtime.addBinding / evaluate 双向 RPC 通道
│   ├── selectors.ts         # 集中维护的宿主 DOM 锚点与容错探测表
│   ├── style-engine.ts      # 紧凑排版、中/英/代码三分离字体栈、custom.css 动态挂载
│   ├── i18n-engine.ts       # 简体中文 MutationObserver 汉化（严格跳过聊天正文与代码块）
│   ├── settings-modal.ts    # 原生风格内嵌设置弹窗（统一配置入口）
│   ├── telemetry-ui.ts      # 输入框旁配额双环/上下文圆环/速度缓存浮窗 + 每轮底栏
│   ├── partitions-ui.ts     # 侧栏项目分区 DOM 编排、折叠、右键与拖拽
│   ├── session-actions.ts   # 回复栏「分支会话」按钮 + 用户消息「原位编辑」控制器
│   ├── ambient-backdrop.ts  # 主页背景微光 + 主页/对话页轻量字符波纹场（Canvas/WebGL2）
│   ├── working-glow.ts      # 工作输入框流光 + 侧栏进行中/等待审批流光
│   └── mascot-rig.ts        # 输入框上方像素桌宠引擎（4 角色、单/双宠、状态机、拖拽）
├── mcp/             # L2：外部子智能体（依赖 shared + core）
│   ├── server.ts            # stdio JSON-RPC MCP Server（4 个外部子智能体工具）
│   ├── worker-manager.ts    # 异步 Worker 生命周期、并发等待与结果汇总
│   ├── providers/           # Codex CLI / Claude Code CLI / Direct-API 适配器
│   └── wakeup-hook.ts       # PreToolUse 响应式唤醒 Hook 脚本
└── sidecar/         # L3：Sidecar 常驻进程装配入口（仅单向编排上述模块）
    └── main.ts              # 启动加载配置 -> 启动 CDP 守护 -> 注册桥接 RPC -> 优雅退出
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

---

## 4. 构建产物与插件清单规划

随着里程碑推进，`scripts/build.mjs` 将输出以下零依赖产物，并由 `scripts/install.mjs` 同步到 `~/.gemini/config/plugins/agy-aether/`：

- `plugin.json`：Antigravity 插件元数据清单
- `sidecars/aether/sidecar.json` + `dist/sidecar/main.mjs`：常驻 Sidecar
- `dist/injected/bundle.js`：浏览器注入单文件产物（由 Sidecar 按版本哈希注入）
- `mcp_config.json` + `dist/mcp/server.mjs`：外部子智能体 MCP Server
- `hooks.json` + `dist/mcp/wakeup-hook.mjs`：响应式唤醒 Hook
- `skills/branch-session/SKILL.md` 与 `skills/external-subagent/SKILL.md`
