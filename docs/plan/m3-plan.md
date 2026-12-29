# M3 详细执行计划（m3-plan.md）

本文档细化 [roadmap.md](roadmap.md) 中 **M3（分支会话、消息编辑与外部子智能体套件）** 的架构契约、模块拆分、安全与并发边界、测试矩阵及分切片实施顺序，供主代理审校与 `codex-delegation` 隔离 worktree 实施使用。

---

## 1. 已对齐的核心设计决策

| 维度                             | 锁定方案                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **切片拆分策略**                 | 拆分为 **M3.1 → M3.2 → M3.3** 三个独立可验收子切片，逐片在隔离 worktree 实施并通过全量质量门禁与实机验证。                                                                                                                                                                                                                                                                                                                                                                                                           |
| **分支会话（Branch Session）**   | 在每轮历史助手回复底部操作栏注入一键「分支会话」按钮；直接调用 Antigravity 2.x 原生 `conversationService.forkConversation({ sourceCascadeId, forkAtStepIndex, targetForkWorkspace: 1 })`（共享当前工作区、不回退磁盘文件），遇到包含原生子智能体导致直 fork 报错时自动经 side-question（`startCascade(trajectoryType: 22)` → `forkConversation` → 清理临时会话）兜底提升；分支成功后自动命名为「`<原标题> (分支)`」并**立即跳转**至新分支会话；同步提供 `skills/branch-session/SKILL.md` 及 CLI 脚本供按轮次号调用。 |
| **消息原位编辑（Message Edit）** | 在已发送用户消息操作栏注入「编辑」按钮；点击后在消息气泡内进入原位多行编辑态（`Cmd/Ctrl+Enter` 提交、`Esc` 取消），编辑区下方明确提示「仅撤回该条及后续对话，不改动磁盘文件」；提交时调用宿主原生 `stepHandler.revertToIndex(cascadeId, stepIndex - 1, { conversationOnly: true })` 与 `sendMessage`（保留原消息附带的图片/附件与评论覆盖），直接撤回并重发；若撤回后发送失败则自动保留草稿并提供一键「恢复未发送的修改」入口；会话流式输出或工具运行中自动禁止编辑并给出轻提示。                                    |
| **Direct-API 后端能力**          | 覆盖 4 种协议（`openai` / `openai-responses` / `anthropic` / `gemini`），**同时支持** `aether_ask` 单轮问答与 `aether_worker_run` 轻量本地工作区自治工具循环（内置 `list_dir`、`glob_files`、`search_files`、`read_file`、`edit_file`、`write_file`、`run_command`，严格受工作区边界与权限上限约束）。                                                                                                                                                                                                               |
| **默认目标、权限与覆盖锁**       | 默认权限上限为 `workspace-write`（设置页可选 `read-only` / `workspace-write` / `full-access`，其中 `full-access` 仅对本地 CLI 生效，Direct-API 强制拒绝）；默认允许主对话按任务切换目标模型与推理强度，并在设置页提供「锁定默认目标与推理强度」开关（开启后自动将覆盖参数回落为设置值）。                                                                                                                                                                                                                            |
| **插件命名隔离与密钥安全**       | MCP Server 名为 `aether`，工具前缀固定为 `aether_*`（`aether_list_workers` / `aether_ask` / `aether_worker_run` / `aether_wait_workers`）；`hooks.json` 的 `PreToolUse` matcher 仅匹配 `aether_(worker_run                                                                                                                                                                                                                                                                                                           | wait_workers)`，与共存期 `agy-powertools`零冲突；Skill 保持标准名`branch-session`与`external-subagent`；Direct-API 供应商仅在设置弹窗新建管理（不读取 `agy-powertools`凭据库），密钥优先存入 macOS Keychain（不可用时降级为`0600`私有文件），严禁明文出现在`providers.json`、日志与配置导出中。 |

---

## 2. 共享契约扩展（`src/shared/`）

在遵循 `shared -> core -> cdp/injected/mcp -> sidecar` 单向分层的前提下，M3 按切片扩展以下纯类型与纯函数契约（严禁引入 Node/DOM 依赖）：

