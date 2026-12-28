# 使用、启动与部署指南（COMPOSE.md）

> `agy-aether` 是运行在本机 Antigravity Desktop 内的轻量增强插件，由 **Antigravity Sidecar 常驻进程 + Zero-ASAR CDP 实时注入脚本 + 外部子智能体 MCP Server / PreToolUse Hook** 组成，生产运行产物零第三方依赖。

---

## 1. 开发环境准备

安装 `Node.js`（`>= 22.13.0`，`.nvmrc` 锁定 `22`）、`pnpm`、`pre-commit` 与 `Git`。在项目根目录执行：

```sh
# 1. 安装开发依赖（生产产物零第三方运行时依赖）
pnpm install --frozen-lockfile

# 2. 安装并运行本地 Git pre-commit 门禁
pre-commit install
pre-commit run --all-files
```

> 提示：`pre-commit run --all-files` 仅覆盖 Git 已跟踪文件；新增未跟踪文件请补充执行 `pre-commit run --files <文件...>`。

---

## 2. 本地配置与运行数据目录

插件的运行期状态与用户自定义资产独立存放在 `~/.gemini/antigravity/sidecar_data/agy-aether/`，与插件代码目录解耦，覆盖升级或重新安装不会丢失个人配置。

| 文件路径（相对数据目录）                          | 用途                                                                                            | 热重载 |
| :------------------------------------------------ | :---------------------------------------------------------------------------------------------- | :----- |
| `config.json`                                     | 插件主配置（对应 `src/shared/config.ts` 中 `AetherConfig`）                                     | 是     |
| `custom.css`                                      | 用户自定义样式表                                                                                | 是     |
| `custom-i18n.json`                                | 简体中文界面汉化自定义覆盖词典                                                                  | 是     |
| `mascots/`                                        | 本地自定义桌宠精灵包目录（子目录 `manifest.json` + PNG Sprite Sheet / GIF / WebP，单包 ≤2 MiB） | 是     |
| `project-partitions.json`                         | 侧栏项目分组结构                                                                                | 是     |
| `providers.json`                                  | 外部子智能体后端与供应商配置（敏感密钥优先存入 macOS Keychain）                                 | 是     |
| `workers/`、`wakeup/`                             | 外部子智能体运行记录、`PreToolUse` 所有权认领与 Sidecar 唤醒中继发现文件（`0600` 私有权限）     | —      |
| `mcp-diagnostics.log`、`mcp-diagnostics.log.prev` | MCP 与 Worker 脱敏诊断日志及上一代备份（各不超过 1 MiB，`0600` 私有权限）                       | —      |

### 可选环境变量（用于开发调试与隔离验收）

| 环境变量                        | 必填 | 默认值                                                         | 说明                                            |
| :------------------------------ | :--- | :------------------------------------------------------------- | :---------------------------------------------- |
| `AGY_AETHER_DATA_DIR`           | 否   | `~/.gemini/antigravity/sidecar_data/agy-aether`                | 覆盖插件运行期数据目录（测试/沙箱隔离用）       |
| `AGY_AETHER_DEVTOOLS_PORT_FILE` | 否   | `~/Library/Application Support/Antigravity/DevToolsActivePort` | 手动指定 CDP 端口文件路径                       |
| `AGY_AETHER_LOG_LEVEL`          | 否   | `info`                                                         | 日志级别（`debug` / `info` / `warn` / `error`） |
| `NODE_USE_ENV_PROXY`            | 否   | `0`                                                            | 防止本地回环 CDP / LS RPC 误走系统代理          |

---

## 3. CLI 构建、测试与本地开发启动方式

> 约定 CLI 退出码：`0` 成功，`1` 运行/连接/执行失败，`2` 参数或配置校验错误。

### 3.1 开发构建与测试命令

| 命令                         | 用途                                                 |
| :--------------------------- | :--------------------------------------------------- |
| `pnpm run typecheck`         | 运行 TypeScript 严格类型检查（`tsc --noEmit`）       |
| `pnpm run lint`              | 运行 ESLint 静态规则检查                             |
| `pnpm run format:check`      | 检查 Prettier 代码与文档格式                         |
| `pnpm run build`             | 使用 `esbuild` 构建零运行时依赖的 ESM 产物到 `dist/` |
| `pnpm test`                  | 先构建产物，再运行 `node --test` 单元测试套件        |
| `node dist/sidecar/main.mjs` | 直接运行编译后的 Sidecar 入口（本地冒烟验证）        |

```sh
# 1. 类型检查、规范校验、构建与单测全量自检
pnpm run typecheck
pnpm run lint
pnpm test

# 2. 验证零依赖构建产物可直接启动
node dist/sidecar/main.mjs
```

### 3.2 插件安装、热重载与运维命令

以下命令已全部就绪，用于一键部署、热重载、诊断与安全卸载本机 Antigravity 插件目录（`~/.gemini/config/plugins/agy-aether`）：

