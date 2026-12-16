# 版本号与发布规范（Versioning）

本文档定义 `agy-aether` 的**确定性版本号自动推导规则**与发布同步清单。以后所有版本演进均须严格按本规则从 Git 提交历史自动确定唯一版本号，禁止随意指定或凭感觉跳号。

---

## 1. 核心原则

- **遵循 SemVer 2.0.0**：版本号格式为 `MAJOR.MINOR.PATCH`（Git Tag 带前缀 `v`，如 `v0.1.0`、`v0.2.0`、`v1.0.0`）。
- **与 Conventional Commits 强绑定**：版本号完全由自上个正式 Tag 以来的非合并提交（`git log <last-tag>..HEAD --no-merges`）最高变更级别确定。
- **开发期不预设版本号**：`CHANGE.md` 顶部固定使用 `## [Unreleased]` 汇总未发布改动，开发期间不提前改动代码中的版本字面量。
- **授权发版原则**：仅在用户明确宣布发版时执行版本号更新、日志归档与 Git Tag 创建。

---

## 2. Conventional Commits 书写约束

所有提交消息必须遵循：

```text
<type>(<optional scope>)[!]: <subject>

[optional body]

[optional footer(s)]
```

- **允许的 `<type>`**：
  - `feat`：新增用户可见功能、交互体验演进、新配置项或新 MCP/Skill 能力。
  - `fix`：缺陷修复、兼容性修复、内存/稳定性修复。
  - `perf`：不改变对外行为的性能或资源占用优化。
  - `refactor`：内部结构重构（非破坏性）。
  - `docs`、`test`、`chore`、`build`、`ci`、`style`、`revert`：文档、测试、工程杂项、构建、回滚等。
- **破坏性变更（Breaking Change）**：满足以下任一条件即视为破坏性变更：
  1. `<type>` 或 `<type>(<scope>)` 后紧跟 `!`（例如 `feat(config)!:`、`refactor!:`）；
  2. 提交正文或页脚包含以 `BREAKING CHANGE:` 或 `BREAKING-CHANGE:` 开头的说明。
  - 典型破坏性场景：不向后兼容的配置 Schema 变更、公共 MCP 工具名称/必填参数变更、插件目录结构或桥接协议不兼容变更。
- **合并提交处理**：`merge: <branch> into <target>` 不参与定级；推导版本号时只检查被合入的非 merge 提交。

---

## 3. 版本号自动推导矩阵

设 `main` 分支上最近可达的正式标签为 `vX.Y.Z`。自动定版从 Git 标签中筛选正式版本，再用 `git describe` 查找基线；也可用 `--from-tag vX.Y.Z` 显式指定已有的正式标签。脚本检查 `git log vX.Y.Z..HEAD --no-merges` 中的提交，按优先级 **`BREAKING > feat > fix/perf/other`** 取最高级别，单次只递增一步。多条 `feat` 合计递增一次 `MINOR`。

| 当前阶段                      | 周期内最高变更级别                               | 自动推导的目标版本 | 说明                                                     |
| :---------------------------- | :----------------------------------------------- | :----------------- | :------------------------------------------------------- |
| **`0.x` 演进期**（`X === 0`） | `BREAKING`（`!` 或 `BREAKING CHANGE:`）          | `0.(Y+1).0`        | `0.x` 阶段破坏性变更递增 `MINOR`；**不自动跳至 `1.0.0`** |
| **`0.x` 演进期**（`X === 0`） | `feat`                                           | `0.(Y+1).0`        | 新增用户可见功能递增 `MINOR`，`PATCH` 归零               |
| **`0.x` 演进期**（`X === 0`） | 仅 `fix` / `perf` / `refactor` / `revert` / 其他 | `0.Y.(Z+1)`        | 仅修复与加固递增 `PATCH`                                 |
| **`1.x+` 稳定期**（`X >= 1`） | `BREAKING`（`!` 或 `BREAKING CHANGE:`）          | `(X+1).0.0`        | 破坏性变更递增 `MAJOR`，`MINOR`/`PATCH` 归零             |
| **`1.x+` 稳定期**（`X >= 1`） | `feat`                                           | `X.(Y+1).0`        | 向后兼容的新功能递增 `MINOR`，`PATCH` 归零               |
| **`1.x+` 稳定期**（`X >= 1`） | 仅 `fix` / `perf` / `refactor` / `revert` / 其他 | `X.Y.(Z+1)`        | 仅修复与内部改进递增 `PATCH`                             |