1. **`src/shared/config.ts`**（M3.2 扩展 `AetherConfig.subagents`）
   - 保留现有开关：`enabled`、`enableCodexCli`、`enableClaudeCli`、`enableDirectApi`；
   - 新增配置字段（全部经 `sanitizeConfig` 强校验与默认值回退）：
     - `defaultTarget: string`（默认 `''`，为空时按已启用且可用后端自动选择，格式如 `codex::default`、`claude::default`、`<providerId>::<model>`）
     - `defaultEffort: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | ''`（默认 `''` 跟随模型/CLI 默认）
     - `permissionCeiling: 'read-only' | 'workspace-write' | 'full-access'`（默认 `'workspace-write'`）
     - `lockDefaultTarget: boolean`（默认 `false`；为 `true` 时主对话传入的其他 `target` / `reasoningEffort` 会被强制回落到设置值）
     - `nativeWakeup: boolean`（默认 `true`；允许 `PreToolUse` + `agentapi send-message` 零轮询响应式唤醒）

2. **`src/shared/subagents.ts`**（M3.2 新增）
   - 定义外部子智能体领域纯类型与校验函数：
     - `DirectApiProtocol = 'openai' | 'openai-responses' | 'anthropic' | 'gemini'`
     - `DirectApiProvider`（`id`、`name`、`protocol`、`baseUrl`、`models: string[]`、`defaultModel`、`enabled`、`hasApiKey: boolean` — **不含明文密钥**）
     - `SubagentPermission = 'read-only' | 'workspace-write' | 'full-access'`
     - `WorkerStatus = 'queued' | 'running' | 'completed' | 'failed' | 'aborted' | 'timeout'`
     - `WorkerRunRecord` / `WorkerSummary` / `BatchWaitResult` / `WakeupCapability`
     - `parseTarget(target: string)`、`clampPermission(requested, ceiling, kind)`、`redactSensitiveText(text)`（纯函数脱敏）

3. **`src/shared/protocol.ts`**（按切片增量扩展桥接 RPC）
   - **M3.1**：
     - `branch:resolveStep`（按 `conversationId` + `turnNumber` 从本地 `conversation-db` / `transcript` 精确解析 `stepIndex`）
     - `session:fork`（Sidecar 经 CDP 调渲染端受控分支接口，供 `fork-session` CLI 与 Skill 复用）
   - **M3.2**：
     - `subagents:listProviders` / `subagents:saveProvider`（含可选 `apiKey` 写入 Keychain，响应不回传明文）/ `subagents:deleteProvider` / `subagents:testProvider`
     - `subagents:detectBackends`（探测本机 `codex` / `claude` CLI 可用性、版本与模型目录摘要）
   - **M3.3**：
     - `subagents:wakeupStatus`（返回 `PreToolUse` Hook 配置与 `agentapi` 可用性状态）

---

## 3. 分切片执行计划

### 切片 M3.1：分支会话、用户消息原位编辑与 `branch-session` Skill

