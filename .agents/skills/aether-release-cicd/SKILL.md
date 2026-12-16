---
name: aether-release-cicd
description: >-
  agy-aether 发版定版、预构建打包与 GitHub Actions CI/CD 规范。凡涉及版本号自动推导、CHANGE.md 归档、预构建发行包打包、.github/workflows/release.yml 维护、创建/重推版本 Tag、发版失败返工或跨平台 Actions 排障时激活，确保严格遵循 SemVer 规则、仅 Tag 触发、SHA-256 仓库兼容与「version tag 必须指向 release 提交」红线。
---

# agy-aether 发版与 CI/CD 规范

本规范沉淀 `agy-aether` 已定型的自动化发版、预构建插件打包与 GitHub Actions 发布流水线标准。凡涉及发版准备、Tag 管理、打包脚本或 CI/CD 工作流调整均须遵循本规范。

---

## 1. Release 载体与产物定位

- **发布载体**：**GitHub Release 预构建免编译插件包**（`agy-aether-<tag>.tar.gz`、`agy-aether-<tag>.zip`、`SHA256SUMS.txt` 与自动提取的 Release Notes）。
  - 本项目为纯 ESM 零运行期依赖（`package.json` `dependencies` 保持为空）的 Antigravity 插件，**不打包 `.dmg` / `.pkg` 原生应用安装包**，**不发布 npm 包**（`"private": true`）。
- **打包脚本**：[scripts/package-release.mjs](../../../scripts/package-release.mjs)（`pnpm run release:pack`）
  - 仅打包运行与安装所需最小文件集：`plugin.json`、`mcp_config.json`、`hooks.json`、`README.md`、`CHANGE.md`、`sidecars/aether/sidecar.json`、`skills/**`、预编译 `dist/*`（5 个产物）、`scripts/install.mjs`、`scripts/uninstall.mjs`，以及发行包专用可执行（`0o755`）`install.sh` / `uninstall.sh`。
  - 发行包内 `install.sh` / `uninstall.sh` **零 `pnpm`、零编译**：优先使用系统 `Node >= 22.13`，macOS 缺失或版本不足时自动回退至 `Antigravity Helper`（`ELECTRON_RUN_AS_NODE=1`），实现终端用户零 Node / 零 pnpm 安装。
  - macOS 下调用 `tar` 必须携带 `COPYFILE_DISABLE=1`，防止混入 `._*` 扩展属性文件；`SHA256SUMS.txt` 使用标准双空格排序格式，同时兼容 `sha256sum -c`（Linux）与 `shasum -a 256 -c`（macOS）。

---

## 2. 自动定版与三真源同步纪律

严格遵循 [docs/versioning.md](../../../docs/versioning.md) 与 [scripts/release.mjs](../../../scripts/release.mjs)，**禁止随意指定或提前预设版本号**：

1. **自动定版规则（SemVer 2.0.0 + Conventional Commits）**：
   - 基于 `main` 最近正式标签与 `git log <baseTag>..HEAD --no-merges` 的最高提交级别自动计算唯一目标版本（优先级 `BREAKING > feat > fix/perf/other`，单次最多递增 1 步）：
     - `0.x`：`BREAKING` 或 `feat` → `0.(Y+1).0`（仅显式传 `--promote-1.0` 才升至 `1.0.0`）；其余 → `0.Y.(Z+1)`。
     - `1.x+`：`BREAKING` → `(X+1).0.0`；`feat` → `X.(Y+1).0`；其余 → `X.Y.(Z+1)`。
   - 预发布通道通过 `--pre alpha|beta|rc` 自动递增同前缀序号（`.1` 起步）。
2. **标准脚本命令**：
   - `pnpm run release:check [--json]`：只读预览基线标签、提交分类统计与推导版本。
   - `pnpm run release:prepare [--pre alpha|beta|rc] [--promote-1.0] [--date YYYY-MM-DD]`：原子同步更新 **3 处版本真源**（`package.json`、`plugin.json`、`src/shared/protocol.ts` 的 `VERSION`）并归档 `CHANGE.md` 中非空的 `## [Unreleased]`，随后复位空 `[Unreleased]`；脚本绝不执行 Git 写操作。
   - `node scripts/release.mjs verify-tag <tag>`：校验严格 SemVer 标签格式、3 处真源一致性与 `CHANGE.md` 对应归档章节存在。
   - `node scripts/release.mjs notes <tag>`：提取 `CHANGE.md` 对应章节并附带安装与校验说明。
3. **测试解耦**：单元测试断言版本号时必须导入 `VERSION` 常量（如 `src/shared/protocol.ts`），禁止硬编码版本字面量。

---

## 3. Version Tag 提交信息红线（强制洁癖约束）

1. **Tag 必须指向 release 提交**：
   - 每一个版本标签（`vX.Y.Z` 或 `vX.Y.Z-(alpha|beta|rc).N`）所指向的 commit，其提交标题（subject）**必须是正式的 release 信息**：
     ```text
     chore(release): vX.Y.Z
     ```
   - **严禁**将版本标签直接打在普通 `fix:`、`feat:`、`docs:`、`chore(ci):` 或默认 `Merge branch 'dev'` 提交上。
