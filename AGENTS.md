# AGENTS.md — agy-aether 项目代理开发规范

本文档面向在本仓库协作的 AI Agent，定义项目定位、Git 纪律、工程质量红线、架构分层边界与文档同步规范。

---

## 1. 项目定位与运行时约束

- **项目目标**：打造轻量、高质感、独立干净重写的 Antigravity 单一增强插件 `agy-aether`（MIT 协议 / 自用友好），用于替代同时安装 `agy-powertools` 与 `obsidian-prism` 带来的冲突与冗余开销。
- **核心功能边界**：
  - **界面与排版**：保留宿主原生明/暗色主题底座；简体中文界面适配（支持本地词典热重载）；更紧凑的聊天排版；自定义中/英/代码三分离字体（拉丁优先、CJK 回退、代码独立及连字开关、不破坏终端）；`custom.css` 热重载；原生内嵌设置弹窗（不额外挂载 Aux Pane）。
  - **光影与桌宠**：主页背景微光、主页与对话页可选轻量字符背景与交互波纹、工作输入框流光、侧栏进行中会话流光（等待审批切琥珀色）；输入框上方精简高质感像素桌宠（支持螃蟹/小猫/小鲸鱼/白龙单宠或双宠、状态机动画、点击互动与拖拽）。
  - **遥测与统计**：输入框旁紧凑胶囊/圆环（5h + 周配额双环、上下文拆解圆环、Token 速度与缓存命中率、悬停/点击浮窗详情）与每轮回复底栏指标（Token 总量、耗时、缓存命中率）。
  - **工作流与扩展**：侧栏项目分区（支持增删改/折叠/拖拽归组及从 `obsidian-prism` 一键迁移）、分支会话（回复栏按钮 + `branch-session` Skill）、消息原位编辑重发；完整外部子智能体套件（MCP 服务 + Skill + `PreToolUse` 响应式唤醒 Hook，支持本机 Codex CLI、Claude Code CLI 与 Direct-API）。
