# 里程碑路线图与验收标准（roadmap.md）

本文档将 `agy-aether` 的研发拆分为 4 个清晰、独立可验收的里程碑。每个里程碑完成后均须通过全套质量门禁（`pnpm run typecheck && pnpm run lint && pnpm test && pre-commit run --all-files`）并在真实 Antigravity macOS 窗口中完成端到端人工验收。

> **当前状态**：M1–M4 全部功能切片与门禁验收已完成，文档已同步对齐，处于 **`v0.1.0` 发布就绪** 状态。

---

## M1：工程底座、CDP 注入引擎与基础界面定制（已完成）

**目标**：打通 Sidecar -> CDP -> 渲染端注入与设置弹窗闭环，交付日常最基础的界面与排版增强能力。

- **核心模块**：
  - `src/core/atomic-fs.ts`、`config-store.ts`、`assets-store.ts`
  - `src/cdp/port-discovery.ts`、`cdp-client.ts`、`target-fsm.ts`、`macos-launcher.ts`
  - `src/injected/bridge.ts`、`selectors.ts`、`style-engine.ts`、`i18n-engine.ts`、`settings-modal.ts`
  - `sidecars/aether/sidecar.json`、`scripts/install.mjs`、`scripts/dev.mjs`
- **交付功能**：
  - 零侵入 CDP 实时注入、页面重载自恢复、总开关一键启停无残留；
  - macOS 冷启动自动带参重启（带熔断保护）与直启 App 生成；
  - 宿主原生内嵌设置弹窗；
  - 简体中文界面汉化 + `custom-i18n.json` 热重载；
  - 更紧凑的聊天排版；
  - 中文 / 英文 / 代码三分离自定义字体（含系统字体检索、连字开关、`.xterm` 终端保护）；
  - `custom.css` 文件监听与热重载。
- **验收标准**：
  - 安装至 `~/.gemini/config/plugins/agy-aether` 后，重启 Antigravity 可自动连接并打开设置弹窗；
  - 关闭插件总开关后全部注入节点与样式完全撤销；
  - 中/英/代码三种字体可独立生效且终端字符无错位；
  - 单元测试覆盖配置校验、字体 CSS 生成、CDP Target 状态机与冷启动熔断逻辑。

---

## M2：遥测体系、每轮指标与侧栏项目分区（已完成）

**目标**：交付高频数据可视化与项目组织效率能力，做到低开销、高准确度。

- **核心模块**：
  - `src/core/transcript-parser.ts`、`quota-client.ts`、`partitions-store.ts`
  - `src/injected/telemetry-ui.ts`、`partitions-ui.ts`
- **交付功能**：
  - 输入框旁紧凑胶囊/圆环：5h + 每周配额双环、上下文拆解圆环、Token 总量/缓存命中率/速度（tok/s & TTFT），悬停/点击展开详情浮窗；
  - 每轮回复底栏指标：单轮 Token 用量、耗时、缓存命中率；
  - 侧栏项目分区：增删改分组、折叠、右键与拖拽归组；
  - 一键迁移既有 `~/.gemini/config/plugins/obsidian-prism/project-partitions.json`。
- **验收标准**：
  - 增量解析大体积 `transcript.jsonl` 不阻塞事件循环，每轮指标与实际日志数据吻合；
  - 配额接口断网或超时时优雅降级显示缓存态且不影响本地统计；
  - 从 `obsidian-prism` 迁移后原有分组（如 `triminfo`）完整保留且原文件零修改。

---

## M3：分支会话、消息编辑与外部子智能体套件（已完成）

**目标**：补齐高级会话操控与多模型/多 CLI 外部协作能力。

- **核心模块**：
  - `src/core/branch-service.ts`、`keychain.ts`
  - `src/injected/session-actions.ts`
  - `src/mcp/server.ts`、`worker-manager.ts`、`wakeup-hook.ts`、`providers/{codex,claude,direct-api}.ts`
  - `mcp_config.json`、`hooks.json`、`skills/branch-session/SKILL.md`、`skills/external-subagent/SKILL.md`
- **交付功能**：
  - 回复栏「分支会话」按钮 + `branch-session` Skill；
  - 用户消息「原位编辑并重发」；
  - 外部子智能体 MCP 工具（`aether_list_workers` / `aether_ask` / `aether_worker_run` / `aether_wait_workers`）+ `PreToolUse` 响应式唤醒 Hook + `external-subagent` Skill；
  - 支持本机 Codex CLI、Claude Code CLI 与 Direct-API（OpenAI / OpenAI Responses / Anthropic / Gemini）配置管理与 macOS Keychain 密钥隔离。
- **验收标准**：
  - 任选历史轮次分支后新会话包含截至该轮的完整上下文，原会话无损；
  - 原位编辑消息可稳定回退重发且在流式运行期间安全拦截；
  - 通过 MCP 成功调用 Codex CLI / Claude CLI / Direct-API 并验证并发等待与超时回收；
  - 导出配置与日志中不出现任何明文 API 密钥。

---

## M4：光影动效、像素桌宠与打磨发布（已完成）

**目标**：交付高质感视觉反馈与桌宠交互，确保极致省电与顺滑帧率。

- **核心模块**：
  - `src/injected/ambient-backdrop.ts`
  - `src/injected/working-glow.ts`
  - `src/injected/mascot-rig.ts`
  - `scripts/uninstall.mjs`、`install.sh`、`uninstall.sh`
- **交付功能**：
  - 主页背景微光（强度可调）+ 字符背景与交互波纹场 + 对话页可选轻量字符波纹；
  - 工作输入框流光（6 套配色 + 速度调节）与侧栏进行中会话流光（3 种样式 + 等待审批琥珀态）；
  - 输入框上方像素桌宠（螃蟹 / 小猫 / 小鲸鱼 / 白龙，支持 `off` / `single` / `dual`、对话状态机动画、点击互动与水平拖拽）；
  - 完整安装/卸载脚本与自检诊断命令。
- **验收标准**：
  - 窗口失焦或静止空闲后，所有动效自动归零至 0 FPS，不增加待机 CPU/GPU 占用；
  - 停用 `agy-powertools` 与 `obsidian-prism` 后仅启用 `agy-aether`，所有目标功能运行稳定、无控制台报错；
  - 完成全量文档核对，等待用户确认后归档发布 `v0.1.0`。