- **目标分支**：`feat/m3-1-session-actions`
- **新增 / 修改文件**：
  - `src/core/branch-service.ts`：
    - 复用 `src/core/transcript-parser.ts` 与 `src/core/conversation-db.ts` 解析指定会话各完成轮次对应的 `turnNumber -> stepIndex` 映射与校验逻辑（严禁反向依赖 `src/cdp/`）。
  - `src/cdp/fork-session.ts`：
    - 封装面向 CLI 的 CDP 调起入口（连接 `DevToolsActivePort` -> 定位目标主窗口 -> 调用受控 `window.__aether?.forkSession(...)` -> 返回 `{ conversationId, projectId, forkedAtStepIndex, promotedViaSideQuestion, title }`），由 `scripts/build.mjs` 打包为零依赖 `dist/cli/fork-session.mjs`。
  - `src/injected/selectors.ts`：
    - 补全用户消息节点（`[data-testid='user-input-step']`、`[data-testid='user-message-bubble']`、`[data-testid='user-message-actions']`）、助手回复操作栏、流式生成中状态信号（`[data-testid='input-cancel-button']`、`[data-testid='status-loading-spinner']` 等）与 React Fiber 会话服务（`conversationService` / `stepHandler` / `sendMessage`）统一检索函数。
  - `src/injected/session-actions.ts`（新增，实现 `RendererModule`）：
    - **分支会话控制器**：
      - 在每轮历史助手回复底部注入轻量「分支会话」按钮（`data-aether-ui="branch-action"`），绑定当前轮次 `stepIndex`；
      - 点击后直接调用 `conversationService.forkConversation({ sourceCascadeId, forkAtStepIndex, targetForkWorkspace: 1 })`；若捕获含子智能体错误（`/invoked subagents/i`），自动走 side-question 提升并在 `finally` 清理临时 `sqId`；
      - 自动重命名新分支为「`<原标题> (分支)`」（失败不阻断），并立即导航切换至 `/c/<newCascadeId>`；
      - 在 `window.__aether` 暴露受控 `forkSession(conversationId, stepIndex)` 供 `branch-session` CLI 复用。
    - **消息原位编辑控制器**：
      - 在每条已发送用户消息操作栏注入「编辑」按钮（`data-aether-ui="edit-action"`）；
      - 检测当前会话处于流式输出或工具执行中时自动拦截并展示轻提示，避免竞态；
      - 点击后在气泡内切换为自适应多行 `<textarea>`（`Cmd/Ctrl+Enter` 提交、`Esc` 取消），下方展示提示「仅撤回该条及后续对话，不改动磁盘文件」；
      - 提交时先读取当前消息完整 `items` / `media` / `commentOverrides`，调用 `stepHandler.revertToIndex(cascadeId, stepIndex - 1, { conversationOnly: true })`（显式保护工作区磁盘文件），再调用 `sendMessage` 重发；
      - 若撤回后重发失败，自动将未发送的编辑内容与附件保存在内存草稿箱，并在输入框上方渲染「恢复未发送的修改」恢复条；
      - 所有 `MutationObserver` 严格先过滤 `[data-aether-ui]` 并在 `sync()` 结束调用 `takeRecords()`，卸载/关闭开关时 100% 清理注入节点与事件监听。
  - `src/injected/index.ts`、`src/injected/settings-modal.ts`：
    - 注册 `session-actions` 模块；在设置弹窗「工作流与分区」页挂载 `branchSession` 与 `messageEdit` 两个开关。
  - `src/shared/protocol.ts`、`src/sidecar/main.ts`：新增 `branch:resolveStep` 桥接支持。
  - `skills/branch-session/SKILL.md` + `scripts/build.mjs`（新增 `dist/cli/fork-session.mjs` 打包目标）+ `scripts/install.mjs`（同步复制 `dist/cli/fork-session.mjs` 与 `skills/branch-session/SKILL.md`）。
- **核心边界与单测矩阵（`tests/`）**：
  - `tests/branch-service.test.ts`：轮次号到 `stepIndex` 解析、非法会话 ID / 不存在轮次拦截、缺省轮次继承最新历史。
  - `tests/session-actions.test.ts`：
    - 助手回复注入「分支会话」按钮，正常直 fork、含子智能体时 side-question 自动提升并清理临时会话、自动重命名与导航跳转；
    - 用户消息原位编辑打开/取消/`Cmd+Enter` 提交、调用 `revertToIndex(..., { conversationOnly: true })` 保留附件重发、运行中拦截、重发失败后草稿保留与一键恢复；
    - `MutationObserver` 自有节点隔离不死循环、开关关闭与 `unmount()` 零残留还原。

---

### 切片 M3.2：密钥库、3 类外部后端、Direct-API 工具循环与设置面板

