# 核心业务流程与边界处理（workflow.md）

本文档描述 `agy-aether` 在运行期的关键端到端数据流、状态机流转以及异常降级策略。

---

## 1. Sidecar 冷启动与 CDP 注入状态机

```mermaid
stateDiagram-v2
  [*] --> Booting: Antigravity 启动 Sidecar
  Booting --> DiscoveringPort: 加载 config.json 与数据目录
  DiscoveringPort --> RelaunchPromptOrExec: 超过宽限期未找到 DevToolsActivePort
  RelaunchPromptOrExec --> DiscoveringPort: 带参重启冷却计数内触发冷重启（macOS）
  RelaunchPromptOrExec --> DegradedWait: 禁用自动重启或已触发熔断
  DiscoveringPort --> Attaching: 探测到可用 CDP 端口
  Attaching --> Injecting: 过滤有效主窗口 Target 并连接 WebSocket
  Injecting --> Active: 注入 dist/injected/bundle.js + 注册 Runtime Binding
  Active --> Injecting: 检测到页面重载/热更新版本变化
  Active --> DiscoveringPort: WebSocket 断开或窗口重建
```

### 关键边界处理

- **冷启动重启防循环熔断**：在 `sidecar_data/agy-aether/.relaunch-state.json` 记录最近一次自动带参重启时间戳；若短时间内（如 5 分钟内）仍未成功附着端口，立即熔断并停止重启，避免死循环弹窗。
- **插件停用即退出**：Sidecar 监听退出信号（`SIGTERM` / `SIGINT`）与配置禁用状态；当用户禁用插件或关闭总开关 `enabled: false` 时，通过 CDP 调用注入端 `window.__aether?.teardown()` 清理全部 DOM/CSS/动画后静默待机或退出。
- **单实例锁**：Sidecar 启动时使用 PID 文件 + 进程命令行校验，避免异常重启造成双守护进程争抢 CDP 连接。

---

## 2. 遥测采集、配额查询与每轮底栏流程

1. **数据源分工**：
   - **5 小时 / 每周配额**：Sidecar 复用宿主环境中的 `ANTIGRAVITY_LS_ADDRESS` 与 `ANTIGRAVITY_CSRF_TOKEN`（按需轮询，默认 60s 刷新一次，切窗/发消息后防抖刷新），查询本地 Language Server 配额接口，缓存最新快照。
   - **上下文拆解、Token 总量、速度、每轮指标**：Sidecar 监听当前活跃会话对应的 `~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` 文件变更（按 `mtime` + `size` 增量读取，不重复全量解析大文件），聚合出：
     - 当前会话上下文占比、输入/缓存读取/输出拆解、压缩次数；
     - 近期吞吐速度（tok/s）与首字耗时（TTFT）；
     - 每一轮（Turn）的 Token 总量、缓存命中率、耗时及子智能体汇总消耗。
     - 外部子智能体消耗从 MCP 调用内联结果或 `GENERIC` 回包提取，批量等待结果逐个统计。异步回包或原生唤醒消息含会话 ID 和运行 ID 时，可从匹配的 Worker 文件补计用量。只要还有待统计的运行，即使 transcript 未追加内容，Sidecar 也会检查 Worker 文件变更。后续等待回包按运行 ID 去重。
2. **推送机制**：
   - 渲染端启动、重注入或切换会话时，通过 `telemetry:setActive` 从 Sidecar 读取本地会话数据库与 transcript 的快照；没有明确会话 ID 时读取最近会话。
   - Sidecar 在渲染端重注入时清除旧指纹，随后经 CDP 推送当前快照，后续轮询按指纹去重。
3. **每轮回复遥测**：
   - 回复指标紧接底栏原生时间戳等元信息。
   - 回复顶部显示工具调用总数和已记录耗时之和。可用的工具明细在正文之前展开，连续同名调用合并显示次数和耗时，默认展示前 10 条聚合记录，可展开其余条目或收起列表。
4. **降级策略**：
   - 若配额接口暂时不可用，胶囊保留上次成功快照并显示灰色「离线缓存」提示，不阻断上下文与单轮本地统计。

---

## 3. 项目分区与迁移流程

