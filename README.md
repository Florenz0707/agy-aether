# Aether for Antigravity

面向 Antigravity 的轻量、高质感单一增强插件（独立干净重写，MIT 协议）。
设计灵感源自 `agy-powertools` 与 `obsidian-prism`，只保留高频核心能力并在保留宿主原生明/暗色主题底座的前提下统一重构，彻底消除多插件并行注入带来的冲突与冗余开销。

## 核心能力

- **界面、字体与样式**
  - 简体中文界面适配（覆盖侧栏、菜单、弹窗与设置，支持本地词典热重载，不改动聊天正文与代码块）
  - 更紧凑的聊天排版与自定义样式 `custom.css` 热重载
  - 中文、英文、代码三分离自定义字体（拉丁/数字优先走英文字体、CJK 自动回退中文字体、代码字体支持连字开关且不破坏 `.xterm` 终端）
  - 宿主原生内嵌设置弹窗（零额外 Aux Pane 侧边栏）
- **光影与桌宠**
  - 主页背景微光（可调强度）与字符背景/交互波纹场（对话页支持可选轻量字符波纹）
  - 工作时输入框流光（多配色与速度调节，空闲停绘）与侧栏进行中会话流光（等待审批切换琥珀色）
  - 输入框上方精简高质感像素桌宠（螃蟹 / 小猫 / 小鲸鱼 / 白龙，支持单宠/双宠同屏、对话状态联动动画、点击互动与拖拽）
- **遥测与单轮指标**
  - 输入框旁紧凑胶囊/圆环：5 小时 + 每周配额双环、上下文窗口拆解圆环、Token 速度与缓存命中率指示（悬停/点击展开详情浮窗）
  - 每轮回复底栏指标：单轮 Token 总用量、耗时与缓存命中率
- **工作流与外部子智能体**
  - 侧栏项目分区（分组增删改、折叠、拖拽归组，支持一键迁移既有 `obsidian-prism` 分区配置）
  - 分支会话（历史回复栏按钮 + `branch-session` Skill）与已发消息原位编辑重发
  - 完整外部子智能体套件（MCP 服务 + Skill + `PreToolUse` 响应式唤醒 Hook，支持本机 Codex CLI、Claude Code CLI 与 OpenAI / Anthropic / Gemini Direct-API）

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
- [M1 详细执行计划](docs/m1-plan.md)
- [M3 详细执行计划](docs/m3-plan.md)
- [M4 详细执行计划](docs/m4-plan.md)
- [变更日志](CHANGE.md)
