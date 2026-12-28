# M7 详细执行计划（m7-plan.md）

本文档为 `agy-aether` **M7 阶段（重发消息 Skill 修复与宿主容错、草稿跨刷新防丢、对话阅读体验升级、单请求掉缓存/压缩标记、输入框 Git 分支栏、应用内分发与更新）** 的产品与技术执行计划书。

本文档基于 `v0.4.0` 现状、[tmp/todo.txt](../tmp/todo.txt) 与 [tmp/long_input.png](../tmp/long_input.png) 逐项对齐形成，供后续执行代理（主代理 / 外部子智能体 / `codex-delegation` 隔离 worktree）按切片独立开发与验收，严格遵循 [AGENTS.md](../AGENTS.md)、[docs/spec.md](spec.md)、[docs/architecture.md](architecture.md) 与 [.agents/skills/aether-ui-standards/SKILL.md](../.agents/skills/aether-ui-standards/SKILL.md)。

---

## 1. 已对齐的核心产品决策

| 切片     | 模块名称                                                      | 目标分支                              | 核心交付摘要                                                                                                                                                          |
| :------- | :------------------------------------------------------------ | :------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M7.1** | 关键缺陷修复（重发 Skill + 侧栏无限滚动）+ 宿主容错与兼容矩阵 | `fix/m7-1-core-fixes-and-compat`      | 修复原位编辑重发无法触发 Skill；修复虚拟滚动侧栏被强制 `flow` 改写导致滑到底部瞬移回顶；建立单模块沙箱熔断、宿主版本探测与 `docs/compatibility.md` 兼容矩阵           |
| **M7.2** | 草稿跨刷新 / 重启防丢                                         | `feat/m7-2-draft-persistence`         | Sidecar 原子落盘 `drafts.json`（`0600`，50 条 / 7 天自动清理），同时覆盖主输入框与原位编辑草稿；刷新/重启且输入框为空时静默回填并附带可一键「清空」的轻量 Toast       |
| **M7.3** | 对话阅读体验升级（长代码块 / 行内 Diff / 多行消息）           | `feat/m7-3-chat-reading-ux`           | 长代码块超阈值（默认 25 行）自动折叠 + 展开吸顶操作栏；行内 Diff 低饱和色底 + 左侧 2px 色条 + 长未改上下文折叠；多行用户消息放宽至 ~12 行 + 明确「展开全部/收起」按钮 |
| **M7.4** | 单请求掉缓存 / 压缩标记 + 输入框 Git 分支栏                   | `feat/m7-4-cache-markers-and-git-bar` | 异常轮次底栏末尾追加「掉缓存」（琥珀）/「已压缩」（柔紫）微徽标 + 悬停对比 Tooltip；输入框轻量 Git 分支胶囊（展示改动微数、点击搜索切换本地分支、识别 Worktree 占用） |
| **M7.5** | 应用内分发与更新闭环（GitHub Releases）                       | `feat/m7-5-in-app-updater`            | Stable 单渠道自动/手动检查更新 + 更新日志展示 + 一键下载预构建包 + `SHA256SUMS.txt` 校验 + 原子替换 + 启动失败自动回滚（`dev` 软链模式自动保护不覆盖）                |

---

## 2. 跨切片配置契约与架构红线

### 2.1 `src/shared/config.ts` 新增配置字段（向后兼容）

```ts
// 1. 阅读体验增强（reading.* 或挂入 workflow / appearance，推荐独立 reading 分组）
reading: {
  codeBlockCollapse: boolean; // 长代码块吸顶折叠；默认 true
  codeBlockCollapseLines: number; // 触发折叠行数阈值（15..80）；默认 25
  inlineDiffDenoise: boolean; // 行内 Diff 视觉降噪；默认 true
  userMessageExpand: boolean; // 多行用户消息放宽高度 + 展开/收起按钮；默认 true
  userMessagePreviewLines: number; // 多行用户消息默认预览行数（6..24）；默认 12
}

// 2. 工作流增强（workflow.* 扩展）
workflow: {
  // 既有字段保留...
  draftPersistence: boolean; // 草稿跨刷新/重启防丢；默认 true
  composerGitBar: boolean; // 输入框 Git 分支栏；默认 true
}

// 3. 遥测异常标记（telemetry.* 扩展）
telemetry: {
  // 既有字段保留...
  showTurnAnomalyBadges: boolean; // 每轮底栏掉缓存/压缩微徽标；默认 true
}

// 4. 运行时与更新（runtime.* 扩展）
runtime: {
  autoRelaunchWithDebugPort: boolean;
  autoCheckUpdates: boolean; // 启动/定时后台检查 GitHub Releases 更新；默认 true
}
```

