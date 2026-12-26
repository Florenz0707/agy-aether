# M4 详细执行计划（m4-plan.md）

本文档细化 [roadmap.md](roadmap.md) 中 **M4（光影动效、像素桌宠与卸载打磨）** 的架构契约、模块拆分、零空闲功耗（0 FPS）红线、测试矩阵及分切片实施顺序，供主代理审校与外部子智能体 / `codex-delegation` 隔离 worktree 实施使用。

---

## 1. 已对齐的核心设计决策

| 维度                                         | 锁定方案                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| :------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **切片拆分策略**                             | 拆分为 **M4.1 → M4.2** 两个独立可验收子切片：M4.1 交付共享运行状态信号、背景微光/字符波纹、输入框/侧栏工作流光与「光影与动效」设置页；M4.2 交付 4 角色原创像素桌宠、「像素桌宠」设置页、安装/卸载脚本闭环与最终发布打磨。                                                                                                                                                                                                                                                                                                                                       |
| **背景微光与字符波纹（`ambient-backdrop`）** | 采用 **纯 CSS 柔和径向微光 + 轻量 Canvas 2D 字符点阵波纹场**（零 WebGL 上下文与显存风险），自动适配宿主明/暗色主题；主页支持可调强度微光（`homeGlow` + `ambientIntensity`）与交互波纹（`homeRipple`），对话页支持三档轻量字符波纹（`convRipple`: `off` / `subtle` / `medium`）；响应指针移动/点击触发涟漪，波纹衰减归零、窗口失焦或标签页不可见时自动停止 `rAF` 归零至 **0 FPS**。                                                                                                                                                                              |
| **工作输入框与侧栏流光（`working-glow`）**   | 输入框采用 **1.5–2px 流动渐变细边框 + 柔和外光晕**（不遮挡输入文字与工具栏按钮），支持 6 套配色（`aurora` / `cobalt` / `emerald` / `amber` / `rose` / `mono`）与 `0.25x–2.0x` 速度调节；侧栏进行中会话支持 3 种样式（`sweep` / `inner-pulse` / `outer-pulse`）；当会话处于**等待用户审批**态时，**输入框与侧栏同步切换为琥珀色呼吸提示**；进入空闲后 600ms 平滑淡出并停止动画。                                                                                                                                                                                 |
| **像素桌宠（`mascot-rig`）**                 | 100% 独立原创清洁重写 4 套高对比 **16×16~20×16** 像素精灵（螃蟹 `crab`、小猫 `cat`、小鲸鱼 `whale`、白龙 `dragon`，实际渲染高约 **28–34px**，严禁复制任何 GPL-3.0 美术或代码）；贴合停驻于输入框顶边沿，支持 `off` / `single` / `dual` 模式；联动共享运行状态机（`idle` / `thinking` / `tool_running` / `waiting_approval` / `streaming` / `completed` / `error` / `sleeping`，空闲 45s 自动转入低频打盹态，窗口失焦/隐藏即刻冻结至 0 FPS）；支持点击弹跳与简短状态微气泡，支持沿输入框宽度水平拖拽并按 `localStorage` 记住相对位置；双宠默认左右分居防止重叠。 |
| **安装与卸载闭环**                           | 同时提供 `pnpm run uninstall:local`（`scripts/uninstall.mjs`）与根目录一键脚本 `install.sh` / `uninstall.sh`；默认卸载仅移除 `~/.gemini/config/plugins/agy-aether`（含开发软链或正式目录）并**保留用户个人数据目录** `~/.gemini/antigravity/sidecar_data/agy-aether`；支持可选参数 `--purge-data` 清理个人数据目录、`--purge-launcher` 清理 `~/Applications/Antigravity (Aether).app`；**严禁触碰** `agy-powertools` 与 `obsidian-prism`。                                                                                                                      |

---

## 2. 共享纯契约与调度层（`src/shared/` + `src/injected/`）

配置字段已在 [src/shared/config.ts](../src/shared/config.ts) 就绪（`effects.*` 与 `mascot.*` 全部经 `sanitizeConfig` 强校验），M4 新增以下轻量纯契约模块（严格遵循 `shared -> core -> cdp/injected/mcp -> sidecar` 单向分层，零 Node/DOM 泄漏）：

