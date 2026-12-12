# 变更日志（CHANGE.md）

本文件记录 `agy-aether` 项目的全部重要变更，遵循 Keep a Changelog 风格。

> **版本发布约定**：每次对仓库进行更改时，均须将改动追加记录到下方**未发布**分区；**当且仅当用户明确宣布发布新版本时**，才汇总未发布改动并归档至对应正式版本号下。

---

## [v0.1.0] - 未发布

### 新增

- 初始化 TypeScript + `esbuild`（零运行时依赖 ESM 产物）+ `node:test` 工程底座与运行时锁定配置（`.nvmrc`、`tsconfig.json`、`eslint.config.mjs`、`.prettierrc.json`、`plugin.json`）。
- 新增强类型配置模型 `src/shared/config.ts`、最小 Sidecar 入口 `src/sidecar/main.ts` 与单元测试 `tests/config.test.ts`。
- 新增 `.pre-commit-config.yaml`，接入基础文件校验、`prettier`、`eslint`、`tsc` 与 `node:test` 门禁。
- 新增根目录治理文档（`AGENTS.md`、`README.md`、`CHANGE.md`）与 `docs/` 核心设计文档（`spec.md`、`architecture.md`、`workflow.md`、`roadmap.md`）。
- 安装项目级外部 Skills（`mcp-builder`、`frontend-design`、`typescript-advanced-types`、`browser-testing-with-devtools`、`node`）并生成 `skills-lock.json`。
- 新增根目录 [COMPOSE.md](COMPOSE.md) 使用与部署启动指南，并在 `AGENTS.md` 与 `README.md` 中同步文档索引。
- 新增 [docs/m1-plan.md](docs/m1-plan.md) M1 详细执行计划（拆分为 M1.1 / M1.2 / M1.3 三个子切片），并同步细化 [docs/spec.md](docs/spec.md) 中 M1 交互与配置规格。
- 完成 **M1.1** 核心底座与 CDP 注入引擎：新增 `userBubbleTint` 配置与 `src/shared/protocol.ts` 双向桥接协议，实现 `src/core/`（路径、原子写入/PID 锁、配置与资源热监听、macOS 系统字体扫描）、`src/cdp/`（端口探测、原生 WebSocket CDP 客户端、Target 状态机、macOS 冷启动熔断与直启 App 脚手架）、完整 Sidecar 编排、`sidecars/aether/sidecar.json`、双目标 `esbuild` 打包与 `install:local`/`dev`/`doctor` CLI 脚本，并补充 28 项单元测试。
- 完成 **M1.2** 渲染端桥接与样式字体引擎：实现 `src/injected/bridge.ts`、`selectors.ts`、`font-css.ts`（`@font-face` + `unicode-range` 中英分流与 `.xterm`/图标字体隔离）、`font-enumerator.ts`（`queryLocalFonts` 优先 + Sidecar 降级与中文别名）、`style-engine.ts`（`compact`/`user-bubble`/`fonts`/`custom-css` 四槽位零残留生命周期）与模块化 `src/injected/index.ts` 注册表，单元测试扩展至 46 项。
- 完成 **M1.3** 简体中文汉化引擎与原生内嵌设置弹窗：实现 `src/injected/i18n-dict.ts`（307 条高频词条 + 动态正则文案 + 本地词典覆盖 + 非 UI 文本跳区）、`i18n-engine.ts`（`MutationObserver` + rAF 批处理、`WeakMap` 无损还原与保护区隔离）及 `settings-modal.ts`（右上角标题栏按钮 + `Cmd/Ctrl+Shift+,` 快捷键、Shadow DOM 原生明暗主题适配与 4 个 M1 分类面板），单元测试扩展至 60 项，M1 全部代码切片交付完毕。

### 变更

- 适配 `.agents/skills/codex-delegation/SKILL.md` 至本项目 Node.js / TypeScript / `pnpm` 技术栈与验证门禁。