### 2.2 架构、安全与性能红线

- **单向分层与零第三方运行时依赖**：`src/shared/`（纯类型与纯函数，零 Node/DOM）→ `src/core/` → `src/cdp/`、`src/injected/`（纯浏览器 API）、`src/mcp/` → `src/sidecar/`；`package.json` `dependencies` 保持为空，更新下载使用 Node 22 原生 `fetch`。
- **隐私红线**：`drafts.json` 严格设 `0600` 权限，**严禁将草稿原文写入日志或诊断摘要**；Git 命令仅走 `execFile` 参数数组（严禁 shell 拼接），防命令注入。
- **0-FPS 空闲红线**：Git 状态不轮询（仅在会话切换、窗口聚焦或面板打开时按需刷新并带冷却防抖）；代码块/Diff/多行用户消息折叠纯 CSS + 事件驱动，零常驻定时器或 `rAF`。
- **UI 规范一致**：严格遵循 [.agents/skills/aether-ui-standards/SKILL.md](../.agents/skills/aether-ui-standards/SKILL.md)，零 `innerHTML`，全部注入节点标记 `data-aether-ui="..."` 并受 `MutationObserver` 忽略保护。

---

## 3. 分切片执行计划

---

### 切片 M7.1：关键缺陷修复（重发 Skill + 侧栏无限滚动）+ 宿主升级容错与兼容矩阵

