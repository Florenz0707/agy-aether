# M8 详细执行计划（m8-plan.md）

本文档为 `agy-aether` **M8 阶段（界面与布局精修、桌宠 2.5 动态子宠与附件跃落、设置中心搜索与流式静默提醒、拖放建项目与大文件粘贴转引用）** 的产品与技术执行计划书。

本文档基于 `v0.5.0` 现状、[tmp/todo.txt](../../tmp/todo.txt) 与 [tmp/分组美化.png](../../tmp/分组美化.png) 逐项对齐形成，供后续执行代理（主代理 / 外部子智能体 / `codex-delegation` 隔离 worktree）按切片独立开发与验收，严格遵循 [AGENTS.md](../../AGENTS.md)、[docs/spec.md](../spec.md)、[docs/architecture.md](../architecture.md) 与 [.agents/skills/aether-ui-standards/SKILL.md](../../.agents/skills/aether-ui-standards/SKILL.md)。

---

## 1. 已对齐的核心产品决策

| 切片     | 模块名称                                            | 目标分支                              | 核心交付摘要                                                                                                                                                 |
| :------- | :-------------------------------------------------- | :------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M8.1** | 界面与布局精修（分组/Git/子智能体胶囊/轮次与搜索）  | `fix/m8-1-ui-layout-polish`           | 根治分组展开后卡片粘连并打磨留白与连续引导线；修复 Git 浮窗点开后二次偏移；子智能体胶囊简化为 `Codex · 运行中 1m40s`；轮次目录严格垂直居中并将搜索移至标题栏 |
| **M8.2** | 桌宠 2.5（动态召唤子智能体宠物 + 上传附件跃落陪伴） | `feat/m8-2-mascot-agents-and-drop`    | 主宠常驻映射主智能体，运行中子智能体动态召唤小号子宠（上限 3 只，按会话隔离，点击直达进度）并庆祝离场；拖/传图片与文档时主宠跃落至附件栏边缘陪伴             |
| **M8.3** | 设置中心跨组实时搜索 + 流式静默 / 疑似断流轻提醒    | `feat/m8-3-settings-search-and-stall` | 设置左侧栏顶部新增跨组实时搜索框（中英文/别名过滤 + 直达高亮）；Agent 运行中超阈值（默认 90s）无进展时在聊天栏展示温和「可能已断流」提示，恢复即消           |
| **M8.4** | 拖放与粘贴文件增强（拖文件夹建项目 + 粘贴转引用）   | `feat/m8-4-drop-and-paste-enhance`    | 从 Finder 拖入文件夹到侧边栏一键打开/新建本地项目；复制代码/文本或 >20 MiB 大文件后粘贴/拖入输入框自动转为宿主原生路径引用（独立开关，严守排除区）           |

---

## 2. 跨切片配置契约与架构红线

### 2.1 `src/shared/config.ts` 新增配置字段（向后兼容）

```ts
// 1. 桌宠 2.5（mascot.* 扩展）
mascot: {
  mode: 'off' | 'single' | 'dual';
  primary: MascotId;
  secondary: MascotId;
  interactive: boolean;
  patrol: boolean;
  scale: 'auto' | 'compact' | 'normal';
  // 新增：
  subagentSummon: boolean; // 运行中子智能体动态召唤小号子宠（最多 3 只）；默认 true
  attachmentHop: boolean; // 上传/拖拽图片和文档时主宠跃落陪伴；默认 true
}

// 2. 工作流增强（workflow.* 扩展）
workflow: {
  // 既有字段保留...
  streamStallAlert: boolean; // 流式运行超阈值无进展温和提示；默认 true
  streamStallSeconds: number; // 静默提醒阈值（30..300 秒）；默认 90
  sidebarFolderDrop: boolean; // 拖拽本地文件夹到侧边栏打开/新建项目；默认 true
  composerFilePaste: boolean; // 粘贴/拖放代码与大文件自动转原生路径引用；默认 true
}
```

### 2.2 架构、安全与性能红线