1. **`src/shared/effects.ts`**（M4.1 新增，纯函数与纯类型）：
   - 定义共享运行态枚举：`ActivityPhase = 'idle' | 'thinking' | 'tool_running' | 'waiting_approval' | 'streaming' | 'completed' | 'error' | 'sleeping'`。
   - 定义状态机纯推导函数 `deriveActivityPhase(signals, previousPhase, now)`：融合输入框取消按钮、加载旋转器、审批按钮/弹窗信号、流式输出变化、遥测终态变化、错误横幅与 45s 休眠计时器，保证短时状态（`completed` / `error`）展示后自动平滑回落至 `idle`。
   - 定义波纹物理纯计算与 0-FPS 静止判定函数（`stepRipples`、`hasActiveRipples`）、输入框流光主题色板常量（6 套配色明/暗适配）与桌宠安全位置钳制函数（`clampMascotRatio`、`resolveDualMascotPositions`）。

2. **`src/injected/activity-signal.ts`**（M4.1 新增，渲染端共享运行状态与可见性调度器）：
   - 统一收口 Antigravity 2.x 宿主活跃度信号探测（复用 `selectors.ts`），并监听 `visibilitychange`、`window.focus` / `blur` 与 `prefers-reduced-motion`，向 `ambient-backdrop`、`working-glow`、`mascot-rig` 分发统一的：
     - `ActivityPhase`（当前对话状态）与侧栏运行中/等待审批会话列表；
     - `isRenderActive`（可见 + 聚焦，失焦或隐藏立即停止一切 `rAF` 循环）；
     - `reducedMotion`（尊重系统「减弱动态效果」无障碍偏好）。
   - 所有 `MutationObserver` 严格忽略 `[data-aether-ui]` 并在回调末尾防抖批处理，严禁制造微任务死循环或额外长帧。

---

## 3. 分切片执行计划

### 切片 M4.1：共享运行状态信号、背景微光/字符波纹、工作流光与「光影与动效」设置页

- **目标分支**：`feat/m4-1-visual-effects`
- **新增 / 修改文件**：
  - `src/shared/effects.ts`（新增）：`ActivityPhase`、状态机纯推导、波纹物理步进与 0-FPS 衰减判定、6 套输入框流光色板与侧栏样式常量。
  - `src/injected/selectors.ts`：集中补充主页容器与对话主区锚点、输入框外框容器（`[data-testid='agent-input-box']` 及其外层 `.surface-composer-card`）、审批待确认操作信号（`Allow` / `Accept` / `Run` / `Approve` 审批条或 `data-testid`）、侧栏运行中/待审批会话行信号；遵循「语义属性优先 -> 结构兜底」原则。
  - `src/injected/activity-signal.ts`（新增）：共享运行状态流与可见性/聚焦调度控制器（实现统一订阅与 `dispose()` 清理）。
  - `src/injected/ambient-backdrop.ts`（新增，实现 `RendererModule`）：
    - **主页柔和径向微光**：在主页主内容区底层挂载 `pointer-events: none`、`data-aether-ui="ambient-glow"` 的轻量 CSS 径向渐变层，透明度/半径随 `ambientIntensity`（0–100）实时变化，自动适配宿主明/暗色主题；
    - **主页与对话页字符波纹场**：挂载独立低 z-index、非交互 Canvas 2D（`data-aether-ui="ambient-ripple"`，使用 `ResizeObserver` 按 DPR 限幅 <= 2 缩放），主页受 `homeRipple` 控制、对话页受 `convRipple`（`off` / `subtle` / `medium`）控制；
    - 监听 `pointermove`（节流）与 `pointerdown` 注入波纹能量；每帧按指数衰减步进，所有波纹能量低于阈值时**自动取消 `rAF` 归零至 0 FPS**；窗口失焦、`document.hidden`、`prefers-reduced-motion` 或切关配置时立刻停绘并清理 Canvas 与监听器。
  - `src/injected/working-glow.ts`（新增，实现 `RendererModule`）：
    - **工作输入框流光**：通过单一托管 `<style data-aether-ui="working-glow">` 与输入框容器上的 `data-aether-composer-glow` / `data-aether-glow-state` 属性驱动 1.5–2px 流动渐变细边框与柔和外光晕（支持 6 套主题配色与 `composerGlowSpeed` 速度倍率，利用 CSS `@property` 或轻量动画避免每帧 JS 改写样式）；
    - **侧栏进行中会话流光**：在运行中/等待审批的侧栏会话行标记 `data-aether-sidebar-glow="running" | "approval"`，支持 `sweep` / `inner-pulse` / `outer-pulse` 3 种样式；
    - **审批琥珀态与空闲淡出**：当进入 `waiting_approval` 时输入框与侧栏同步切换为琥珀色呼吸提示；离开工作态进入 `idle` 后保留 600ms 平滑淡出过渡，随后彻底移除动画类/属性（空闲 0 GPU 合成层常驻），卸载或关闭开关时 100% 清理注入属性与样式表。
  - `src/injected/index.ts`、`src/injected/settings-modal.ts`：
    - 注册 `ambient-backdrop` 与 `working-glow` 模块并注入共享 `activitySignal`；
    - 在设置弹窗新增第 8 个分类页 **「光影与动效」**（零 `innerHTML`）：包含主页背景微光开关、背景微光强度滑块（0–100）、主页字符波纹开关、对话页字符波纹下拉（关闭 / 轻微 / 适中）、工作输入框流光开关、流光配色下拉（6 套）、流光速度滑块（0.25x–2.0x）、侧栏进行中流光开关与侧栏流光样式下拉（底部扫光 / 内发光脉冲 / 外光晕脉冲）。