### 补充规则

1. **晋升 `v1.0.0`**：仅当用户明确宣布 API/配置/核心体验稳定并指令发布 `v1.0.0` 时，才从 `0.x` 跃迁至 `1.0.0`。
2. **纯非代码周期**：若 `vX.Y.Z..HEAD` 仅含 `docs` / `test` / `chore` / `ci` / `style` 且无用户侧产物变化，默认不单独发版；如确需发版，按 `PATCH` 递增。
3. **预发布后缀（按需）**：用 `--pre alpha|beta|rc` 在自动推导出的目标版本后附加预发布后缀。同一目标版本、同一渠道从 `1` 开始，已有标签时取最大序号加一。
4. **无提交周期**：基线到 `HEAD` 没有非合并提交时，脚本停止定版。

---

## 4. 版本声明真源与发版清单

仓库内所有版本号声明必须保持严格一致，发版时须同步更新以下全部位置：

1. [package.json](../package.json)：`"version": "X.Y.Z"`
2. [plugin.json](../plugin.json)：`"version": "X.Y.Z"`
3. [src/shared/protocol.ts](../src/shared/protocol.ts)：`export const VERSION = 'X.Y.Z';`（同时驱动 Sidecar 运行态、MCP `serverInfo.version` 与设置页版本展示）
4. [CHANGE.md](../CHANGE.md)：将 `## [Unreleased]` 下全部条目归档到 `## [vX.Y.Z] - YYYY-MM-DD`，并在顶部恢复空的 `## [Unreleased]` 分区。

> **测试约定**：新增或修改单元测试断言版本号时，优先导入 `VERSION` 常量而非硬编码字面量，降低发版时的手工改动面。

### 标准发版流程（须获用户明确授权）

1. 在完整的本地 Git 历史中检查基线、提交分类统计和推导结果。可省略 `--json` 查看文本摘要。
   ```bash
   pnpm run release:check --json
   ```
2. 确认推导结果后执行 `pnpm run release:prepare`。脚本更新三处版本声明，将 `[Unreleased]` 的内容归档并复位，缺少待归档条目时退出。可用 `--date YYYY-MM-DD` 指定日志日期。脚本结束时仅输出建议的 Git 命令。
3. 执行完整门禁验证。需要本地发行包时，运行 `pnpm run release:pack`，输出路径默认为 `release-dist/`。
   ```bash
   pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm test
   pre-commit run --all-files
   ```
4. 审核差异后提交发布记录（`chore(release): vX.Y.Z`），合并至 `main`，并确保**版本标签指向的 commit 提交信息严格为 `chore(release): vX.Y.Z`**（禁止直接打在 `fix:` / `feat:` / 普通 `Merge branch` 提交上）。打标签前自检 `git log -1 --pretty=%s` 与 `node scripts/release.mjs verify-tag vX.Y.Z`，通过后创建附注标签并推送。GitHub Actions 仅在推送 `v*` 标签时触发，经 Linux 与 macOS 门禁及打包安装冒烟通过后自动发布 GitHub Release（上传 `.tar.gz`、`.zip` 与 `SHA256SUMS.txt`；预发布标签标为 Pre-release，正式标签标为 Latest）。
5. **发布失败返工约定**：若 Tag 触发的 Actions 失败，先修复问题并提交修复 commit，合并至 `main` 后**必须再创建一个新的 `chore(release): vX.Y.Z` 提交**，再将未正式发布的标签指向该新提交并重推；若该版本已正式对外发版，则不得覆写旧标签，须递增版本号发布下一版本。完整操作规范与环境避坑清单见 [.agents/skills/aether-release-cicd/SKILL.md](../.agents/skills/aether-release-cicd/SKILL.md)。

---

## 5. 当前基线推演示例

- **最新正式标签**：`v0.1.0`（`2026-12-15`）
- **自 `v0.1.0` 以来的非合并提交**：包含 `feat(ui): ...` 与 `feat(ui,mcp): ...`（处于 `0.x` 阶段，最高级别为 `feat`）
- **按规则自动推导的下个正式版本**：**`v0.2.0`**