- **目标分支**：`feat/m3-2-subagent-core`
- **新增 / 修改文件**：
  - `src/shared/config.ts`、`src/shared/subagents.ts`、`src/shared/protocol.ts`
  - `src/core/paths.ts`：新增 `providers`（`providers.json`）、`secrets`（降级 `0600` 密钥文件）、`workersDir`（子智能体运行记录与日志目录）、`wakeupDir`（唤醒状态目录）。
  - `src/core/keychain.ts`（新增）：
    - macOS 优先通过 `execFile('/usr/bin/security', ['add-generic-password' / 'find-generic-password' / 'delete-generic-password'])` 读写 Keychain（服务名 `app.agy-aether.subagent`，通过 stdin/环境变量或安全参数隔离，绝不打印密钥到日志）；
    - 非 macOS 或 Keychain 不可用时，原子落盘至 `0600` 私有密钥文件；支持注入 mock 执行器供单测全覆盖。
  - `src/core/providers-store.ts`（新增）：
    - 原子管理 `providers.json`（仅存非敏感元数据：`id`、`name`、`protocol`、`baseUrl`、`models`、`defaultModel`、`enabled`），配合 `keychain.ts` 存取密钥；
    - 严格校验 `baseUrl`（仅允许 `http:` / `https:`，禁止非法控制字符），导出接口强制剥离密钥；提供连通性自测 `testProvider`。
  - `src/mcp/providers/codex.ts`（新增）：
    - 探测本机 `codex` 二进制与 `~/.codex/config.toml` 默认模型/可用模型列表（保留精确大小写 slug）；
    - 封装单轮 `ask` 与自治 `run`（`codex exec` / `codex exec resume <threadId>`，按权限映射 `-s read-only` / `-s workspace-write` / 仅显式授权时的 `danger-full-access`，透传 `-m` 与 `-c model_reasoning_effort=...`，白名单环境变量，支持硬超时、空闲超时看门狗与进程组终止清理）。
  - `src/mcp/providers/claude.ts`（新增）：
    - 探测本机 `claude` 二进制与版本；
    - 封装单轮 `ask` 与自治 `run`（`claude -p` / `--resume <sessionId>`，按权限映射只读 / 写工作区 / 仅显式授权时的 `--dangerously-skip-permissions`，续跑默认从 `full-access` 降级到 `workspace-write`，支持超时看门狗与进程组清理）。
  - `src/mcp/providers/direct-api.ts` + `src/mcp/providers/workspace-tools.ts`（新增）：
    - 零依赖原生 `fetch` 实现 4 种协议适配器：`openai`（Chat Completions）、`openai-responses`（Responses API）、`anthropic`（Messages API）、`gemini`（GenerateContent API），统一归一化响应文本、工具调用（function calling）与 Token 用量；
    - `workspace-tools.ts` 实现轻量本地工作区工具循环（`list_dir`、`glob_files`、`search_files`、`read_file`、`edit_file`、`write_file`、`run_command`）：
      - 严格校验路径边界（`realpath` 防止路径穿越逃逸 `cwd`）；
      - `read-only` 权限下彻底屏蔽 `edit_file` / `write_file` / `run_command`；
      - `direct-api` 强制拒绝 `full-access`；
      - 步数上限（`maxSteps`）、输出截断与命令超时保护，返回汇总文本、修改文件清单与 Token/耗时统计。
  - `src/sidecar/main.ts`、`src/injected/settings-modal.ts`：
    - 接线 `subagents:*` RPC；
    - 在设置弹窗新增第 7 个分类页 **「外部子智能体」**：总开关、默认目标、默认推理强度、权限上限选择、锁定默认目标/强度开关、原生响应式唤醒开关、Codex / Claude CLI 本机状态检测卡片、Direct-API 供应商增删改与密钥安全录入/连通性测试（表单永不回显已存明文密钥）。
    - 默认目标使用单一可编辑组合框，支持搜索并点选 Codex、Claude 与已启用的 Direct-API 模型。也可手填 `backend::model`，清空即恢复自动选择，格式错误会在控件旁提示。
- **核心边界与单测矩阵（`tests/`）**：
  - `tests/keychain.test.ts`：macOS `security` CLI mock 读写删、降级 `0600` 原子文件权限校验、日志脱敏断言。
  - `tests/providers-store.test.ts`：供应商 CRUD、`providers.json` 零明文密钥断言、非法 URL 拦截。
  - `tests/direct-api.test.ts`：使用本地 mock HTTP server 验证 4 种协议请求格式、工具调用多轮闭环、`read-only` 禁止写文件与命令、路径穿越拦截、`full-access` 拒绝。
  - `tests/cli-providers.test.ts`：使用 mock 可执行脚手架验证 Codex / Claude 参数拼装、权限映射、续跑恢复、超时与进程组回收。
  - `tests/settings-modal.test.ts`：覆盖「外部子智能体」设置页交互与密钥不回显断言。

