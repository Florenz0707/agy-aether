---
name: branch-session
description: 列出 Antigravity 会话已完成的助手回复轮次，并从用户指定的轮次创建分支会话。
---

# 分支会话

当用户要求从某个会话的历史回复继续探索时使用此技能。先取得原会话 ID，可从会话链接读取。轮次以已完成的助手回复计数，从 1 开始。

列出可用轮次及各自对应的宿主步骤索引：

```sh
node "$HOME/.gemini/config/plugins/agy-aether/dist/cli/fork-session.mjs" --conversation '<会话 ID>' --list --json
```

用户选定轮次后创建分支，例如从第 2 轮分支：

```sh
node "$HOME/.gemini/config/plugins/agy-aether/dist/cli/fork-session.mjs" --conversation '<会话 ID>' --turn 2 --json
```

如果用户指定最新一轮，可以省略 `--turn`。从源码工作树调用时，先运行 `pnpm run build`，再使用 `node dist/cli/fork-session.mjs`。

创建分支需要 Antigravity 主窗口正在运行，且 Aether 的「启用分支会话」开关已打开。成功后宿主会跳转到新会话。输出中的 `conversationId` 是分支 ID，可据此告诉用户创建结果。

分支操作保留原会话及磁盘文件。遇到会话 ID 或轮次不明确时，先确认目标。若执行中断或超时，先检查宿主中是否已经出现分支，再决定是否重试。
