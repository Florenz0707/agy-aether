---
name: codex-delegation
description: >-
  协调主代理与本机 Codex CLI（gpt-6.2-sol / high）的隔离 worktree 协作流程。当用户沟通代码功能开发、缺陷修复、重构或自动化测试需求时激活：由主代理对齐需求与计划、派发 Codex 在独立 Git worktree 中修改代码，验收后切回 idle 并将主工作区切至含未提交改动的任务分支供预览；纯文档更新、简单配置和 Git 操作直接由主代理完成，不调用 Codex。
---

# Codex 隔离 Worktree 协作规范（agy-aether / Node.js + TypeScript）

## 1. 职责分工

- **主代理**：需求对齐、方案拆解、实时核对 Git/worktree 状态、纯文档与 `CHANGE.md` 更新、轻量配置、Git 分支管理、最终代码审校与独立门禁验证、授权后提交合并。
- **Codex CLI**：仅在隔离 worktree `/tmp/codex-wt/agy-aether` 中执行实质性代码与自动化测试改动，禁止改动主工作区及执行任何 Git 写操作。

## 2. Codex 调用约定与硬限制

- **固定模型与推理强度**：`-m gpt-6.2-sol -c model_reasoning_effort=high`。
- **常驻隔离 worktree + `idle` 停泊**：`/tmp/codex-wt/agy-aether` 在任务前后均保持干净并停泊在本地占位分支 `idle`（严禁向 `idle` 提交/合并/推送）。
- **沙箱模式**：只读 `-s read-only`；实施 `-s workspace-write`。
- **禁止 Git 写操作**：Codex 不执行 `commit` / `merge` / `rebase` / `push` / `tag` / 切分支。
- **遵守根目录 [AGENTS.md](../../../AGENTS.md)**：分支前缀 `feat/`、`fix/`、`refactor/`、`test/`、`chore/`、`docs/`（禁 `codex/`），禁滥用 `eslint-disable` / `@ts-ignore` / `@ts-expect-error` / `test.skip`，严禁复制任何 GPL-3.0 代码，不触碰无关文件，不泄露密钥凭据。

## 3. 标准执行流程

- **阶段 A（主代理）**：执行 `git status -sb && git branch -vv && git worktree list`；阅读 `docs/` 与相关源码；对齐需求范围与验收标准。
- **阶段 B（主代理）**：
  - 确保 `/tmp/codex-wt/agy-aether` 停泊在 `idle`（首次创建：`git worktree add -b idle /tmp/codex-wt/agy-aether <base-ref>`）；
  - 在 worktree 切出任务分支 `<prefix>/<task-slug>`；
  - 准备 Node/TS 环境：依赖未改动时复用本机 pnpm store 执行 `pnpm --dir /tmp/codex-wt/agy-aether install --frozen-lockfile`（如涉及依赖变更则独立执行 `pnpm install`；交接前不残留临时软链）。
- **阶段 C（派发 Codex）**：
  - 首轮：`codex exec -C /tmp/codex-wt/agy-aether -s workspace-write -m gpt-6.2-sol -c model_reasoning_effort=high -o /tmp/codex-wt/agy-aether-<task-slug>.last.md "<5要素任务单>"`
  - 返工：`codex exec resume <session_id> -m gpt-6.2-sol -c model_reasoning_effort=high -o /tmp/codex-wt/agy-aether-<task-slug>.last.md "<精准审校反馈>"`（超过 2 轮未收敛或跑偏则重置会话）。
- **阶段 D（主代理独立审校与交接）**：
  1. 逐文件审阅 `git diff`，重点核对：
     - `src/shared` -> `src/core` -> `src/cdp` / `src/mcp` / `src/injected` -> `src/sidecar` 单向分层边界；
     - `package.json` `dependencies` 保持为零（无运行期第三方依赖）；
     - 注入端动效空闲/失焦自动停绘（0 FPS）、不污染聊天正文与 `.xterm` 终端样式；
     - 文件写入原子性、密钥防泄露与新增测试的有效性；
  2. 主代理同步更新 `CHANGE.md` 与 `docs/`，并在 worktree 独立跑完门禁：`pnpm run typecheck && pnpm run lint && pnpm test && pre-commit run --all-files`；
  3. 确认主工作区干净后，在 worktree 执行 `git stash push -u -m "codex-handoff:<task-branch>"` 并切回 `idle`；在主工作区 `git checkout <task-branch>` 并 `git stash pop stash@{0}` 供用户预览；
  4. 清晰汇报验证结果，**仅在用户明确授权后**在主工作区执行提交与合并。