- **单向分层与零第三方运行时依赖**：`src/shared/`（纯类型与纯函数，零 Node/DOM）→ `src/core/` → `src/cdp/`、`src/injected/`（纯浏览器 API）、`src/mcp/` → `src/sidecar/`；`package.json` `dependencies` 保持为空。
- **0-FPS 空闲红线**：桌宠子宠进退场动画、附件跃落动画与流式静默计时器在无活动、窗口失焦、`document.hidden` 或 `prefers-reduced-motion: reduce` 时必须立即停止 `rAF`/定时器归零至 0 FPS。
- **路径与注入安全**：拖放建项目与大文件粘贴转引用严禁接受控制字符、`//` 非法路径或穿越路径；仅操作合法本地文件 URI，严禁干扰 `.xterm`、`.monaco-editor` 与普通弹窗输入；所有新增 UI 零 `innerHTML` 并携带 `data-aether-ui="..."`。
- **许可证合规红线**：所有新增代码与像素动作均为独立干净重写（MIT），严禁复制 `obsidian-prism`（GPL-3.0）或任何未授权源码。

---

## 3. 分切片执行计划

---

### 切片 M8.1：界面与布局精修（分组卡片 / Git 浮窗 / 子智能体胶囊 / 轮次目录与搜索）

- **目标分支**：`fix/m8-1-ui-layout-polish`
- **4 项确定性修复与布局升级**：
  1. **分组展开后与下一分组「粘连」根治 + 留白与连续引导线打磨（[partitions-ui.ts](../../src/injected/partitions-ui.ts) + [sidebar-enhancements.ts](../../src/injected/sidebar-enhancements.ts)）**：
     - **已定位根因**：当分组内项目触发 `sidebarProjectLimit` 时，`sidebar-enhancements.ts` 用 `[data-aether-limit-hidden] { display: none !important; }` 隐藏末尾会话行，导致挂在该隐藏行上的 `data-aether-partition-pos="last"`（底部圆角 + `margin-block-end: var(--aether-partition-card-gap, 7px)`）失效；同时注入的「展开其余 N 条」按钮（`[data-aether-ui="project-limit-toggle"]`）未承接 `last` 圆角与底部外边距，造成上下两组以直角 `0px` 直接相撞。
     - **修复方案**：
       - 在 `markCard()` 计算卡片首尾节点时，过滤掉不可见项（`[data-aether-limit-hidden]` / `[hidden]` / `[aria-hidden="true"]`），并将分组内项目末尾对应的「展开其余 N 条」按钮（`project-limit-toggle`）纳入卡片成员序列；
       - 让卡片内**最后一个实际可见节点**（无论是会话行还是「展开其余 N 条」按钮）始终获得 `data-aether-partition-pos="last"`，确保底部圆角、底边框与 `7px`（紧凑模式 `5px`）卡片间距 100% 稳定存在，且在 `sidebar-enhancements.ts` 变更可见性时同步触发一次轻量卡片尾标重算；
       - 为「展开其余 N 条」按钮在分组卡片内补充舒适的底部内边距（`padding-block-end`），避免文字紧贴卡片底边；
       - 将分组内会话行左侧的竖向导引线重构为**连续无断口竖线**（消除因逐行上下 margin/padding 造成的 4 段短线割裂感，在最后一个可见会话行平滑收口）。
  2. **Git 状态浮窗点开后轻微偏移修复（[git-branch-bar.ts](../../src/injected/git-branch-bar.ts)）**：
     - **已定位根因**：`panel.open()` 先渲染空态「正在读取分支…」并定位一次，随后异步 `reload()` 回包更新状态/分支列表导致触发器宽度变化或浮窗出现滚动条，再次调用 `position()` 引起轻微位移跳动。
     - **修复方案**：
       - 在 `open()` 时锁定本次打开周期的锚点几何基准（`lockedAnchorLeft`、`lockedAnchorTop`、`lockedAnchorBottom` 与 `openAbove` 方向，仅在窗口 `resize` / `scroll` 时重算，避免异步刷新触发器文案微变把面板横推）；
       - 浮窗采用稳定固定宽度（`inline-size: min(320px, calc(100vw - 16px))`、`box-sizing: border-box`、`scrollbar-gutter: stable` 防止滚动条出现时抖动），向上展开时严格以 `bottom` 锚定（内容加载增高仅向上自然延展，底边与左边纹丝不动）；
       - 预先复用已缓存的分支列表（若有）并在同帧完成 `render()` + `position()` 后再显示，消除空态到实态的二次跳动。
  3. **子智能体聊天栏胶囊文案精简（[worker-progress-ui.ts](../../src/injected/worker-progress-ui.ts)）**：
     - 将单任务运行中胶囊文案精简为 `${backendLabel} · 运行中 ${elapsed}`（例如 `Codex · 运行中 1m40s`），彻底移除末尾拼接的 `phase`（如 ` · 执行命令`）；多任务保持 `${count} 个子任务运行中 · ${elapsed}`；具体阶段词与结构化时间线完整保留在点击展开的执行进度浮窗中。
  4. **轮次目录严格垂直居中 + 搜索按钮迁至顶部标题栏（[turn-outline.ts](../../src/injected/turn-outline.ts) + [turn-outline-search.ts](../../src/injected/turn-outline-search.ts) + [selectors.ts](../../src/injected/selectors.ts)）**：
     - **圆点轨严格居中**：`syncViewport()` 计算对话阅读区实际可视区间（顶部取消息流顶边，底部扣除 `[data-testid='agent-input-box']` 及其外层输入卡高度），将圆点轨容器垂直居中对齐于该阅读区中线；左侧仅保留极简圆点轨，不再叠放搜索图标。
     - **搜索按钮迁至顶部标题栏右侧**：将对话搜索触发按钮从轮次轨中完全剥离，锚定至顶部标题栏操作区右侧、**Aether 设置图标按钮紧邻左侧**（复用 `findTitlebarActions(doc)`，样式与设置图标严格对齐——透明无边框幽灵 `icon` 按钮、统一 `28×28` 尺寸与 `Tooltip`）；仅在处于对话页且存在至少 1 轮消息时显示（主页自动隐藏）；点击后搜索面板在标题栏下方靠右对齐展开（带视口避边），保留键盘导航、历史全文检索与定位高亮全部能力。

