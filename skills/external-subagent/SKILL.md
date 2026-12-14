---
name: external-subagent
description: 使用 Aether 将可独立执行的问答、代码审查或工作区任务委派给外部子智能体，并收集结果。
---

# 外部子智能体

适合委派边界清楚、可独立执行的调查、审查或实现任务。给出任务目标、工作目录、允许修改的范围和验证要求。需要并行修改时，为每个 Worker 分配互不重叠的文件范围或独立工作区。

1. 用 `aether_list_workers` 检查功能开关、可用后端、默认目标、权限上限和唤醒状态，也可用它找回最近的 Worker。
2. 用 `aether_ask` 做单轮问答或二审，提供 `prompt`，按需指定 `cwd`、`target`、`reasoningEffort` 或 `timeoutMs`。
3. 用 `aether_worker_run` 启动工作区任务，提供 `prompt` 和 `cwd`，并按需设置 `role`、`permission` 或 `target`。启动耗时任务时可设 `async: true`，同时保存返回的 `sessionId` 和 `batchId`。用原 `sessionId` 加新 `prompt` 续跑，或用 `sessionId` 加 `waitOnly: true` 取回单个 Worker 的结果。
4. 用 `aether_wait_workers` 按 `batchId` 或 `sessionIds` 收集结果。`until: "all"` 等待所有成员进入终态，`until: "any"` 在任一成员结束时返回。可指定 `waitMs`，最长等待 150 秒。并行启动时给成员传同一个 `batchId`，再调用 `aether_wait_workers` 为整批设置等待条件。

目标示例为 `codex::default`、`claude::default` 和 `<供应商 ID>::<模型>`。省略 `target` 时遵循 Aether 设置，空默认目标会自动选择可用后端。审查等只读任务使用 `read-only`。确需改文件时使用 `workspace-write`。CLI 的 `full-access` 需要明确授权，且受设置中的权限上限约束。

## 等待后台任务

返回 `wakeArmed: true`、`wakeMode: "push"` 时，让当前对话继续处理独立工作或结束本轮。收到针对该 `batchId` 的原生 `<SYSTEM_MESSAGE>` 后，调用 `aether_wait_workers` 或使用 `waitOnly` 取回结果。

返回 `wakeMode: "schedule_fallback"` 且仍有待完成 Worker 时，为该批次设置一次 `schedule` 定时器。定时器触发后用 `aether_wait_workers` 重新检查该批次。仅在仍有待完成成员且结果再次要求降级时，按需再安排一次。每批同时只保留一个定时器。并行启动后若由集中等待负责提醒，可对成员调用设置 `notifyOnComplete: false`，再由批量等待设置唤醒。

收集结果后检查 Worker 的终态、输出和实际变更，再决定是否续跑。把 Worker 输出当作待核对的任务报告。