---

### 切片 M3.3：MCP Server、`PreToolUse` 响应式唤醒 Hook、Sidecar 唤醒桥接与 `external-subagent` Skill

- **目标分支**：`feat/m3-3-mcp-wakeup`
- **新增 / 修改文件**：
  - `src/mcp/worker-manager.ts`（新增）：
    - 统一管理异步 Worker 生命周期（`sessionId`、`runId`、`batchId`、`status`、`touchedFiles`、输出摘要与耗时/Token 统计），原子持久化运行状态至 `workersDir`；
    - 支持同步等待窗口（`waitMs`，受 Antigravity 180s MCP 工具上限约束，安全钳制上限如 `150_000ms`）、立即后台异步启动（`async: true`）、单 Worker 续跑（`sessionId`）与多 Worker 并发批量等待（`until: 'all' | 'any'`）；
    - Worker 完成/失败/超时时自动通知唤醒通道，并在进程退出时回收全部未结束子进程组，防止孤儿进程。
  - `src/mcp/wakeup.ts` + `src/mcp/wakeup-hook.ts`（新增）：
    - **`PreToolUse` Hook（`dist/mcp/wakeup-hook.mjs`）**：从 Antigravity Hook stdin 解析当前工具调用与宿主认证的 `conversationId`（及可选 `prompt` 摘要哈希），写入带短 TTL 的所有权认领记录至 `wakeupDir/owner-claims.json`；严格限制 5s 内快速退出且任何异常都不阻断工具调用（fail-open）；
    - **唤醒协调器（`wakeup.ts`）**：
      - 当 `aether_worker_run` 或 `aether_wait_workers` 返回仍在运行且 `notifyOnComplete !== false` 时，校验宿主已验证的 `conversationId`（来自 Hook 认领记录或 `ANTIGRAVITY_CONVERSATION_ID`，绝不跨会话猜测）；
      - 同一 `batchId` 合并为单次唤醒（防止批量扇出时重复刷屏）；
      - 当 `nativeWakeup === true` 且 Sidecar / `ANTIGRAVITY_AGENTAPI_EXE` 可用时，调用 `agentapi send-message` 向所属会话推送结构化 `<SYSTEM_MESSAGE>` 摘要（返回 `wakeArmed: true, wakeMode: 'push'`）；
      - 若任一前置条件不满足（开关关闭、缺少所有权验证、`agentapi` 不可用），优雅降级返回 `wakeArmed: false, wakeMode: 'schedule_fallback', wakeFallbackReason`，引导主对话使用单次 `schedule` 定时器。
  - `src/mcp/server.ts`（新增）：
    - 零第三方依赖 stdio JSON-RPC 2.0 MCP Server（支持 `initialize`、`notifications/initialized`、`tools/list`、`tools/call`、优雅关闭）；
    - 暴露 4 个标准工具：
      1. `aether_list_workers`：检查启用状态、默认目标/锁定状态、权限上限、唤醒能力、本机 Codex/Claude 状态与模型目录、Direct-API 供应商列表、当前运行中与近期 Worker 列表；
      2. `aether_ask`：快速单轮问答/二审；
      3. `aether_worker_run`：自治工作区子智能体启动、续跑或 `waitOnly` 取回结果；
      4. `aether_wait_workers`：单批或多 Worker 并发等待与合并唤醒装弹。
  - `src/sidecar/main.ts`：
    - 启动轻量本地唤醒中继（仅监听 `127.0.0.1` 临时端口 + 随机 bearer token 写入 `0600` 运行时文件），由 MCP Server 在 Worker 完成时请求 Sidecar 代发 `ANTIGRAVITY_AGENTAPI_EXE agentapi send-message`（复用 Sidecar 持有的 `ANTIGRAVITY_LS_ADDRESS` 与 `ANTIGRAVITY_AGENTAPI_EXE` 环境变量）。
  - 插件清单与构建安装闭环：
    - 新增根目录 `mcp_config.json`（声明 `mcpServers.aether` 指向 `./dist/mcp/server.mjs`，设 `NODE_USE_ENV_PROXY: "0"`）；
    - 新增根目录 `hooks.json`（声明 `agy-aether/external-wakeup`，`PreToolUse` 精准匹配 `aether_(worker_run|wait_workers)` 与针对 `aether_*` 的 `call_mcp_tool`，由 `scripts/install.mjs` 写入当前已安装插件路径与 Node/Helper 路径）；
    - 新增 `skills/external-subagent/SKILL.md`（清晰说明何时委派、4 个 `aether_*` 工具用法、零轮询唤醒与 `schedule` 降级规范）；
    - 更新 `scripts/build.mjs`（新增 `dist/mcp/server.mjs`、`dist/mcp/wakeup-hook.mjs`、`dist/cli/fork-session.mjs` 打包目标）、`scripts/install.mjs`（同步复制 `mcp_config.json`、生成路径解析后的 `hooks.json`、复制 `skills/` 与全部 `dist/` 产物）与 `scripts/doctor.mjs`（增加 MCP/Hook/Keychain/CLI 诊断项）。