- **新增 / 修改文件**：
  - `src/injected/partitions-ui.ts`、`src/injected/sidebar-enhancements.ts`
  - `src/injected/git-branch-bar.ts`
  - `src/injected/worker-progress-ui.ts`
  - `src/injected/turn-outline.ts`、`src/injected/turn-outline-search.ts`、`src/injected/selectors.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/partitions-ui.test.ts` & `tests/sidebar-enhancements.test.ts`：覆盖分组内项目受 `sidebarProjectLimit` 截断并插入 `project-limit-toggle` 时，最后可见节点（含展开按钮）正确获得 `data-aether-partition-pos="last"`、上下分组保留间距不粘连，展开/收起切换时 `last` 标记实时迁移。
  - `tests/git-branch-bar.test.ts`：覆盖打开面板后异步分支列表回包与触发器文案微变时，面板 `left` 与 `bottom` 坐标零漂移。
  - `tests/worker-progress-ui.test.ts`：断言单任务运行胶囊严格输出 `Codex · 运行中 x分y秒`（不含 `· 执行命令` 等阶段后缀）。
  - `tests/turn-outline.test.ts`：覆盖圆点轨基于扣除输入框后的阅读区高度居中计算、搜索按钮挂载到标题栏设置图标左侧并在主页自动隐藏。

---

### 切片 M8.2：桌宠 2.5（动态召唤子智能体宠物 + 上传附件跃落陪伴）