- **核心边界与单测矩阵（`tests/`）**：
  - `tests/effects.test.ts`：状态机转换（含审批优先级、完成/错误短驻回落、45s 休眠）、波纹能量衰减归零判定、强度与速度边界。
  - `tests/ambient-backdrop.test.ts`：主页/对话页路由切换挂载差异、波纹触发启动 `rAF` 并在衰减完毕后停止（0 FPS）、`hidden`/失焦/`prefers-reduced-motion` 停绘、关闭与 `unmount()` 零 DOM/监听器残留。
  - `tests/working-glow.test.ts`：6 套配色与 3 种侧栏样式 CSS 注入、运行态点亮 -> 审批态切琥珀 -> 空闲 600ms 淡出归零、卸载清理全部 `data-aether-*` 属性与 `<style>`。
  - `tests/settings-modal.test.ts`：覆盖「光影与动效」第 8 分类页控件渲染与 `config:patch` 交互。

---

### 切片 M4.2：4 角色原创像素桌宠、「像素桌宠」设置页、卸载脚本与最终打磨

- **目标分支**：`feat/m4-2-mascot-packaging`
- **新增 / 修改文件**：
  - `src/shared/mascot-sprites.ts`（新增，纯像素点阵数据）：
    - 100% 原创设计的 4 套 16×16~20×16 高对比像素调色板与多帧动画表（螃蟹 `crab`、小猫 `cat`、小鲸鱼 `whale`、白龙 `dragon`），每角色覆盖 `idle`（呼吸/眨眼）、`thinking`（思考微动）、`tool_running`（忙碌动作）、`waiting_approval`（举牌/提醒琥珀高亮）、`streaming`（轻快输出）、`completed`（跳跃庆祝）、`error`（受惊抖动）与 `sleeping`（打盹 `zZ`）动作帧。
  - `src/injected/mascot-rig.ts`（新增，实现 `RendererModule`）：
    - 在输入框容器（`.surface-composer-card` / `[data-testid='agent-input-box']`）顶边沿挂载非侵入锚点容器（`data-aether-ui="mascot-rig"`，高度约 28–34px，`pointer-events: none` 仅精灵本身响应交互，不遮挡消息流与输入框按钮）；
    - 使用清晰像素渲染（`<canvas>` `image-rendering: pixelated` 整数倍缩放，按状态节拍低频重绘而非盲目 60 FPS 全速刷帧，窗口隐藏/失焦/关闭时 **0 FPS** 彻底停绘）；
    - 支持 `off` / `single` / `dual` 模式：双宠模式默认主宠居左、副宠居右分居（自动避让避免重叠，窄屏自动缩减间距或约束在容器宽度内）；
    - `interactive: true` 时支持：
      - 点击触发轻量弹跳动画与 1.8s 自动淡出的简短状态微气泡（纯 `textContent`，零 `innerHTML`，如「待命中」「思考中…」「工具执行中」「等你确认～」「搞定！」「遇到点小问题」「打盹中…」）；
      - 指针水平拖拽沿输入框宽度自由停靠，松手后按相对比例（`0.05–0.95`）持久化至 `localStorage`（仅本机轻量偏好，读取异常安全回退默认位），支持双击复位默认位置；
    - 开关切为 `off` 或 `unmount()` 时 100% 移除 DOM、定时器与指针监听。
  - `src/injected/index.ts`、`src/injected/settings-modal.ts`：
    - 注册 `mascot-rig` 模块；
    - 在设置弹窗新增第 9 个分类页 **「像素桌宠」**（零 `innerHTML`）：包含显示模式（关闭 / 单宠 / 双宠）、主桌宠选择（螃蟹 / 小猫 / 小鲸鱼 / 白龙）、副桌宠选择（双宠时生效）、点击互动与水平拖拽开关，以及当前角色静态像素预览与「重置停靠位置」按钮。
  - 安装与卸载脚本闭环：
    - `scripts/uninstall.mjs`（新增）：移除 `~/.gemini/config/plugins/agy-aether`（安全校验路径防误删，支持软链与正式目录），默认保留 `~/.gemini/antigravity/sidecar_data/agy-aether`；支持 `--purge-data` 清理数据目录、`--purge-launcher` 清理 `~/Applications/Antigravity (Aether).app`、`--help` 帮助输出；**绝不触碰** `agy-powertools` 与 `obsidian-prism`；
    - `package.json`：新增 `"uninstall:local": "node scripts/uninstall.mjs"`（保持 `dependencies: {}`）；
    - `install.sh` & `uninstall.sh`（新增根目录可执行脚本，`chmod +x`）：检查 Node >= 22.13 / `pnpm`，分别委托调用 `pnpm run install:local` 与 `node scripts/uninstall.mjs "$@"`，并输出清晰中文指引；
    - 同步更新 [COMPOSE.md](../COMPOSE.md)、[README.md](../README.md) 与 [CHANGE.md](../CHANGE.md)（仍保持在 `v0.1.0 - 未发布`，待用户明确宣布发布时再归档正式版本）。
