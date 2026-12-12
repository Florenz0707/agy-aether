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

### 变更

- 适配 `.agents/skills/codex-delegation/SKILL.md` 至本项目 Node.js / TypeScript / `pnpm` 技术栈与验证门禁。