2. **发布失败时的强制返工流程**：
   - 如果某次推送 `vX.Y.Z` 后 GitHub Actions 执行失败（例如测试、校验或打包报错）：
     1. 先修复问题并正常提交修复 commit（例如 `fix(...): ...`），并合入 `dev` / `main`；**绝不直接把 `vX.Y.Z` 挪到该 `fix:` 提交上**。
     2. **未成功对外发版（尚无正式 GitHub Release）时**：在所有修复合入 `main` 后，必须**再次创建一个新的 release 提交**作为标签落点：
        - 合并分支时显式指定合并提交信息：`git merge --no-ff dev -m "chore(release): vX.Y.Z"`；或
        - 若已在 `main` 上修复完毕且无文件待改，显式创建一个收口提交：`git commit --allow-empty -m "chore(release): vX.Y.Z"`（或伴随必要文档/变更同步提交）。
        - 然后再将附注标签指向该新提交并重推：`git tag -f -a vX.Y.Z -m "Release vX.Y.Z" && git push origin main && git push origin -f refs/tags/vX.Y.Z`。
     3. **已成功对外发版时**：严禁覆写既有已发布标签，必须按 SemVer 递增修订号（如 `vX.Y.(Z+1)`）重新走定版、创建 `chore(release): vX.Y.(Z+1)` 并推送新标签。
3. **打 Tag 前必跑双自检**：
   ```bash
   git log -1 --pretty=%s               # 必须严格等于 chore(release): vX.Y.Z
   node scripts/release.mjs verify-tag vX.Y.Z
   ```

---

## 4. GitHub Actions 工作流架构与避坑清单

### 4.1 仅 Tag 触发与三阶段流水线

- 仓库仅保留单一工作流 [.github/workflows/release.yml](../../../.github/workflows/release.yml)，触发条件严格限定为 **`on: push: tags: ['v*']`**。
  - **禁止**新增在分支 `push` 或 `pull_request` 时自动触发的 CI 工作流，避免日常开发反复消耗 Actions 额度。
- 三阶段门禁与发布流：
  1. **`verify`（`ubuntu-latest`，`permissions: contents: read`）**：`verify-tag` → `format:check` / `lint` / `typecheck` / `build` / `test` → 打包 + `sha256sum -c` + 隔离 `HOME` 下 `./install.sh` / `./uninstall.sh` 冒烟。
  2. **`verify-macos`（`macos-latest`，`needs: verify`，`permissions: contents: read`）**：`pnpm test` → macOS 打包 + `shasum -a 256 -c` + 隔离 `HOME` 下 `./install.sh` / `./uninstall.sh` 冒烟。
  3. **`publish`（`ubuntu-latest`，`needs: [verify, verify-macos]`，`permissions: contents: write`）**：构建、打包、校验 `SHA256SUMS.txt`、生成 `RELEASE_NOTES.md`，调用 Runner 内置 `gh release create --verify-tag` 发布（正式 Tag 传 `--latest`，含 `-alpha` / `-beta` / `-rc` 自动传 `--prerelease`）。

### 4.2 已知环境硬坑与强制约束

1. **SHA-256 Git 仓库兼容（高危）**：
   - 本仓库启用了 Git SHA-256 对象格式（`.git/config` 中 `objectformat = sha256`，64 位 commit 哈希）。
   - 所有 checkout 步骤必须使用 **`actions/checkout@v7`**（或更高原生支持 SHA-256 仓库的版本）并显式设置 `env: GIT_DEFAULT_HASH: sha256`，严禁回退至 `actions/checkout@v4`（会报 `fatal: mismatched algorithms: client sha1; server sha256` 或 `couldn't find remote ref <64位hash>`）。
2. **Action 版本与 Node 24 运行时**：
   - 统一使用 `actions/checkout@v7`、`pnpm/action-setup@v6`（`version: 12`）、`actions/setup-node@v7`（`node-version-file: .nvmrc`、`cache: pnpm`），避免 Node 20 废弃告警与 lockfile 版本漂移。
3. **Linux `dash` 与 macOS Shell 差异**：
   - `ubuntu-latest` 默认 `/bin/sh` 为 `dash`，路径不存在或沙箱拦截报错可能输出 `Directory nonexistent`（而非 macOS 的 `No such file or directory` / `Operation not permitted`）。凡涉及子进程 Shell 错误文案断言的测试，必须同时兼容 Linux `dash` 与 macOS 输出。
4. **最小权限与注入防护**：
   - 所有 checkout 设置 `persist-credentials: false`；`verify` / `verify-macos` 仅授予 `contents: read`，仅 `publish` 授予 `contents: write`。
   - 禁止在 `run:` Shell 中直接展开 `${{ github.ref_name }}` 等不可信上下文表达式，一律通过环境变量 `$GITHUB_REF_NAME` 与 `$GITHUB_REPOSITORY` 读取。

---

## 5. 标准发版检查清单（仅在用户明确授权后执行）

1. 在 `dev` 运行 `pnpm run release:check` 确认自动推导的目标版本 `vX.Y.Z`。
2. 运行 `pnpm run release:prepare`（预发布追加 `--pre alpha|beta|rc`），检查 `package.json`、`plugin.json`、`src/shared/protocol.ts` 与 `CHANGE.md` 变更。
3. 执行全量本地门禁：`pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm test && pre-commit run --all-files`。
4. 提交发布准备变更并同步 `dev`，合并至 `main` 并确保 `main` 顶部提交消息严格为 `chore(release): vX.Y.Z`。
5. 执行双自检（`git log -1 --pretty=%s` 与 `node scripts/release.mjs verify-tag vX.Y.Z`）。
6. 在该 `chore(release): vX.Y.Z` 提交上创建附注标签并推送：
   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin main --follow-tags
   ```
7. 观察 GitHub Actions `Release` 工作流全部通过并确认 Release 资产与校验和无误；若失败，严格按第 3 节返工流程修复后再建新的 `chore(release): vX.Y.Z` 提交重打标签。