- **目标分支**：`feat/m8-2-mascot-agents-and-drop`
- **子项 A：动态召唤代表子智能体的宠物（`mascot.subagentSummon`）**
  - **数据与隔离**：
    - 订阅当前会话的外部子智能体状态（`state.workers`，严格按 `worker.conversationId === activeId` 隔离，复刻 M6.2 隔离红线）以及原生子智能体活跃信号（从 `activity-signal.ts` 扩展读取当前会话原生子智能体运行态）；
    - 将每个活跃子智能体映射为独立的动态宠物槽位（最多同时展示 **3 只**，超出时聚合最后 1 只并附轻微数量徽标 `+N`）。
  - **视觉区分与生命周期**：
    - **主宠**：始终按用户 `mascot.primary` 配置渲染，完整反映主智能体状态（待命/输入倾听/思考/工具/审批/输出/完成/歇息/沉睡）；
    - **子宠**：渲染尺寸略小于主宠（约 `0.78x`–`0.85x`），按后端类别默认分配差异化辨识角色（如 Codex → `bot`/`crab`、Claude → `fox`/`cat`、Direct-API → `dragon`/`whale`、原生子智能体 → `slime`/`duck`，避免与主宠撞色；并可在脚下/侧边附极轻后端色点微标区分）；
    - **独立状态同步**：每只子宠独立映射各自子智能体的实时状态（`running` 结合 `currentPhase` 切换 `thinking` / `tool_running`、`failed`/`timeout` 触发受惊抖动、`completed` 触发开心弹跳庆祝）；
    - **进退场编排**：子任务启动时子宠从舞台边缘轻快小跑/弹跳入场并在不与主宠重叠的安全轨道区间活动；任务结束后停留 ~1.4s 做完成/出错姿态反馈，随后小跑淡出退场并彻底销毁 DOM 与定时器；
    - **交互联动**：点击某只子宠时，除轻快弹跳外，直接唤起并切换至「执行进度浮窗」中对应的子任务标签，实现「所见即所控」。
- **子项 B：上传图片和文档时主宠「跃落检查 + 边缘陪伴」（`mascot.attachmentHop`）**
  - **触发探测（`src/injected/selectors.ts` + `mascot-rig.ts`）**：
    - 监听输入框区域的外部文件拖放事件（`dragenter` / `dragover` / `dragleave` / `drop`）：文件拖至输入框上方时，主宠切入短时抬头期待/小跑跟手姿态；
    - 通过轻量 `MutationObserver` 探测输入框内部的附件预览条（图片缩略图 / 文档文件芯片容器，排除 `[data-aether-ui]`）；
  - **跃落与避让机制**：
    - 附件条从无到有（或新增附件）时，主宠执行一段顺滑抛物线跃落动画（`~360ms`，`prefers-reduced-motion` 下直接切位），从输入框顶边沿向下跳落到附件栏**右侧空白边缘**，触发 1.5s 好奇探看微符号（如 `✦`）与轻晃姿态；
    - **安全防遮挡兜底**：实时测量附件条已占宽度与输入框内宽；若右侧剩余可用空白 `< 宠物宽度 + 12px`（附件快排满），自动降级为一次 `0.8s` 的「轻跃探头 + 弹回顶边沿」短动效，绝不覆盖任何缩略图、文件名或 `×` 删除按钮；
    - 附件停留期间宠物静静贴边陪伴（并暂停水平巡逻避免撞到附件）；一旦消息发送成功或附件全部移除，主宠轻快一跃回到输入框顶边沿恢复常态；
    - 窗口失焦、隐藏或关闭 `attachmentHop` 时立刻复位至顶边沿并归零 `rAF`（0 FPS）。

- **新增 / 修改文件**：
  - `src/shared/config.ts`、`src/shared/mascot-pack.ts`（新增子宠轨道避让、后端默认角色分配、跃落抛物线插值纯函数）
  - `src/injected/activity-signal.ts`（补充当前会话原生子智能体活跃信号）
  - `src/injected/selectors.ts`（新增输入框附件预览栏探测选择器）
  - `src/injected/mascot-rig.ts`、`src/injected/worker-progress-ui.ts`（暴露按 `workerId` 打开/聚焦进度浮窗回调）、`src/injected/index.ts`、`src/injected/settings-modal.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/mascot-pack.test.ts`：覆盖子宠最多 3 只上限、与主宠及多子宠防重叠轨道计算、后端角色去重分配、附件右侧空位判定与降级回弹条件。
  - `tests/mascot-rig.test.ts`：覆盖子智能体启动动态入场、跨会话严格隔离、点击子宠打开对应进度、任务结束 1.4s 庆祝后清理零残留；覆盖附件出现触发跃落停留、附件排满降级回弹、附件清空跳回顶边沿与失焦 0 FPS。