- **核心边界与单测矩阵（`tests/`）**：
  - `tests/mascot-rig.test.ts`：4 角色像素帧完整性与尺寸校验、`off`/`single`/`dual` 切换、双宠左右防重叠定位、状态机动画切换与 45s 休眠、点击微气泡与水平拖拽位置钳制/持久化/复位、失焦/隐藏 0 FPS 停止、`unmount()` 零残留。
  - `tests/settings-modal.test.ts`：覆盖「像素桌宠」第 9 分类页交互（含双宠切换与位置重置）。
  - `tests/cli.test.ts`：补充验证 `scripts/uninstall.mjs` 默认保留数据目录、`--purge-data` 清理数据目录、`--purge-launcher` 清理直启 App、不触碰同级旧插件目录，以及 `install.sh` / `uninstall.sh` 可执行与 `--help` 行为。

---

## 4. M4 质量门禁与实机验收清单（macOS）

每个子切片均须串行通过全部自动化门禁：

```sh
pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm test && pre-commit run --all-files
```

两个子切片全部完成后，在真实 Antigravity Desktop 窗口执行最终端到端验收：

1. **光影与零功耗验证**：
   - 主页显示柔和微光（调节强度滑块实时生效），移动/点击鼠标触发字符波纹，静置 2–3 秒波纹自然衰减归零后 CPU/GPU 渲染归零；对话页切 `off` / `subtle` / `medium` 即时生效；
   - 发送消息运行中，输入框外框流光（切换 6 套配色与速度即时变化）与侧栏进行中流光（切换 3 种样式）正常点亮；触发审批确认时两者同步切换琥珀色；回复完成后 600ms 平滑淡出；
   - 切出窗口失焦或最小化后所有动画完全静止。
2. **像素桌宠验证**：
   - 输入框上方清晰呈现所选像素角色（逐一切换螃蟹 / 小猫 / 小鲸鱼 / 白龙及单宠 / 双宠模式），不遮挡输入框和消息内容；
   - 观察发送消息、工具执行、等待审批、完成与长时间空闲休眠时的姿态变化；点击触发弹跳和短微气泡，水平拖拽至新位置后刷新页面仍保留；
   - 关闭总开关或切换为 `off` 时桌宠、微光与流光 100% 撤除无残留。
3. **独立替代与卸载闭环验证**：
   - 在 Antigravity Plugins 页停用 `agy-powertools` 与 `obsidian-prism`，仅保留 `agy-aether` 运行，确认全量功能（汉化、字体、遥测、分区、分支、编辑、外部子智能体 MCP/唤醒、光影、桌宠）正常且无控制台报错；
   - 隔离验证 `pnpm run uninstall:local` / `./uninstall.sh` 默认保留数据目录，`./install.sh` 可一键恢复安装。