| 命令                                          | 状态   | 用途                                                                                                                                                                                        |
| :-------------------------------------------- | :----- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm run install:local` / `./install.sh`     | 已就绪 | 原子构建并将插件清单（`plugin.json`、`mcp_config.json`、解析绝对路径的 `hooks.json`）、`skills/` 与 `dist/` 同步安装到 `~/.gemini/config/plugins/agy-aether`，并优雅通知旧 Sidecar 重启接管 |
| `pnpm run dev`                                | 已就绪 | 先执行一次原子构建并将插件目录软链至本仓库（自动优雅重启旧非软链 Sidecar），随后开启 `esbuild --watch`，保存即触发无感热重注入或服务自重启                                                  |
| `pnpm run doctor`                             | 已就绪 | 检查 Node 版本、MCP/Hook 产物、供应商与 Keychain、Codex/Claude CLI、CDP 调试端口连通性、数据目录与冲突插件状态                                                                              |
| `pnpm run uninstall:local` / `./uninstall.sh` | 已就绪 | 从 `~/.gemini/config/plugins/agy-aether` 安全卸载插件（默认保留个人数据目录，支持 `--purge-data` 与 `--purge-launcher`，绝不触碰旧插件）                                                    |

### 3.3 发行包安装与本地打包

从 GitHub Release 下载 `.tar.gz` 或 `.zip`，以及同批次的 `SHA256SUMS.txt`。在下载目录运行 `shasum -a 256 -c SHA256SUMS.txt`（macOS）或 `sha256sum -c SHA256SUMS.txt`（Linux），确认所下载压缩包的校验结果为 `OK`。只下载一种格式时，校验工具也会报告另一份压缩包缺失。

解压后进入 `agy-aether-<tag>/`，运行 `./install.sh` 安装，重启 Antigravity 生效。发行包已包含构建产物。安装和卸载脚本优先使用 Node.js 22.13 或更高版本，macOS 上也可回退使用 Antigravity 自带的运行时。使用 `./uninstall.sh --help` 查看卸载选项。

已安装预构建版时，可在「系统与启动」→「版本与更新」点击「检查更新」或「立即更新」。校验和安装完成后，Antigravity 保持打开，后台服务由宿主重新启动。开发软链模式可检查版本并打开对应发行页面。

开发者可运行 `pnpm run release:pack` 在本地构建两个压缩包和校验文件，默认输出到 `release-dist/`。已构建时可运行 `node scripts/package-release.mjs --out <目录>`。自动定版和标签发布流程见 [版本号与发布规范](docs/versioning.md)。

---

## 4. 在 Antigravity 中启用与切换方式（macOS）

### 4.1 首次启用与替换旧插件

1. 执行本地安装（运行 `./install.sh` 或 `pnpm run install:local`；开发联调可运行 `pnpm run dev`）。
2. 打开 Antigravity 的 **Customizations / Plugins** 页面：
   - 手动停用旧插件 `agy-powertools` 与 `obsidian-prism`（本插件不主动卸载或修改旧插件文件，便于随时回退）；
   - 确认 `agy-aether` 处于启用状态。
3. 重启 Antigravity 桌面客户端。

### 4.2 macOS CDP 调试端口说明

Zero-ASAR 实时注入依赖 Electron 的远程调试端口（`--remote-debugging-port=0`）：

- **自动接管（默认开启）**：Sidecar 启动后若未检测到 `DevToolsActivePort`，会在防循环熔断保护下自动以 `--remote-debugging-port=0` 触发一次冷重启。
- **直启快捷方式（可选）**：可在内嵌设置弹窗中生成 `~/Applications/Antigravity (Aether).app`，直接带调试端口启动客户端。
- **手动命令行带参启动（排障用）**：

```sh
open -a "/Applications/Antigravity.app" --args --remote-debugging-port=0
```

### 4.3 常见排障

- **确认端口文件是否已生成**：

```sh
cat "$HOME/Library/Application Support/Antigravity/DevToolsActivePort"
```

- **查看 Sidecar 日志**（写入运行期数据目录）：

```sh
tail -f "$HOME/.gemini/antigravity/sidecar_data/agy-aether/sidecar.log"
```

- **紧急关闭全部界面增强**：在设置弹窗关闭总开关，或将 `config.json` 中 `"enabled"` 改为 `false`，注入端将立即撤销所有注入 DOM/样式并归零动画占用。

---

## 5. Docker / Docker Compose 适用性说明

`agy-aether` 是强依赖宿主桌面的本机插件（需要直接访问 macOS Electron `DevToolsActivePort`、本地 Antigravity Language Server RPC、本机已安装字体、macOS Keychain 与本机 Codex / Claude CLI），**不适用于容器化部署，因此本仓库不提供 `Dockerfile` 与 `compose.yaml`**。

本地隔离冒烟验收通过指定临时数据目录与 `node:test` 完成：

```sh
AGY_AETHER_DATA_DIR=/tmp/agy-aether-smoke pnpm test
```