---

### 切片 M8.3：设置中心跨组实时搜索 + 流式静默 / 疑似断流轻提醒

- **目标分支**：`feat/m8-3-settings-search-and-stall`
- **子项 A：设置中心跨组实时搜索（[settings-modal.ts](../../src/injected/settings-modal.ts)）**
  - **结构与交互**：
    - 在设置弹窗左侧 `184px` 导航栏品牌头下方新增紧凑搜索框（使用 `ui-kit.ts` `createInput` + 一键清空图标，占位文案 `搜索设置…`，弹窗内按 `/` 或 `Cmd+F` 自动聚焦搜索框）；
    - 在构建 9 个分页的每一条设置行时，自动登记检索索引：`{ pageId, pageTitle, rowElement, label, description, keywords }`（预埋常用中/英同义词，如搜 `quota`/`额度`/`颜色`、`caret`/`光标`、`git`/`分支`、`mascot`/`宠物`、`draft`/`草稿`、`diff`/`代码`、`update`/`更新`）；
    - 输入关键词后（实时防抖 60ms），右侧主区域平滑切换为**「跨组搜索结果视图」**：按所属分组小标题列出匹配条目（显示设置名、简短描述与所属分页标签），点击任一条结果立即切回对应分页、清空搜索、平滑滚动至目标设置行并触发 `1.2s` 柔和强调脉冲高亮；
    - 支持键盘 `↑`/`↓` 选结果、`Enter` 直达、`Esc` 优先清空搜索再关闭弹窗；无匹配时展示清晰空态提示；关闭弹窗自动复位搜索状态。
- **子项 B：流式静默 / 疑似断流轻提醒（`workflow.streamStallAlert` + `workflow.streamStallSeconds`）**
  - **精准判定机制（避免误报）**：
    - 仅在主对话处于活跃生成/运行态（`isConversationStreaming(doc)` 或 `activity-signal` 为 `thinking` / `streaming` / `tool_running`）时启动静默监测；
    - 以下任意信号发生均立即重置「最近活动时间戳」：
      1. 当前助手回复区出现文本增量或 DOM 子节点变化；
      2. 遥测快照 `telemetryRevision` 更新或新工具步骤落地；
      3. 当前会话存在处于活跃心跳中的外部子智能体（避免主会话在正常等待 Codex/Claude 子任务时误报断流！）；
      4. 当前会话处于 `waiting_approval`（等待用户审批/回答提问不是断流，立即暂停计时并清提醒）。
    - 当连续无进展时长超过 `streamStallSeconds`（默认 `90s`，设置可调 `30–300s`）时，在聊天栏遥测/状态区右侧（或运行指示区）柔和浮现单行琥珀色轻提示：`已静默 1m30s，可能已断流`（悬停 `Tooltip` 说明「已超过 N 秒未收到新输出或工具进展，可考虑检查网络或手动重试」）；
    - 一旦恢复任意输出、进入审批、本轮完成或切换会话，提示与计时器**瞬间清除**；窗口失焦/隐藏时暂停本地 1s 显示刷新（回到前台按真实时间戳差值重算），确保 0 FPS 静止。

- **新增 / 修改文件**：
  - `src/shared/config.ts`、`src/shared/stream-stall.ts`（新增纯判定状态机）
  - `src/injected/settings-modal.ts`
  - `src/injected/stream-stall-ui.ts`（新增或并入 `telemetry-ui.ts` / 独立 `RendererModule`，受 `renderer-supervisor` 沙箱监管）、`src/injected/index.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/settings-modal.test.ts`：覆盖中英文/同义词跨组搜索过滤、点击结果跳转目标分页并高亮目标行、`Esc` 先清搜索再关弹窗、空态展示。
  - `tests/stream-stall.test.ts`（新增）：覆盖正常流式输出不断重置计时、超过 90s 展示轻提醒、恢复输出立即消失、等待审批或活跃子智能体运行期间不误报、切会话与 `unmount()` 零残留。