- **核心边界与单测矩阵（`tests/`）**：
  - `tests/worker-manager.test.ts`：同步快任务、后台异步、`wait_workers(until: 'all' | 'any')`、会话续跑、超时与子进程回收、批量合并防重复唤醒。
  - `tests/wakeup.test.ts`：`PreToolUse` Hook stdin 解析与 TTL 过期清理、所有权未验证时降级 `schedule_fallback`、Sidecar 唤醒中继鉴权校验（拒绝无 token 请求）、mock `agentapi` 推送与失败重试。
  - `tests/mcp-server.test.ts`：真实 stdio JSON-RPC 往返测试（`initialize`、`tools/list`、`tools/call` 覆盖 4 个工具、禁用态拦截、锁定默认目标回落与越权拦截）。
  - `tests/cli.test.ts`：补充验证 `build` / `install:local` / `doctor` 完整产出与校验 `mcp_config.json`、`hooks.json`、`skills/`。

---

## 4. M3 质量门禁与实机验收清单（macOS）

每个子切片均须先串行通过全部自动化门禁：

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm test && pre-commit run --all-files
```

三个子切片全部完成后，在真实 Antigravity Desktop 窗口执行以下端到端验收：

1. **分支会话**：在多轮对话任意历史回复点击「分支会话」，确认自动命名为「`<原标题> (分支)`」并跳转至新会话，包含截至该轮的完整上下文且原会话与磁盘文件无损；在包含原生子智能体的会话上同样可成功分支；在对话中通过 `branch-session` Skill 指定轮次号成功创建分支。
2. **消息原位编辑**：点击历史用户消息「编辑」，在气泡内修改文本后 `Cmd+Enter` 提交，确认仅撤回后续对话、工作区文件无改动且自动重发生成新回复；在 Agent 运行中点击编辑被安全提示拦截；关闭 `workflow.branchSession` / `workflow.messageEdit` 后按钮立即消失、无 DOM 残留。
3. **外部子智能体套件**：
   - 在设置弹窗「外部子智能体」页查看本机 Codex / Claude CLI 状态，新建并测试一个 Direct-API 供应商，确认 `providers.json` 与日志中均无明文 API 密钥；
   - 在 Antigravity 对话中调用 `aether_list_workers`、`aether_ask` 与 `aether_worker_run`（覆盖本机 Codex CLI / Claude CLI / Direct-API），验证后台执行完成后的原生 `<SYSTEM_MESSAGE>` 零轮询唤醒与 `aether_wait_workers` 批量结果回收；
   - 验证同时开启 `agy-powertools` 与 `agy-aether` 时 MCP 工具与 `PreToolUse` Hook 互不干扰。
