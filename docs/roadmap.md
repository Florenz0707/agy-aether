# 里程碑路线图与验收标准（roadmap.md）

本文档将 `agy-aether` 的研发拆分为 4 个清晰、独立可验收的里程碑。每个里程碑完成后均须通过全套质量门禁（`pnpm run typecheck && pnpm run lint && pnpm test && pre-commit run --all-files`）并在真实 Antigravity macOS 窗口中完成端到端人工验收。

> **当前状态**：M1–M7 全部功能切片与门禁验收已完成并发布 **`v0.5.0`**；下一阶段 **M8** 已完成产品规划与切片拆解，详见 [docs/plan/m8-plan.md](plan/m8-plan.md)。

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

---

## M5：热重载重构、遥测与工作流增强、模型选择器、平滑光标与桌宠 2.0（已完成）

**目标**：打通全链路无感热重载，补齐单次聊天遥测与深度用户自定义，落地 Powertools 高频聊天/侧栏增强、2D 模型选择器（独立思考强度滑动条）、阻尼平滑光标与 MIT 可扩展桌宠 2.0。详细设计、配置契约与 6 切片验收矩阵见 [docs/plan/m5-plan.md](plan/m5-plan.md)。

- **分切片规划**：
  - **M5.1（热重载重构）**：构建原子写出、`install:local` 优雅重启旧 Sidecar、Sidecar 退出兜底、`config.json` 容错热更、MCP 变更自退出、窗口重载上下文竞态修复与设置页一键重载按钮。
  - **M5.2（单次聊天遥测修复与自定义）**：修复 `.pb` 与 `transcript.jsonl` 融合丢弃单轮真实数据 Bug；实现回复顶部耗时与工具明细 + 底栏字段独立开关 + 仪表盘汇总；新增 `K/M` vs `万/亿` 单位、静谧灰模式与剩余额度阈值/颜色自定义。
  - **M5.3（侧栏与聊天工作流增强）**：项目默认展示会话数（`sidebarProjectLimit`）、左侧常驻轮次目录圆点、后台会话完成标题 `(N)` 未读提醒、侧栏流光隐藏原生转圈、右侧纯列表任务进度、文件右键「打开方式 >/复制路径/导出 Markdown」及气泡/流光外观微调。
  - **M5.4（模型选择器升级）**：2D 家族分组卡片面板（直显配额色阶、键盘搜索与方向键导航）+ 独立思考强度档位滑动条，异常自动回退原生下拉框。
  - **M5.5（阻尼弹簧平滑光标）**：覆盖主输入框与原位编辑框，支持弹簧滑移、可选拖尾与参数微调，中文 IME 组合输入自动退让，静止/失焦 0 FPS。
  - **M5.6（桌宠 2.0）**：引入 MIT 开源精灵体系（扩至 10+ 角色并维护 `THIRD_PARTY_LICENSES.md`）+ 本地 `mascots/` 精灵包热加载 + 自主巡逻、打盹与抛球互动。

---

## M6：交互缺陷修复、子智能体可观测与隔离、紧凑双排仪表盘与设置收口（已完成）

**目标**：修复侧栏右键误触与阻尼光标失焦错滑问题，将外部子智能体升级为会话级严格隔离 + 独立结构化时间线浮窗，重构紧凑双排无滚动仪表盘与无框模型触发器，升级气泡取色与勾选组件并彻底清理 Obsidian Prism 导入与分级收口 Release 维护入口。详细设计与 4 切片验收矩阵见 [docs/plan/m6-plan.md](plan/m6-plan.md)。

- **分切片规划**：
  - **M6.1（交互缺陷修复）**：侧栏项目/会话行彻底排除文件右键菜单；点击非输入框区域主动失焦并立即隐藏阻尼光标，杜绝从头滑到尾误动画。
  - **M6.2（子智能体可观测与会话隔离）**：按 `conversationId` 严格隔离聊天栏运行胶囊（无归属任务仅在设置页可见/可中止）；解析结构化进度时间线（10–20 条）并拆分为独立「执行进度浮窗」。
  - **M6.3（紧凑双排仪表盘与无框触发器）**：输入框模型+思考强度去除底色与边框；遥测仪表盘改为约 `540px` 宽的左右双列零滚动布局；首字耗时纯数值无条状；移除「实际模型」。
  - **M6.4（设置升级、Prism 清理、Release 分级与文档）**：用户气泡预设圆点 + 原生取色器；精细 SVG Checkbox + 行内 Toggle Chip；彻底移除 Prism 分组导入代码；Release 仅留重启后台服务与复制诊断摘要；README 参考项目移至底部附链接。