---

### 切片 M8.4：拖放与粘贴文件增强（侧栏拖文件夹建项目 + 输入框代码/大文件粘贴转引用）

- **目标分支**：`feat/m8-4-drop-and-paste-enhance`
- **子项 A：拖拽本地文件夹到侧边栏一键打开/新建项目（`workflow.sidebarFolderDrop`）**
  - **路径安全与 Sidecar 校验（`src/core/workspace-actions.ts`）**：
    - 新增 `workspace:inspectPath` RPC（验证拖入路径存在且为真实目录 `stat.isDirectory()`，返回规范化绝对路径、目录名与标准 `file://` URI，严格拒绝控制字符与非法协议）。
  - **渲染端拖放交互（`src/injected/sidebar-folder-drop.ts`）**：
    - 监听侧边栏容器的外部文件 `dragenter` / `dragover` / `dragleave` / `drop`（忽略内部项目分组拖拽 `application/x-aether-project`，避免与 `partitions-ui.ts` 冲突！）；
    - 拖入本地文件夹悬浮时，侧栏项目区呈现柔和虚线高亮外框与轻提示「松开以打开或创建项目」；
    - 松手后通过 Electron/File 对象路径或 `text/uri-list` 提取本地路径，经 Sidecar `workspace:inspectPath` 确认为目录后：
      - 若侧栏已存在指向该目录的本地项目，直接激活打开并给出 `Toast` 提示；
      - 若尚不存在，调用探测到的宿主项目创建服务（`findHostSessionServices` 扩展探测 `createProject` / `addWorkspace` / `openFolder`）自动以目录名新建本地项目（名称冲突自动追加父目录后缀去重）；若宿主未暴露直建接口，安全降级为清晰 `Toast` 说明，不产生报错。
- **子项 B：代码/文本文件与 >20 MiB 大文件粘贴/拖放自动转原生路径引用（`workflow.composerFilePaste`）**
  - **痛点解决**：在 macOS Finder 中按 `Cmd+C` 复制源码/日志/Markdown 或超大文件（>20 MiB）后直接到 Antigravity 输入框 `Cmd+V` 粘贴或拖入，客户端常因体积极限拒收或忽略非媒体文件。
  - **实现方案（`src/injected/composer-file-drop.ts` + `src/injected/selectors.ts`）**：
    - 严格作用域保护：仅监听主聊天输入框与原位编辑框内的 `paste` 与外部文件 `drop`，**100% 放行 `.xterm`、`.monaco-editor`、设置弹窗及普通图片剪贴板粘贴**（截屏图片 / 普通小于 20 MiB 图片完全交给宿主原生图片上传，且与 M8.2 桌宠附件跃落无缝协作！）；
    - 拦截条件：当粘贴或拖入的本地文件列表包含 **(a) 超过 `20 MiB` 的超大本地文件**，或 **(b) 非图片/非媒体的本地代码/文本/日志等文件且宿主默认不作为附件接收** 时，通过 Sidecar 校验文件真实存在后，将其转换为宿主原生文件引用（优先调用宿主原生 mention 插入器，降级时安全插入标准化路径引用文本）并弹出轻量 `Toast`（如「已将 2 个本地文件转为路径引用」）；
    - 全部转换行为均为独立可关闭开关（位于设置弹窗「工作流与分组」），关闭即彻底移除监听零开销。

- **新增 / 修改文件**：
  - `src/shared/config.ts`、`src/shared/protocol.ts`、`src/shared/file-uri.ts`（新增纯路径 URI 规范化、安全校验与大小/扩展名分类纯函数）
  - `src/core/workspace-actions.ts`、`src/sidecar/main.ts`
  - `src/injected/selectors.ts`、`src/injected/sidebar-folder-drop.ts`（新增，`RendererModule`）、`src/injected/composer-file-drop.ts`（新增，`RendererModule`）、`src/injected/index.ts`、`src/injected/settings-modal.ts`