1. **渲染端编排**：
   - `partitions-ui` 读取 Sidecar 推送的 `project-partitions.json`，在侧栏项目区顶部/列表层渲染分组折叠头，并将对应项目条目按归属分组重排。
   - 分组用带左侧边线的卡片包住项目，项目与会话逐级向内缩进并显示各自的细导引线。紧凑侧栏只收紧纵向间距，保留这三级关系。
   - 用户执行新建、重命名、折叠、右键归组或拖拽后，前端立即乐观更新 UI 并通过 Binding 调用 Sidecar 原子落盘。
2. **从 `obsidian-prism` 一键迁移**：
   - 设置弹窗检测 `~/.gemini/config/plugins/obsidian-prism/project-partitions.json` 是否存在；
   - 点击「从 Obsidian Prism 导入分区」后，Sidecar 校验 JSON 结构（`partitions`、`projectToPartition`、`expandedProjects`），以安全合并模式写入 `agy-aether` 数据目录并实时刷新侧栏，**绝不修改或删除原文件**。

---

## 4. 分支会话与消息原位编辑流程

### 4.1 分支会话（Branch Session）

1. **触发入口**：
   - **UI 入口**：点击任意历史助手回复底部注入的「分支会话」按钮（可选当前工作区或新建工作区）；
   - **Skill 入口**：用户在聊天中调用 `branch-session` Skill，按轮次号触发相同底层服务。
2. **执行步骤**：
   - Sidecar 读取当前会话完整本地 Transcript，截断至目标轮次（保留完整上下文与工具调用记录）；
   - 调用本地 Language Server 会话创建/导入接口生成新会话并记录来源元信息；
   - 创建成功后通知渲染端跳转或展示一键打开新分支会话的 Toast 提示；失败时返回可读错误原因，严禁破坏原会话记录。

### 4.2 消息原位编辑（In-place Message Edit）

1. 用户点击已发送消息旁的「编辑」按钮。原消息气泡展开到宿主允许的最大宽度，气泡内部显示多行输入区和「取消」「发送」按钮。`Cmd/Ctrl + Enter` 提交，`Esc` 取消。
2. 提交后，调用宿主原生「撤回至该轮次」交互或对应 RPC，再将编辑后的新文本填入输入框并自动发送重新生成。
3. 若当轮存在未完成的工具执行或流式输出，禁止触发编辑并给出轻提示，避免状态竞态。

---

## 5. 外部子智能体与响应式唤醒流程

```mermaid
sequenceDiagram
  participant Main as Antigravity 主对话
  participant Hook as PreToolUse Wakeup Hook
  participant MCP as aether MCP Server
  participant Worker as 外部后端 (Codex / Claude / Direct-API)
  participant Sidecar as Aether Sidecar

  Main->>Hook: 触发 external worker/wait 工具前校验
  Hook->>Sidecar: 注册当前会话上下文与唤醒通道
  Main->>MCP: aether_worker_run(backend, prompt, cwd)
  MCP->>Worker: 启动子进程或发起流式 API 请求
  MCP-->>Main: 返回 workerId（异步后台执行）
  Worker-->>MCP: 输出结构化结果与退出状态
  MCP->>Sidecar: 写入完成事件并尝试原生响应式唤醒
  Main->>MCP: aether_wait_workers(workerIds)
  MCP-->>Main: 返回精炼文本报告、修改文件与耗时统计
```

### 安全与稳定性保障

- **密钥隔离**：Direct-API 密钥优先通过 macOS Keychain 存储；导出配置时强制剥离全部密钥字段；子进程环境变量按白名单传递。
- **进展观测**：MCP 把 Worker 心跳和脱敏的单行进展原子写入 `workers/`。Sidecar 通过目录变化和低频巡检刷新快照，优先推送运行中的任务，最多展示 20 条。聊天栏在窗口可见且聚焦时展示运行耗时，点击可查看超时上限和最近进展。
- **超时与取消**：MCP 和 Sidecar 会收敛进程异常退出或超时的运行记录。Sidecar 对进入异常终态的任务发出 Toast。可从遥测详情二次确认中止，也可调用 `aether_cancel_worker`。CLI 取消时先请求子进程组退出，必要时强制结束。
- **服务退出**：收到退出信号或 stdio 关闭、出错时，MCP 服务取消执行中的任务并收割 CLI 子进程组。关闭超过 3 秒时记录超时事件并强制退出。
- **CLI 与运行记录**：CLI 输出仅保留有界尾部。Codex Worker 超时、中止或失败时，MCP 持久化已取得的会话 ID，并优先使用 CLI 输出中的用量，必要时从匹配的本地会话日志读取累计用量。Codex 单次问答使用临时会话，Worker 会话仍可续跑。终态记录最多保留最近 100 条，排队与运行中的记录继续保留。
- **Codex 嵌套 MCP**：启动 Codex 执行进程前，通过同一 CLI 读取可见的 MCP 配置并逐项关闭。配置探测失败时结束本次调用，避免子进程递归启动 MCP 服务。
- **本地诊断**：诊断日志记录生命周期、进程和内存指标。当前日志和上一代日志各限制为 1 MiB，以 `0600` 私有权限保存。日志写入失败时继续执行 MCP 请求。
- **错误降级**：CLI 未安装或未登录时，返回明确的诊断信息（如缺失的二进制名与登录命令），不导致 MCP Server 崩溃。