- **目标分支**：`fix/m7-1-core-fixes-and-compat`
- **子项 A：修复原位编辑重发消息无法触发 Skill**
  - **已定位根因**：[session-actions.ts](../src/injected/session-actions.ts#L788-L798) 在 `revertToIndex` 后直接调用底层 `sendMessage({ items: replaceUserMessageText(payload.items, text) })`，绕过了宿主输入框的斜杠命令 / Skill 解析管线；[selectors.ts](../src/injected/selectors.ts#L1004-L1021) 的 `replaceUserMessageText()` 只产出纯文本 `chunk: { case: 'text', value: text }`，不会把 `/skill` 转为宿主所需的 Skill / SlashCommand 结构化 item。
  - **修复方案**：
    1. **优先保留并还原原消息中的非文本 Skill / SlashCommand item**：在 `readUserMessagePayload()` 中准确识别并保留既有 Skill / Workflow / Mention item（在编辑态向用户呈现可读文本占位如 `/skill-name`，删除占位则同步移除对应 item，保留则保留原结构化 item）；
    2. **编辑时新输入 `/<name>` 触发 Skill**：
       - 在 `findHostSessionServices()` 中探测宿主斜杠命令/Skill 解析器或富文本输入框提交能力；
       - 当编辑文本包含新的 `/<command>`（非文件路径、位于行首或空白后）时：优先通过宿主 Skill/SlashCommand 注册表构造对应的结构化 item 后调用 `sendMessage`；若宿主未暴露注册表构造器，则在 `revertToIndex` 完成后安全回退到**通过宿主输入框写入并触发提交**的兜底路径（等待撤回完成 → 注入编辑文本与原附件 → 触发宿主斜杠解析与发送），确保 `/skill` 能被 Antigravity 宿主真实识别并注入 `<SKILL>` 上下文；
       - 任何路径失败均保持既有 `drafts` 失败恢复横幅，不丢用户编辑内容。
- **子项 B：修复启用 Aether 后左侧侧边栏滑到底部瞬移回顶（无限滚动）**
  - **已定位根因**：
    - Antigravity 侧栏列表采用虚拟滚动（`@tanstack/react-virtual`：`data-index` + 子项 `position: absolute; transform: translateY(...)` + 外层定高 `height: totalSize`），DOM 中仅渲染当前视口附近窗口的条目。
    - [partitions-ui.ts](../src/injected/partitions-ui.ts#L82-L89) 对该虚拟列表容器强加 `[data-aether-partition-flow]`，把容器改成 `height: auto !important; display: flex !important; flex-direction: column !important;` 并把所有子项强制 `position: static !important; transform: none !important;`；同时 [sidebar-enhancements.ts](../src/injected/sidebar-enhancements.ts#L361) 与折叠分组使用 `display: none !important` 隐藏行。
    - 结果：向下滚动时虚拟列表卸载顶部行并挂载底部行，但被 `transform: none` + `height: auto` 强行叠回容器顶部、总高度骤缩，浏览器随即将 `scrollTop` 钳制回滚，触发虚拟列表重新挂载顶部行，形成「滑到底部 → 瞬移回顶部」的无限滚动循环。
  - **修复方案**：
    1. **虚拟滚动容器识别与零破坏重排**：
       - 区分「非虚拟普通流式列表」与「虚拟滚动列表（存在 `data-index` 子项或绝对定位 `translateY` + 虚拟总高）」；
       - 在虚拟滚动模式下，**禁止**将容器覆盖为 `height: auto !important` 或强行剥离所有子项的虚拟定位；改用两种安全策略之一（按宿主 Fiber 可得性择优）：
         - **优先方案（虚拟器数据/位置协同）**：在非虚拟区或顶部独立挂载「分组」区块（置于虚拟列表容器之前而非强行改写虚拟列表自身 Flex 流），对原虚拟列表内已归入分组的项目或超限会话行采用稳定的几何占位/偏移补偿或与虚拟滚动容器高度解耦，确保 `scrollHeight` 与 `scrollTop` 保持单调稳定；
         - **防回弹保护**：禁止对虚拟列表内的 `data-index` 子项直接 `display: none !important` 触发虚拟器 `ResizeObserver` 误测为 `0px` 高度导致剧烈重算；并验证 `scrollTop` 在快速滚到底部及回滚全过程中无跳变、无瞬移、无重复循环加载；
    2. **关闭分组与项目限制时完全无侵入**：当 `projectPartitions` 与 `sidebarProjectLimit` 未改动侧栏布局时，不对侧栏列表施加任何 `flowAttribute` 样式。
- **子项 C：宿主升级容错与兼容矩阵**
  - **单模块沙箱与自动熔断（`src/injected/index.ts` + `src/shared/compat.ts`）**：
    - 为每个 `RendererModule` 分配稳定 ID（`style`、`i18n`、`settings`、`telemetry`、`worker-progress`、`partitions`、`session-actions`、`model-picker`、`sidebar-enhancements`、`sidebar-status-icons`、`turn-outline`、`file-context-menu`、`ambient-backdrop`、`working-glow`、`smooth-caret`、`mascot-rig` 等）；
    - 在 `index.ts` 中用统一隔离包装器执行 `mount()` / `update()` / `unmount()`，维护每模块运行态 `healthy | degraded | disabled` 与错误计数（滑动窗口如 10s 内异常 ≥ 3 次自动熔断：尝试安全 `unmount()` 清理残余 DOM，标记 `degraded` 并记录简短脱敏原因，**绝不牵连其余模块**）；
    - 模块首次进入 `degraded` 时发出一次性轻量 `Toast`（如「部分界面增强模块已自动降级，可在设置中查看状态」），不重复刷屏。
  - **宿主版本探测与兼容矩阵**：
    - Sidecar 探测本机 Antigravity 客户端版本（macOS 读取 `Antigravity.app/Contents/Info.plist` 的 `CFBundleShortVersionString`，降级读 CDP `/json/version`）；
    - 新增 `src/shared/compat.ts` 定义 `VERIFIED_HOST_RANGE`（如已验证最低/最高宿主版本）与兼容状态判定纯函数（`verified | unverified-newer | unsupported-older | unknown`）；
    - 新增 `docs/compatibility.md` 维护 Aether 版本 ↔ Antigravity 宿主版本 ↔ 各核心模块 DOM 契约的兼容矩阵；
    - 在设置弹窗「系统与启动」中新增轻量**「兼容性与模块健康」**状态展示（显示当前宿主版本、已验证范围与各模块健康汇总；未验证新版不阻断加载；同步纳入「复制诊断摘要」便于排查问题）。

- **新增 / 修改文件**：
  - `src/shared/compat.ts`（新增）、`src/shared/protocol.ts`
  - `src/core/host-version.ts`（新增，或并入 `src/cdp/macos-launcher.ts`）
  - `src/injected/selectors.ts`、`src/injected/session-actions.ts`、`src/injected/partitions-ui.ts`、`src/injected/sidebar-enhancements.ts`、`src/injected/index.ts`、`src/injected/settings-modal.ts`
  - `src/sidecar/main.ts`
  - `docs/compatibility.md`（新增）
- **核心单测矩阵（`tests/`）**：
  - `tests/session-actions.test.ts`：覆盖原消息含 Skill item 编辑后保留、删除 `/skill` 同步移除 item、编辑新输入 `/skill` 正确构造结构化 item 或触发宿主提交兜底、普通无 `/` 消息仍走高速直发。
  - `tests/partitions-ui.test.ts` & `tests/sidebar-enhancements.test.ts`：新增虚拟滚动列表（模拟 `data-index` + `translateY` + 滚动窗口动态挂载/卸载）回归测试，断言滚动到底部过程中容器高度与 `scrollTop` 稳定不回弹、不破坏虚拟定位、不发生瞬移回顶。
  - `tests/compat.test.ts`（新增）：覆盖单模块异常隔离与 3 次熔断自动卸载不影响兄弟模块、一次性降级 Toast 去重、宿主版本范围比对与诊断摘要输出。

---

### 切片 M7.2：草稿跨刷新 / 重启防丢

- **目标分支**：`feat/m7-2-draft-persistence`
- **核心设计方案**：
  1. **Sidecar 本地原子存储（`src/core/drafts-store.ts`）**：
     - 持久化路径：`~/.gemini/antigravity/sidecar_data/agy-aether/drafts.json`（`atomicWrite`，权限 `0600`）；
     - 数据结构按作用域键区分：`composer:<conversationId>`（主聊天输入框，新会话用 `composer:new:<workspaceKey>`）与 `edit:<conversationId>:<stepIndex>`（原位编辑草稿）；
     - 写入时自动执行有界清理：最多保留最近 **50** 条、自动淘汰超过 **7 天**的过期条目，单条文本上限 `256 KiB`；文件损坏时安全隔离重建，不阻塞启动。
     - 扩展 `src/shared/protocol.ts` 新增 RPC：`drafts:get`（按 key 读取）、`drafts:save`（保存/更新）、`drafts:delete`（发送成功后立即删除）。
  2. **渲染端自动采集与安全恢复（`src/injected/draft-guard.ts` + `session-actions.ts`）**：
     - **采集**：监听主输入框（`contenteditable` / `textarea`）的 `input` 与 `compositionend` 事件，节流 `400ms` 调用 `drafts:save`；当输入框内容被清空或监测到消息成功发出（提交按钮 / Enter 发送且输入框归空）时立即调用 `drafts:delete`；
     - **恢复**：窗口初始化、会话切换或 `Cmd+R` 重载后，向 Sidecar 查询当前会话草稿；**仅当目标输入框当前完全为空**且草稿非空时，通过兼容 React/Lexical 的安全写入方式静默回填草稿，并弹出一条带**「清空」**动作按钮的轻量 `Toast`（如「已恢复上次未发送草稿 · 清空」）；
     - **原位编辑草稿打通**：`session-actions.ts` 在原位编辑输入或重发失败时同步写入 `drafts-store`，刷新重启后回到该会话仍可看到恢复横幅并一键继续编辑；
     - **隐私与开关**：受 `workflow.draftPersistence` 控制（关闭时立即停止采集与恢复，且不主动删已有文件或提供设置页一键清空草稿按钮）；草稿内容绝不进入日志与诊断输出。

- **新增 / 修改文件**：
  - `src/core/drafts-store.ts`（新增）、`src/core/paths.ts`
  - `src/shared/config.ts`、`src/shared/protocol.ts`
  - `src/sidecar/main.ts`
  - `src/injected/draft-guard.ts`（新增，`RendererModule`）、`src/injected/session-actions.ts`、`src/injected/index.ts`、`src/injected/settings-modal.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/drafts-store.test.ts`（新增）：原子写入与 `0600` 权限、50 条容量 LRU 淘汰、7 天过期清理、损坏 JSON 容错。
  - `tests/draft-guard.test.ts`（新增）：节流保存、发送清空、刷新后空框自动回填 + Toast「清空」撤销、非空框绝不覆写、原位编辑草稿跨重载恢复与 `unmount()` 零残留。

---

### 切片 M7.3：对话阅读体验升级（长代码块吸顶折叠 + 行内 Diff 降噪 + 多行用户消息展开）

- **目标分支**：`feat/m7-3-chat-reading-ux`
- **子项 A：长代码块吸顶折叠（`reading.codeBlockCollapse` + `reading.codeBlockCollapseLines`）**
  - **识别与保护**：扫描助手回复内的代码容器（`pre` / `[data-testid='code-block']` / `.code-block`，**严格排除 `.xterm` 终端与 `.monaco-editor`**），统计代码行数。
  - **默认折叠态**：当行数超过 `codeBlockCollapseLines`（默认 `25`，设置可调 `15–80`）且用户未手动展开过该块时，自动收敛至约 `12` 行预览高度，底部叠加主题自适应柔和渐隐遮罩与居中/右侧**「展开全部（共 N 行）▾」**按钮。
  - **展开吸顶栏**：展开后在代码块顶部挂载轻量 `position: sticky; top: 0;` 操作栏（`data-aether-ui="code-sticky-bar"`，磨砂半透明背景 + 细底边，含：语言标签、总行数、`收起 ▴`、`复制` 按钮）；
    - 点击 `收起` 时平滑折叠并检查块顶是否已滚出视口上方——若是则 `scrollIntoView({ block: 'nearest' })` 锚定回代码块顶部，避免视野丢失；
    - 记录该代码块的手动展开/收起状态（WeakMap / 稳定节点标记），防止流式输出更新或 DOM 重绘时把用户已展开的代码块强行折回去。
- **子项 B：行内 Diff 视觉降噪（`reading.inlineDiffDenoise`）**
  - **低侵入语义视觉降噪**：通过作用域 CSS（`html[data-aether-diff-denoise]`）与轻量 DOM 标注，对对话中的行内 Diff / 变更视图进行柔和降噪：
    - 大幅压低增/删行整行背景饱和度（明暗双主题 `light-dark()` 低饱和淡绿/淡红底，提升代码语法高亮可读性），并在行首叠加 `2px` 清晰语义色条（新增柔绿、删除柔红）；
    - 弱化双栏/单栏行号与未改动上下文行的视觉权重（如行号 `opacity: 0.45`、未改行微降对比度），去掉冗余内边框并适度收紧行高；
    - **长未改上下文折叠**：对连续超过阈值（如 `> 8` 行）的纯未改动上下文行段，保留首尾各 2 行可见，中间收纳为单行轻量提示条（`··· 展开 N 行未改动上下文 ···`），点击原地展开，关闭开关即时 100% 还原原生样式与行。
- **子项 C：多行用户消息查看体验优化（对应 [tmp/long_input.png](../tmp/long_input.png)，`reading.userMessageExpand` + `reading.userMessagePreviewLines`）**
  - **痛点解决**：Antigravity 原生把多行已发用户消息在 ~5–6 行处用渐隐遮罩截断且缺少显眼展开控件。
  - **实现方案**：
    - 通过作用域 CSS 与轻量控制器接管 `[data-testid='user-message-bubble']` 内的内容截断限制：解除宿主生硬的 5 行 `max-height` 与渐隐 `mask-image`，将默认预览高度放宽至 `userMessagePreviewLines`（默认 `12` 行，可在设置中调整 `6–24` 行）；
    - 仅当用户消息实际渲染高度超出预览高度时，在气泡底部柔和过渡处挂载清晰的**「展开全部（共 N 行）▾」**无边框幽灵按钮；点击后完全展开显示全部文本无遮罩，按钮切换为**「收起 ▴」**；
    - **原位编辑无缝兼容**：当用户点击该消息的「编辑」按钮（`[data-aether-editing-bubble]` 激活）时，自动隐藏展开/收起按钮并解除高度限制，退出编辑后恢复原状态；绝不遮挡原生底部时间戳与 `复制 / 撤回 / 编辑` 操作栏。

- **新增 / 修改文件**：
  - `src/shared/config.ts`
  - `src/injected/chat-reading-ux.ts`（新增，`RendererModule`，可按子功能拆分为内部干净控制器或并列轻量模块）
  - `src/injected/style-engine.ts`、`src/injected/selectors.ts`、`src/injected/index.ts`、`src/injected/settings-modal.ts`（在「字体与排版」或「工作流与分组」新增「对话阅读体验」卡片）
- **核心单测矩阵（`tests/`）**：
  - `tests/chat-reading-ux.test.ts`（新增）：
    - 长代码块阈值折叠、用户手动展开抗流式重绘、吸顶栏收起锚定、`.xterm` 严格排除；
    - 行内 Diff 降噪类挂载、连续长未改上下文折叠与点击展开、关闭开关完全还原；
    - 多行用户消息放宽 12 行预览、超出显示展开/收起按钮、进入 `[data-aether-editing-bubble]` 原位编辑时自动让位、`unmount()` 零残留。

---

### 切片 M7.4：单请求掉缓存 / 压缩标记 + 输入框 Git 分支栏

- **目标分支**：`feat/m7-4-cache-markers-and-git-bar`
- **子项 A：单请求掉缓存 / 压缩标记（`telemetry.showTurnAnomalyBadges`）**
  - **纯函数判定契约（`src/shared/telemetry.ts` + `src/core/transcript-parser.ts`）**：
    - 在 `TurnMetrics` 中新增可选诊断字段：
      - `compacted?: boolean`（该轮内或紧邻该轮之前发生 `CHECKPOINT` 上下文压缩）；
      - `cacheDropped?: boolean`（同一模型、与上一轮间隔 `< 5 分钟`、上一轮缓存命中率 `≥ 50%` 且上一轮输入 `≥ 2000 Token`、未发生压缩，但本轮缓存命中率骤降 `≥ 30` 个百分点且低于 `35%`）；
      - `anomalyDetail?: { prevCacheHitRate?: number; gapMs?: number; prevContextTokens?: number; afterContextTokens?: number; manualCompaction?: boolean }`（供悬停 Tooltip 展示对比数据与压缩来源）。显式 `/compact` 的检查点归入随后第一轮助手回复，中间的空轮次保留该标记。
  - **渲染呈现（`src/injected/telemetry-ui.ts`）**：
    - 正常轮次完全零变化；仅在 `compacted` 或 `cacheDropped` 为真且开关开启时，在每轮回复底栏指标末尾追加极轻语义微徽标：
      - `掉缓存`（柔琥珀色胶囊/文字徽标，悬停 Tooltip 如：`短间隔掉缓存：距上轮 1m18s，缓存命中率 89% → 12%`）；
      - `已压缩`（柔紫色徽标，悬停 Tooltip 区分「手动触发上下文压缩」与「本轮触发上下文压缩」，有数据时显示压缩前后的 Token）。
- **子项 B：输入框 Git 分支栏（`workflow.composerGitBar`）**
  - **Sidecar Git 服务（`src/core/git-service.ts`）**：
    - 全部基于 `execFile('git', [...], { cwd, timeout: 3000 })` 无 shell 注入风险，带并发去重与短缓存（2s）：
      - `git:status` 返回当前分支名（含 detached HEAD 短 SHA）、暂存状态计数、`dirtyCount` 和远端领先落后数（`ahead` / `behind`）。从同一份 porcelain v2 输出统计 `added`、`modified`、`deleted`，每个路径按删除、新增、更改的优先级归类，未跟踪文件计为新增，三类之和等于 `dirtyCount`；
      - `git:listBranches`：列出所有本地分支，并解析 `git worktree list --porcelain` 标记出**已被其他 Worktree 占用的分支及其路径**；
      - `git:checkout`：安全切换本地分支（目标分支被其他 Worktree 占用时直接拒绝并返回清晰提示；若因本地未提交改动导致切换冲突，返回友好错误原因，**严禁 `--force` 丢弃用户改动**）。
  - **渲染端轻量分支胶囊与切换面板（`src/injected/git-branch-bar.ts`）**：
    - **挂载与避让**：绝对定位于输入栏卡片顶边左侧。通过 `data-aether-git-inset` 和 `aether:composer-top-inset-change` 让桌宠和抛球向右避让。检测到待处理的提问、审批或与胶囊区域重叠的宿主浮层时，关闭分支面板并释放轨道，浮层消失后使用已有状态恢复。非 Git 目录、工作区未知或关闭开关时隐藏分支栏并恢复全宽轨道；
    - **工作区识别**：优先读取宿主的浅层会话 Fiber。在同一路由和会话中，输入框仍在而工作区暂时无法解析时，沿用已确认的路径。普通历史消息的 DOM 变更只在影响已知会话、工作区或流式状态时重新解析工作区；
    - **常态展示**采用悬浮磨砂胶囊，依次显示分支图标、分支名（超长省略）、下拉箭头、分割线和变更方格。各类每 10 个文件占一格，最多五格。超限时每个非零类别先占一格，剩余格按原始变更数占比用最大余数法分配。干净时显示三个灰色窄方格。悬停提示与无障碍标签依次显示项目名、分支名和工作区状态；
    - **点击弹出紧凑面板（`data-aether-ui="git-branch-popover"`）**：
      - 顶区展示工作区目录名、新增/更改/删除计数、暂存数、领先/落后数和手动刷新图标；
      - 中区：本地分支即时搜索框 + 分支列表（当前分支高亮对勾；被其他 Worktree 占用的分支显示「Worktree 占用」标签与路径 Tooltip 并禁用切换防报错）；
      - 切换成功后刷新胶囊状态并弹成功 `Toast`，失败弹错误 `Toast`。
    - **零空闲功耗**：无常驻轮询定时器；仅在会话切换、打开面板、窗口重新聚焦（带 ≥5s 冷却）或完成一轮对话后按需刷新一次。

- **单层输入卡片**：`style-engine.ts` 在插件启用时移除包含内卡的外槽背景、边框、内边距、阴影及焦点环。外槽继续作为流光、桌宠和 Git 胶囊的定位容器。`custom.css` 在此样式槽之后加载，禁用插件或卸载时移除样式槽。

- **新增 / 修改文件**：
  - `src/shared/telemetry.ts`、`src/shared/config.ts`、`src/shared/protocol.ts`
  - `src/core/transcript-parser.ts`、`src/core/git-service.ts`（新增）
  - `src/sidecar/main.ts`
  - `src/injected/telemetry-ui.ts`、`src/injected/git-branch-bar.ts`（新增，`RendererModule`）、`src/injected/index.ts`、`src/injected/settings-modal.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/transcript-parser.test.ts` & `tests/telemetry-ui.test.ts`：覆盖短间隔同模型掉缓存判定、换模型/超时/压缩时不误报掉缓存、`CHECKPOINT` 压缩标记、底栏微徽标与 Tooltip 渲染。
  - `tests/git-service.test.ts`（新增）：在临时 Git 仓库中验证状态解析、多 Worktree 占用识别与拦截、正常分支切换、冲突安全拒绝不丢改动、非 Git 目录优雅返回 `null`。
  - `tests/git-branch-bar.test.ts`（新增）：胶囊渲染、干净态三灰格、悬停提示与无障碍标签顺序、非 Git 隐藏、搜索过滤分支、Worktree 占用禁用态、聚焦冷却刷新与 `unmount()` 零残留。
  - `tests/style-engine.test.ts`：验证双层输入框外槽样式、`custom.css` 层叠顺序与停用清理。

---

### 切片 M7.5：应用内分发与更新闭环（GitHub Releases）

- **目标分支**：`feat/m7-5-in-app-updater`
- **核心设计方案（对齐 `scripts/package-release.mjs` 与 `.github/workflows/release.yml` 现有发行包产物）**：
  1. **更新检测服务（`src/core/updater.ts`）**：
     - 仅对接 GitHub Releases **Stable 单渠道**（过滤 `draft` 与 `prerelease`，按 SemVer 2.0.0 严格比对 `latestTag > currentVersion`）；
     - 支持启动后延迟检查（防抢占冷启动资源）+ 12 小时节流缓存（持久化至 `dataDir/update-state.json`）+ 手动点击「检查更新」强制刷新；网络超时（8s）或离线静默降级不打扰用户。
  2. **下载、SHA-256 校验与原子安装**：
     - 从目标 Release 资产中匹配 `agy-aether-<tag>.tar.gz`（macOS/Linux 优先，Windows 回退 `.zip`）与 `SHA256SUMS.txt`；
     - 使用 Node 22 原生 `fetch` 流式下载至 `dataDir/.update-staging/`，实时汇报下载进度；
     - 强制校验下载包 SHA-256 与 `SHA256SUMS.txt` 一致（校验失败立即删除暂存包并报错中止）；
     - 安全解压并校验包内结构完整性（校验必需产物 `dist/sidecar/main.mjs`、`dist/injected/bundle.js`、`plugin.json`、`hooks.json`，拒绝绝对路径、`..` 路径穿越与非法符号链接），重写 `hooks.json` 的本机节点路径（复用 `scripts/install.mjs` 逻辑）；
     - **`dev` 软链模式保护**：若检测到 `~/.gemini/config/plugins/agy-aether` 为软链（开发模式），严禁自动覆盖安装，仅允许检查更新并展示最新版本号与 Release 链接。
  3. **零强退切换与启动失败自动回滚**：
     - 原子替换 `~/.gemini/config/plugins/agy-aether` 时将上一版本目录保留至 `~/.gemini/config/.aether-rollback/`，并写入待验证标记 `dataDir/.pending-update.json`（含新版本与旧版路径）；
     - 复用 M5.1 机制向当前 Sidecar 触发优雅自重启（不强退 Antigravity 桌面客户端）；
     - 新版 Sidecar 启动并成功连接 CDP / 完成初始化后，清除 `.pending-update.json` 并清理旧版备份；若新进程在启动阶段异常崩溃或被看门狗检测到未通过健康校验，自动把 `.aether-rollback/` 原子还原回插件目录，确保更新绝不把插件弄坏。
  4. **设置页「关于与更新」UI（`src/injected/settings-modal.ts`）**：
     - 在「系统与启动」页顶部/底部整合版本与更新卡片：显示当前版本、上次检查时间、「自动检查更新」开关、「检查更新」五态按钮；
     - 发现新版本时展示版本号、发布日期、精简更新日志（纯文本安全渲染，零 `innerHTML`）与「立即更新」按钮（带进度状态提示与更新完成 Toast）；有新版本时在设置触发图标旁可选显示极轻圆点提醒。

- **新增 / 修改文件**：
  - `src/core/updater.ts`（新增）、`src/core/paths.ts`
  - `src/shared/config.ts`、`src/shared/protocol.ts`（新增 `updater:status`、`updater:check`、`updater:install` RPC 与 `updater:progress` PushEvent）
  - `src/sidecar/main.ts`
  - `src/injected/settings-modal.ts`、`src/injected/index.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/updater.test.ts`（新增）：
    - Mock GitHub Releases API 校验 SemVer 比较、跳过 draft/prerelease、12h 节流与离线降级；
    - 校验 `SHA256SUMS.txt` 匹配通过与篡改哈希拦截；
    - 校验恶意路径穿越 tar/zip 拦截、`dev` 软链模式禁止覆盖；
    - 模拟新版启动失败触发 `.aether-rollback/` 自动原子回滚与成功启动后清理备份。

---

## 4. 实施顺序与协作建议（给执行 Agent）

推荐按 **M7.1 → M7.2 → M7.3 → M7.4 → M7.5** 依次在独立分支开发与验收：

1. **M7.1** 最先修掉影响日常高频使用的「重发消息无法触发 Skill」Bug，并建立单模块熔断与宿主兼容防线，为后续所有新模块提供安全沙箱底座；
2. **M7.2** 落地草稿防丢后，用户高频写作与原位编辑彻底无后顾之忧；
3. **M7.3** 集中打磨三项对话阅读质感（长代码块吸顶折叠 + 行内 Diff 降噪 + 多行用户消息放宽展开），统一复用 `chat-reading-ux` 样式与 DOM 保护机制；
4. **M7.4** 交付掉缓存/压缩精准诊断标记与轻量 Git 分支切换胶囊；
5. **M7.5** 闭环应用内自动校验更新与失败回滚，随后即可进入下一个版本发版准备。

---

## 5. 统一质量门禁与 macOS 实机验收清单

### 5.1 每个切片必过自动化门禁

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm test && pre-commit run --all-files
```

### 5.2 全量完成后 macOS 真机端到端验收

1. **重发 Skill、侧栏滚动与宿主容错（M7.1）**：
   - 编辑一条普通历史消息并在开头加入 `/grill-me`（或已有 Skill）点击重发，确认宿主真实触发对应 Skill 而非纯文本；
   - 在项目和会话较多的侧边栏中从顶到底连续快速滚动与缓慢拖动滚动条，确认能平稳停留在底部，绝不再出现滑到底部瞬移回顶或无限滚动现象（同时验证分组折叠与项目展示条数限制均正常）；
   - 打开设置页「系统与启动」，确认正确显示本机 Antigravity 版本、兼容状态与各模块健康汇总；人为制造单模块异常，确认仅该模块降级并弹出一次性 Toast，其余功能不受影响。
2. **草稿跨刷新/重启防丢（M7.2）**：
   - 在会话 A 输入一段草稿但不发送，按 `Cmd+R` 重载或重启 Antigravity，确认回到会话 A 后草稿自动回填且弹出可一键「清空」的 Toast；发送成功后刷新不再复现；验证原位编辑草稿同样跨刷新保留。
3. **对话阅读体验升级（M7.3）**：
   - 长代码块（>25 行）默认折叠至 12 行预览，展开后向下滚动时顶栏吸顶，点击「收起」自动回到块顶；`.xterm` 终端零受影响；
   - 行内 Diff 背景柔和且左侧带 2px 语义色条，超长未改上下文可折叠展开；
   - 发送一段 15+ 行的多行消息，确认不再在 5 行处生硬渐隐截断，默认清晰展示 ~12 行，点击「展开全部 / 收起」顺滑切换，点击「编辑」无缝进入原位编辑。
4. **掉缓存/压缩标记与 Git 分支栏（M7.4）**：
   - 验证触发上下文压缩或短间隔掉缓存的轮次底栏末尾显示对应微徽标与悬停对比数据，正常轮次零干扰；
   - 在 Git 仓库会话中确认输入框附近显示分支胶囊与脏改动数，点击可搜索切换本地分支，已被 `/tmp/codex-wt/...` 占用的 `idle` 等分支清晰标注「Worktree 占用」且安全拦截；非 Git 目录自动隐藏。
5. **应用内更新闭环（M7.5）**：
   - 在 `installed` 正式安装模式下点击「检查更新」验证 GitHub Releases 检测与更新日志展示；验证 SHA-256 校验与一键更新后无需强退客户端即可切换新版本；在 `dev` 软链模式下确认自动保护禁止覆盖仓库。