- **核心单测矩阵（`tests/`）**：
  - `tests/file-uri.test.ts`（新增）：覆盖 POSIX/macOS 路径与中文/空格编码转 `file://` URI、控制字符与非法协议拦截、>20 MiB 与非媒体文本/代码文件分类判定、普通图片放行。
  - `tests/sidebar-folder-drop.test.ts`（新增）：覆盖忽略内部 `application/x-aether-project` 拖拽防冲突、拖入已有目录激活项目、拖入新目录创建项目、拖入非目录文件安全忽略与 `unmount()` 零残留。
  - `tests/composer-file-drop.test.ts`（新增）：覆盖复制大文件/代码文件粘贴转为原生路径引用、普通截图/小图片完全放行不拦截、`.xterm` 与 `.monaco-editor` 严格放行。

---

## 4. 实施顺序与协作建议（给执行 Agent）

推荐按 **M8.1 → M8.2 → M8.3 → M8.4** 依次在独立分支开发与验收：

1. **M8.1** 优先清理当前日常体感最明显的 4 处界面与布局瑕疵（分组粘连、Git 浮窗偏移、子智能体胶囊冗长、轮次目录居中与搜索重排），改动聚焦、见效最快；
2. **M8.2** 在干净布局基础上升级桌宠 2.5（动态子宠召唤 + 附件跃落陪伴），与 M8.1 精简后的子智能体胶囊形成绝佳配合；
3. **M8.3** 落地设置中心跨组搜索与流式静默轻提醒，同时顺手把 M8 新增开关全部纳入搜索索引；
4. **M8.4** 补齐 macOS 高频文件效率闭环（侧栏拖文件夹建项目 + 代码/大文件粘贴转引用），完成后即可准备发版验收。

---

## 5. 统一质量门禁与 macOS 实机验收清单

### 5.1 每个切片必过自动化门禁

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm test && pre-commit run --all-files
```

### 5.2 全量完成后 macOS 真机端到端验收

1. **界面与布局精修（M8.1）**：
   - 设置项目默认展示会话数为 `4`，查看分组内含「展开其余 N 条」按钮的项目，确认上下两个分组卡片间保留清晰 `7px` 间距、底部圆角完整、按钮底部留白舒适且会话左侧竖向引导线连续不断；
   - 点击输入框上方 Git 分支胶囊，确认面板一次成型无二次轻微偏移；
   - 运行 Codex 子任务时聊天栏仅显示 `Codex · 运行中 1m40s`（无后缀阶段词），点击展开仍可见完整阶段与时间线；
   - 检查左侧轮次目录在对话阅读区（扣除输入框）严格垂直居中，对话搜索图标稳固停靠于顶部标题栏设置按钮左侧且点击可正常搜索跳转。
2. **桌宠 2.5（M8.2）**：
   - 在某会话启动 1–2 个 Codex/Claude 子智能体，确认对应小号子宠动态小跑登场并独立映射运行状态，切换到另一会话不串台，点击子宠直接打开对应进度浮窗，任务结束后子宠庆祝离场；
   - 从 Finder 拖一张图片或文档到输入框并上传，确认拖拽悬浮时主宠抬头期待、上传后沿抛物线跃落到附件栏边缘陪伴（附件排满时优雅回弹不遮挡 `×` 按钮），发送或清空后跳回输入框顶边沿；
   - 窗口失焦后确认所有桌宠动效归零至 0 FPS。
3. **设置搜索与流式静默提醒（M8.3）**：
   - 打开设置弹窗，在左侧顶部搜索框输入「光标」「配额」「git」「草稿」等中英文关键词，确认跨组即时命中，点击结果直达目标分页并短暂高亮目标行；
   - 模拟或观察流式静默超时场景，确认超 90s 无进展时温和提示且恢复输出即刻消失，等待审批与子智能体活跃期间不误报。
4. **拖放与粘贴文件增强（M8.4）**：
   - 从 Finder 拖动本地文件夹到侧边栏，确认可一键打开已有项目或新建本地项目，且不干扰侧栏内部项目分组拖拽；
   - 在 Finder 复制源码文件或 >20 MiB 大文件后于输入框按 `Cmd+V`，确认自动转为原生路径引用；粘贴普通截图仍正常触发图片上传（并联动触发桌宠跃落）。