---

## 6. 光影特效与像素桌宠生命周期流程

1. **共享运行状态信号**：注入端统一从 DOM 活跃指示器、用户页面/聊天框交互与 Sidecar 遥测事件合成单一状态流：`idle` | `typing` | `thinking` | `tool_running` | `waiting_approval` | `streaming` | `completed` | `resting` | `error` | `sleeping`。
2. **联动消费**：
   - `sidebar-status-icons`：在 `conversation-row-sidebar` 中复用活动信号识别等待交互与主对话运行，按会话 ID 匹配运行中的 Worker，并从宿主 DOM 读取错误、终止和未读标记。按 `approval > error > running > subagent > unread > idle` 选取一个状态。优先挂入 `.agy-row-status` 并用 CSS 隐藏原生状态内容，继承宿主对会话操作按钮和快捷键徽章的让位行为；容器缺失时在行尾挂载。空闲时移除替换标记和图标，空闲时间随即恢复。关闭开关或卸载时同时清理模块样式。窗口失焦、隐藏或偏好减少动态效果时移除动画规则，运行脉冲显示为完整波形。
   - `working-glow`：在 `thinking` / `tool_running` / `streaming` 时点亮输入框与侧栏运行流光。当前对话的审批卡片或提问卡片等待用户操作时进入 `waiting_approval`，输入框和当前会话行显示琥珀色。后台会话行根据宿主的 `attention-dot` 或 blocked 标记进入同一等待着色。侧栏按等待交互、主对话运行（配置色）、子智能体运行待唤醒（青蓝）、空闲的顺序显示。空闲时流光在 600ms 内淡出，窗口失焦或隐藏时立即停止动画。
   - `mascot-rig`：支持内置像素 Canvas、自定义 PNG Sprite Sheet 与 GIF/WebP 三种渲染管线及 `assets:mascotsUpdated` 热更新；全程静音无文字聊天气泡，通过动作姿态、像素徽标与极简无框微符号（`♥`/`♪`/`✦`/`?`）表达情绪；聊天框输入触发 `typing`（暂停巡逻面向用户）、工作完成后由 `completed` 过渡至 `resting`（舒展歇息/慢步），仅当页面与聊天框连续 45 秒无任何用户操作才切入静态 `sleeping`（任意页面交互即时唤醒）；开启 `mascot.patrol` 时沿安全轨道执行随机目标点加减速漫步、停顿张望与双宠减速打招呼，双击触发随机方向/距离/弧线的抛接球互动（含成功顶回与扑空两次弹跳滚停，结束后自动清理小球并停帧）；失焦、隐藏、`prefers-reduced-motion` 或沉睡时立即归零 0 FPS（GIF 自动切回静态首帧并释放源）。
   - `ambient-backdrop`：宿主设置页按对话页配置渲染微光。弹窗打开时，微光仍沿用底层页面的布局与配置。字符波纹仅在可交互的主页或对话页响应指针移动与主键点击，衰减归零后自动停止重绘。
   - `smooth-caret`：在主聊天输入框、原位编辑框及设置页预览框聚焦且选区折叠时，通过前端极速 + 后端顺滑双临界阻尼弹簧与 7ms 首帧预推进平滑插值光标位置与归一化行高，并以 SVG 2D 凸包渐隐彗星绘制可选拖尾（按最大尾长软封顶并按容器可视区域裁切）；非折叠选区与中文 IME 组合输入期间自动隐藏并恢复原生 `caret-color`；双弹簧收敛后立即停掉 `rAF` 并经 500ms 常亮停顿切入纯 CSS 柔和呼吸闪烁，失焦、隐藏、`prefers-reduced-motion` 或停用时归零 0 FPS 并无痕还原。