- **明确非目标**：不做重型多日历史账单/汇率/多设备同步大盘、不做多谷歌账号切换与免 TUN 代理、不做内置多套整页覆盖主题皮肤、不做 Aux Pane 独立管理页、**严禁复制任何 GPL-3.0 代码**（所有设计均须独立干净重写）。
- **锁定运行时与工具链**：
  - 包管理器：严格使用 `pnpm`（`package.json` `dependencies` 保持为空，生产产物零第三方运行时依赖）。
  - 运行时版本：`.nvmrc` 锁定 Node 22 基线，`engines.node >= 22.13.0`（可由本机 Node 或 Antigravity 自带 `agy-node` 运行）。
  - 开发构建：TypeScript 严格模式（`strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`erasableSyntaxOnly`）+ `esbuild` 打包为纯 ESM 产物至 `dist/`，单元测试使用 Node 内置 `node:test`。
  - 目标平台：优先完整支持 macOS，同时保持路径/进程抽象层跨平台整洁。

---

## 2. Git 与分支协作纪律

1. **独立任务独立分支**：
   - 每个独立需求、缺陷修复或重构必须新建功能分支，禁止在同一分支混杂无关改动。
   - 分支命名必须使用语义前缀：`feat/`、`fix/`、`refactor/`、`test/`、`chore/`、`docs/`。
   - **禁止**使用 `codex/` 前缀；`idle` 仅用于隔离 worktree 停泊，严禁向 `idle` 提交、合并或推送。
2. **禁止擅自 Git 写操作**：
   - **未经用户明确授权**，严禁执行 `git commit`、`git merge`、`git rebase`、`git push`、`git tag` 或覆盖/丢弃用户未提交改动。
   - 每次任务开始必须实时核对 `git status -sb && git branch -vv && git worktree list`。
3. **多代理分工与项目规范 Skill**：
   - 遵循 [.agents/skills/codex-delegation/SKILL.md](.agents/skills/codex-delegation/SKILL.md)：主代理负责规划、纯文档、Git 管理与独立审校；Codex CLI 仅在隔离 worktree `/tmp/codex-wt/agy-aether` 内实施实质性代码与测试改动。
   - 所有提交必须遵循 Conventional Commits（`<type>(<scope>)[!]: <subject>`），以便按 [docs/versioning.md](docs/versioning.md) 自动推导版本号。
   - 涉及渲染端前端界面、控件、通知、侧栏、聊天栏或宿主样式覆盖的改动，必须先遵循 [.agents/skills/aether-ui-standards/SKILL.md](.agents/skills/aether-ui-standards/SKILL.md)。
   - 涉及发版定版、Tag 管理、预构建打包或 GitHub Actions CI/CD 流水线的改动，必须先遵循 [.agents/skills/aether-release-cicd/SKILL.md](.agents/skills/aether-release-cicd/SKILL.md)。

---

## 3. 代码质量与架构红线

1. **必跑 `pre-commit`**：
   - 每次改动完毕必须执行 `pre-commit run --all-files`（仓库尚无初始提交时执行 `pre-commit run --files <全部变动文件>`）并确保全部钩子通过；严禁 `--no-verify`。
2. **禁止掩盖缺陷**：
   - 禁止随意添加 `eslint-disable`、`@ts-ignore`、`@ts-expect-error` 或跳过测试（`test.skip`）。
   - 不触碰无关文件，不提交 `.env`、密钥、本机账号凭据、用户私有 `custom.css` 或大体积临时产物。
3. **架构分层与单向依赖**：
   - `src/shared/`：纯类型定义、配置 Schema、常量与无副作用纯函数，**禁止依赖任何 Node I/O 或 DOM API**。
   - `src/core/`：本地数据读写与领域解析（配置持久化、项目分区、会话 Transcript/Protobuf 解析、额度与遥测聚合、字体/词典/CSS 加载），仅依赖 `src/shared/` 与 Node 内置模块。
   - `src/cdp/`：CDP 调试端口发现、macOS 冷启动检测/重启协调、Target 状态机与注入桥接，仅依赖 `src/shared/` 与 `src/core/`。
   - `src/injected/`：运行在 Antigravity 渲染进程内的轻量模块（样式注入、字体、汉化、设置弹窗、遥测 UI、项目分区、分支/编辑按钮、背景微光/字符波纹、流光、桌宠），仅依赖 `src/shared/` 与浏览器原生 API，**禁止引入 Node 模块**。
   - `src/mcp/`：外部子智能体 MCP Server、CLI/API Adapter 与唤醒 Hook 桥接，依赖 `src/shared/` 与 `src/core/`。
   - `src/sidecar/`：Sidecar 常驻进程装配入口，负责编排 `core`、`cdp` 与本地控制面，禁止反向被其他层依赖。
4. **性能与安全红线**：
   - 注入端所有动效（微光、字符波纹、输入框/侧栏流光、桌宠）在空闲或窗口失焦/不可见时必须自动暂停 `rAF` 渲染（0 FPS 静止），不得长期占用主线程或制造长帧。
   - 所有持久化文件写入采用临时文件 + 原子替换；Direct-API 密钥禁止明文写入日志或配置导出文件。
   - 汉化与样式注入严禁修改聊天正文语义内容、代码块文本或破坏 `.xterm` 终端字符对齐。

---

## 4. 文档与 `CHANGE.md` 同步规范

### 4.1 `docs/` 目录规范

- `docs/` 存放产品规格、架构设计、业务流程与里程碑计划。
- **使用中文编写，使用简洁的英文文件名**（小写加连字符）。
- 涉及架构、配置 Schema、注入契约或核心业务流程的改动必须同步更新对应文档。
- 根目录使用与部署指南：[COMPOSE.md](COMPOSE.md)（涉及构建脚本、CLI 命令、环境变量或安装启动流程的改动须同步更新）。
- 当前 `docs/` 文档索引：
  - [docs/spec.md](docs/spec.md) — 产品需求规格与配置契约
  - [docs/architecture.md](docs/architecture.md) — 系统总体架构与分层模块设计
  - [docs/workflow.md](docs/workflow.md) — 核心业务流程、数据流与边界降级
  - [docs/roadmap.md](docs/roadmap.md) — 里程碑执行计划与验收标准
  - [docs/versioning.md](docs/versioning.md) — SemVer 2.0.0 与 Conventional Commits 自动定版及发版清单
  - [docs/compatibility.md](docs/compatibility.md) — Antigravity 宿主兼容矩阵、单模块熔断与核心 DOM 契约
  - [docs/plan/m1-plan.md](docs/plan/m1-plan.md) — M1 详细执行计划与子切片验收矩阵
  - [docs/plan/m3-plan.md](docs/plan/m3-plan.md) — M3 详细执行计划与子切片验收矩阵
  - [docs/plan/m4-plan.md](docs/plan/m4-plan.md) — M4 详细执行计划与子切片验收矩阵
  - [docs/plan/m5-plan.md](docs/plan/m5-plan.md) — M5 详细执行计划与子切片验收矩阵（热重载、遥测与自定义、聊天增强、模型选择器、平滑光标、桌宠 2.0）
  - [docs/plan/m6-plan.md](docs/plan/m6-plan.md) — M6 详细执行计划与子切片验收矩阵（右键与光标修复、子智能体进度与隔离、紧凑双排仪表盘、设置与 Release 收口）
  - [docs/plan/m7-plan.md](docs/plan/m7-plan.md) — M7 详细执行计划与子切片验收矩阵（重发 Skill 修复、宿主容错、草稿防丢、对话阅读升级、掉缓存/压缩标记、Git 分支栏与应用内更新）
  - [docs/plan/m8-plan.md](docs/plan/m8-plan.md) — M8 详细执行计划与子切片验收矩阵（界面精修、桌宠 2.5 动态子宠与附件跃落、设置搜索、流式静默提醒、拖放与粘贴增强）

### 4.2 `CHANGE.md` 与版本号自动确定规范

- 版本号遵循 **SemVer 2.0.0 + Conventional Commits** 自动推导规则，详见 [docs/versioning.md](docs/versioning.md)，**禁止随意指定或提前预设版本号**。
- 开发期每次改动均须追加记录到 `CHANGE.md` 顶部的 `## [Unreleased]` 分区（按 `新增 / 变更 / 修复 / 文档` 分类），不得修改 `package.json`、`plugin.json` 或 `src/shared/protocol.ts` 中的版本号。
- **当且仅当用户明确宣布发布新版本时**，按 `docs/versioning.md` 从 `git log <last-tag>..HEAD --no-merges` 自动推导唯一目标版本号，同步更新 3 处版本真源并归档 `CHANGE.md` 后再打 Tag。