---

## M7：重发 Skill 修复、宿主容错、草稿防丢、对话阅读升级、Git 分支栏与应用内更新（已完成）

**目标**：修复原位编辑重发无法触发 Skill 的 Bug，补齐单模块熔断与宿主兼容矩阵、草稿跨刷新/重启防丢、长代码块吸顶折叠、行内 Diff 视觉降噪、多行用户消息展开、单请求掉缓存/压缩标记、输入框 Git 分支栏与 GitHub Releases 应用内闭环更新。详细设计与 5 切片验收矩阵见 [docs/plan/m7-plan.md](plan/m7-plan.md)。

- **分切片规划**：
  - **M7.1（核心缺陷修复 + 宿主容错与兼容矩阵）**：修复原位编辑重发无法触发 Skill；修复虚拟滚动侧栏滑到底部瞬移回顶（无限滚动）Bug；建立单模块沙箱熔断、宿主版本探测、`docs/compatibility.md` 与设置页模块健康看板。
  - **M7.2（草稿跨刷新/重启防丢）**：Sidecar `drafts.json`（`0600` 权限，50 条 / 7 天清理）覆盖主输入框与原位编辑草稿，刷新后空框自动静默回填并附带一键清空 Toast。
  - **M7.3（对话阅读体验升级）**：长代码块超阈值（默认 25 行）自动折叠 + 展开吸顶栏；行内 Diff 低饱和色底 + 左侧 2px 色条 + 长未改上下文折叠；多行用户消息放宽至 ~12 行预览 + 明确「展开全部/收起」按钮。
  - **M7.4（单请求掉缓存/压缩标记 + 输入框 Git 分支栏）**：异常轮次底栏末尾追加「掉缓存」/「已压缩」微徽标与悬停对比 Tooltip；输入框轻量 Git 分支胶囊（展示改动微数、点击搜索切换本地分支并识别 Worktree 占用）。
  - **M7.5（应用内分发与更新闭环）**：GitHub Releases Stable 单渠道自动/手动检查、更新日志展示、SHA-256 校验、原子替换安装与启动失败自动回滚（`dev` 软链自动保护）。

---

## M8：界面精修、桌宠 2.5 动态子宠与附件跃落、设置搜索、流式静默提醒与拖放粘贴增强（规划中）

**目标**：根治分组展开粘连、Git 浮窗偏移与轮次目录布局问题，精简子智能体胶囊，升级桌宠 2.5（动态召唤子智能体宠物 + 上传附件跃落陪伴），补齐设置中心跨组实时搜索、流式静默断流轻提醒及拖放文件夹建项目 / 大文件粘贴转引用。详细设计与 4 切片验收矩阵见 [docs/plan/m8-plan.md](plan/m8-plan.md)。

- **分切片规划**：
  - **M8.1（界面与布局精修）**：根治分组截断后卡片粘连并打磨留白与连续引导线；修复 Git 浮窗打开二次偏移；子智能体胶囊简化为 `Codex · 运行中 1m40s`；轮次圆点轨在阅读区严格垂直居中并将对话搜索迁至标题栏右侧。
  - **M8.2（桌宠 2.5）**：主宠常驻映射主智能体，运行中子智能体动态召唤小号子宠（最多 3 只，会话隔离，点击直达进度）并庆祝离场；拖/传图片与文档时主宠跃落至附件栏边缘陪伴（无空位优雅回弹不遮挡）。
  - **M8.3（设置搜索与流式静默提醒）**：设置左侧栏顶部新增跨组实时搜索（中英文/别名匹配 + 直达高亮）；Agent 运行中超 90s 无进展时温和提示可能已断流（审批与子智能体活跃期不误报）。
  - **M8.4（拖放与粘贴文件增强）**：拖入 Finder 文件夹到侧边栏一键打开/新建本地项目；复制代码/文本或 >20 MiB 大文件粘贴/拖入输入框自动转宿主原生路径引用。