## 7. 文件右键菜单与界面诊断

- 文件菜单识别聊天正文、工具卡片和「已更改文件」中的文件引用。对话缺少标准标记时，根据当前效果区域定位，并避开侧栏、输入框、可编辑区域和终端。同源 iframe 内的菜单定位换算为顶层窗口坐标；iframe 缺少会话或工作区信息时，回退到顶层文档。
- 打开文件菜单后，焦点移至首个可用操作，方向键可在菜单项间切换焦点。窗口失焦时关闭菜单。
- 「系统与启动」→「热重载与维护」可复制界面诊断摘要，包含光影开关、界面区域和最近五次右键相关事件的结构化判定。诊断不含聊天正文、文件名、路径、URL 或会话 ID。停用菜单或卸载插件时清空事件记录。

## 8. 模型选择与思考强度

- 点击输入框旁的模型按钮时，渲染端短暂隐藏宿主菜单并读取当前选项，将同一基础模型的不同档位聚合为双列家族列表。浮窗最宽 514px，以模型按钮为中心向右偏移浮窗宽度的 1/8，以补偿左对齐列表的视觉重心。浮窗与视口左右边缘至少相距 8px。视口宽度不超过 420px 时显示单列。打开后焦点落在面板，可用方向键移动、Enter 确认、Esc 关闭，也可点击面板外关闭。新模型单独标注，家族标题显示 5 小时与每周配额余量，复用遥测配色。
- 全宽滑块和下方七个等宽刻度通过原生模型变体或独立推理控件应用思考强度。滑块保留「思考强度」无障碍名称。不支持调档的模型禁用控件并保留其占位。切换模型时保留所偏好的档位，缺档时自动对齐到最近可用档位，距离相同时取较低档。输入框旁显示模型与生效档位，面板仅在应用失败时显示错误提示。模型卡片固定为 28px 高，长名称单行截断，悬停可查看完整名称。
- Shift+点击仅本次打开原生菜单。若短暂探测后仍没有可识别的模型选项，则显示原生菜单。
- 模型列表过滤配额操作、推广入口和页脚链接。宿主选中标记优先用于高亮当前模型，也可按输入框按钮的精确模型名或唯一包含匹配定位。共享配额按标签中的模型家族匹配；宿主按钮未显示已知档位时，在按钮内补充徽标。
- 「复制界面诊断」保留最近一次打开和应用记录，关闭面板、停用或切换菜单模式后仍可读取，卸载模块时清空。

## 9. 应用内更新与启动回滚

1. Sidecar 启动 15 秒后按配置检查 GitHub Stable 发行。优先请求最新正式版，缺失或发行信息校验失败时只查发行列表首页。API 返回 403 或 429 时，从同一仓库的发行页跳转识别正式版标签。检查共用 15 秒超时。自动检查复用最近 12 小时的成功结果，遇到离线、超时或限流后降级失败时保留原状态。手动检查强制刷新，并在设置卡片内提示错误。
2. 用户确认安装后，Sidecar 将归档流式写入数据目录的 `.update-staging/` 并计算 SHA-256。摘要与同发行的 `SHA256SUMS.txt` 一致后，检查归档路径和文件类型，在插件所在卷解压并验证必需文件，随后改写本机 `PreToolUse` 命令路径。
3. Sidecar 原子写入待验证记录，再依次将旧插件目录重命名为 `~/.gemini/config/.aether-rollback/`、将新目录重命名至插件安装位置。切换失败时恢复旧目录。安装完成后向窗口发送重启反馈，由宿主守护重新启动 Sidecar。
4. 新进程先记录启动尝试，首次活跃 CDP 连接或稳定初始化后清理待验证记录和备份。若上次尝试未通过健康确认、关键文件缺失或本次初始化抛出致命异常，恢复旧目录并保留回滚提示。自动恢复由 Sidecar 启动代码执行，因此宿主需能运行该入口。
