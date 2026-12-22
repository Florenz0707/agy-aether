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

## 长时间未收到唤醒

1. 调用 `aether_list_workers`，根据启动时保存的 `sessionId` 在活跃和近期任务中定位 Worker。查看 `alive`、`lastActivity`、`elapsedMs` 和 `timeoutMs`，分别确认进程是否存活、最后一次脱敏进展、已运行时间和超时上限。旧记录可能缺少部分字段。单靠进展长时间没有变化无法判定卡死。
2. 调用 `aether_wait_workers`，传入 `batchId` 或 `sessionIds` 取回任务结果与终态。任务仍在运行时，可用较短的 `waitMs` 等待，然后结合后续进展判断是否继续等待。
3. 确认需要停止异常任务时，调用 `aether_cancel_worker` 并传入 `{ sessionId }`。再用 `aether_wait_workers` 确认最终状态，检查工作区中可能已经产生的部分修改。
