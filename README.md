<p align="center">
  <img src="docs/assets/aether-logo.svg" width="84" height="84" alt="Aether Logo" />
</p>

<h1 align="center">Aether for Antigravity</h1>

<p align="center">
  面向 Antigravity 的轻量、高质感单一增强插件（独立干净重写，MIT 协议）。
</p>

## 核心能力

- **界面、字体与自定义组件**
  - 简体中文界面适配（覆盖侧栏、会话操作菜单、弹窗与设置，支持本地词典热重载，不改动聊天正文与代码块）
  - 独立的「紧凑聊天排版」与「紧凑左侧边栏」开关，用户消息气泡预设圆点色板与原生取色器自定义着色，及 `custom.css` 热重载
  - 中文、英文、代码三分离自定义字体（拉丁/数字优先走英文字体、CJK 自动回退中文字体、代码字体支持连字开关且不破坏 `.xterm` 终端）
  - 固定尺寸原生内嵌设置弹窗（零额外 Aux Pane）与统一柔和桌面组件体系（五态按钮、精细圆角 SVG Checkbox、行内胶囊 Toggle Chip、`Tooltip` / `Toast` / `Alert` / `Modal` / `PopConfirm`）
- **光影、动效与桌宠**
  - 主页 3 层极光呼吸微光（可调强度）与双波峰防抖星尘交互波纹（支持「仅点击显示 / 点击和移动显示」切换，失焦自动 0 FPS 静止）
  - 工作时输入框流光与侧栏进行中会话流光（等待审批切换琥珀色）；阻尼弹簧平滑光标（含微光彗星拖影与 IME 退让）
  - 输入框上方像素桌宠 2.0（内置 12 套原创 MIT 角色 + `mascots/` 本地 PNG 精灵表/GIF/WebP 热加载，静音微符号表达，支持单宠/双宠同屏、自然随机巡逻、双击随机抛接球、尺寸档位、输入/工作/歇息/沉睡 10 态联动与水平拖拽）
- **遥测与极简无框仪表盘**
  - 聊天栏无胶囊无圆环直显核心指标（5 小时配额、一周配额、Token 速率、缓存命中率、上下文窗口占用均可独立开关，支持余量阈值与自定义色阶），点击图标展开极简无框分割线仪表盘（单行横向双条配额、上下文分段条与紧密成组图例、底部 4 列等宽 KPI 与用量分布）
  - 每轮回复底栏指标（可自由组合展示 Token、缓存命中、耗时、模型、子智能体）与回复顶部工具明细聚合
- **工作流、模型选择与外部子智能体**
  - 2D 家族模型选择器与 7 档思考强度滑块（会话级目录缓存 0ms 瞬开、家族标题直显 `5h / 周` 配额余量、无框触发器融入输入框）
  - 侧栏项目分组（与原生「项目」同级置顶、统一 `+` 弹窗管理、悬浮右侧二级菜单「加入分组」、`PopConfirm` 删除确认）
  - 分支会话按钮（智能避让原生分支按钮 + `branch-session` Skill）、原生消息气泡内编辑重发、对话轮次目录与文件/对话右键菜单
  - 完整外部子智能体套件（MCP 服务 + Skill + `PreToolUse` 响应式唤醒 Hook，支持本机 Codex CLI、Claude Code CLI 与 Direct-API），提供会话级严格隔离的运行胶囊、独立「执行进度」结构化时间线浮窗与设置页后台任务兜底管理

## 目录概览

```text
agy-aether/
├── AGENTS.md                 # AI Agent 协作与工程规范
├── CHANGE.md                 # 变更日志（未发布区 + 发版归档）
├── COMPOSE.md                # 使用、启动与部署指南
├── plugin.json               # Antigravity 插件清单
├── mcp_config.json           # 外部子智能体 MCP Server 注册清单
├── hooks.json                # PreToolUse 响应式唤醒 Hook 配置
├── install.sh / uninstall.sh # macOS 一键安装与安全卸载入口脚本
├── sidecars/aether/          # Antigravity Sidecar 启动清单
├── skills/                   # 插件内置 Skills（branch-session / external-subagent）
├── docs/                     # 核心设计文档（spec / architecture / workflow / roadmap / m*-plan）
├── scripts/                  # 构建、安装、卸载、诊断与开发热重载脚本
├── src/
│   ├── shared/               # 纯类型、配置 Schema、像素精灵与无副作用工具
│   ├── core/                 # 本地数据解析、持久化、Keychain 与领域服务
│   ├── cdp/                  # Zero-ASAR CDP 连接、端口探测、分支 CLI 与注入桥
│   ├── injected/             # 渲染端 UI、样式、汉化、光影、桌宠、分区与遥测模块
│   ├── mcp/                  # 外部子智能体 MCP Server、后端适配与唤醒 Hook
│   └── sidecar/              # Antigravity Sidecar 常驻进程入口与唤醒中继
├── tests/                    # Node 内置 node:test 单元测试
└── .agents/skills/           # 项目级 Agent 协作 Skill（codex-delegation）
```

## 环境要求

- **Node.js**: `>= 22.13.0`（`.nvmrc` 锁定 `22`；生产运行产物零第三方依赖，可由系统 Node 或 `agy-node` 启动）
- **包管理器**: `pnpm`
- **质量门禁**: `pre-commit`
- **平台**: 优先适配 macOS，架构保持跨平台整洁

## 快速开始

```bash
# 安装开发依赖并启用 git pre-commit 钩子
pnpm install
pre-commit install

# 类型检查、代码规范、构建与单元测试
pnpm run typecheck
pnpm run lint
pnpm run build
pnpm test

# 全量质量门禁
pre-commit run --all-files

# 一键安装、自检与卸载（卸载默认保留个人数据，可按需追加 --purge-data / --purge-launcher）
./install.sh
pnpm run doctor
./uninstall.sh
```

## 文档导航

- [使用、启动与部署指南](COMPOSE.md)
- [产品规格说明](docs/spec.md)
- [系统总体架构](docs/architecture.md)
- [核心业务流程](docs/workflow.md)
- [里程碑路线图](docs/roadmap.md)
- [版本号与发布规范](docs/versioning.md)
- [M1 详细执行计划](docs/m1-plan.md)
- [M3 详细执行计划](docs/m3-plan.md)
- [M4 详细执行计划](docs/m4-plan.md)
- [M5 详细执行计划](docs/m5-plan.md)
- [M6 详细执行计划](docs/m6-plan.md)
- [变更日志](CHANGE.md)

## 致谢与参考

- [agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)
- [obsidian-prism](https://github.com/RMvdesi/obsidian-prism)
- [vscode-pets](https://github.com/tonybaloney/vscode-pets)（像素桌宠交互灵感参考，详见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)）
