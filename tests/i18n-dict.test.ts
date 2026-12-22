import assert from 'node:assert/strict';
import test from 'node:test';
import { translateI18n } from '../src/injected/i18n-dict.ts';

test('translates exact UI labels across all M1 groups and preserves outer whitespace', () => {
  const labels = {
    'New Conversation': '新建对话',
    'Ask anything...': '有问题，尽管问…',
    'Select Model': '选择模型',
    'Reasoning Effort': '推理强度',
    'Allow Once': '仅允许一次',
    Settings: '设置',
    'Manage Plugins': '管理插件',
    'Source Control': '源代码管理',
    'Switch Workspace': '切换工作区',
    Confirm: '确认',
  };
  for (const [label, translation] of Object.entries(labels)) {
    assert.equal(translateI18n(`\n  ${label}\t \r\n`), `\n  ${translation}\t \r\n`);
  }
  assert.equal(translateI18n('settings'), '设置');
  assert.equal(translateI18n('Open Settings in another window'), 'Open Settings in another window');
});

test('translates native sidebar action menu labels', () => {
  const actions = {
    Rename: '重命名',
    Split: '分屏打开',
    'Split Right': '向右分屏',
    'Split Left': '向左分屏',
    'Split Down': '向下分屏',
    'Split Up': '向上分屏',
    'Remove from Split': '移出拆分视图',
    Pin: '置顶',
    Unpin: '取消置顶',
    'Pin Entire Project': '置顶整个项目',
    'Unpin Project': '取消置顶项目',
    'Mark Read': '标为已读',
    'Mark Unread': '标为未读',
    'Mark as Read': '标为已读',
    'Mark as Unread': '标为未读',
    Plugins: '插件',
    'Manage Plugins': '管理插件',
    'Show Plugins': '显示插件',
    'Show or Hide Plugins': '显示或隐藏插件',
    Delete: '删除',
    Archive: '归档',
    Unarchive: '取消归档',
    Duplicate: '复制',
    'Copy Link': '复制链接',
    'Copy Project Name': '复制项目名称',
    'Copy Workspace Name': '复制工作区名称',
    'Copy Conversation ID': '复制会话 ID',
    Export: '导出',
    'Export Conversation': '导出会话',
    'Add to Group': '加入分组',
    'Move to Group': '移至分组',
    'Move to Project': '移至项目',
    'Move to Workspace': '移动到工作区',
    'Remove from Project': '移出项目',
    'Remove from Workspace': '从工作区移除',
    'Remove from Group': '移出分组',
    'New Group': '新建分组',
    'Edit Group': '编辑分组',
    'Rename Group': '重命名分组',
    'Delete Group': '删除分组',
    'Archive Conversation': '归档对话',
    'Restore Conversation': '恢复会话',
    'Delete Conversation': '删除对话',
    'Replace with New': '替换为新会话',
    'Hide from Sidebar': '在侧栏中隐藏',
    'Open in New Tab': '在新标签页中打开',
    'Open in Side Panel': '在侧面板中打开',
    'Open in Built-in Browser': '在内置浏览器中打开',
    'Open in External Browser': '在外部浏览器中打开',
    'Project Settings': '项目设置',
    'Reveal in Finder': '在 Finder 中显示',
    'Link Settings': '链接设置',
  };
  for (const [label, translation] of Object.entries(actions)) {
    assert.equal(translateI18n(label), translation, label);
  }
});

test('localizes submenu commands and uses the base dictionary for trailing ellipses', () => {
  assert.equal(translateI18n(' Rename...  '), ' 重命名…  ');
  assert.equal(translateI18n('Rename…'), '重命名…');
  assert.equal(translateI18n('Rename...', { 'Rename...': '编辑名称' }), '编辑名称');
  assert.equal(translateI18n('Rename…', { Rename: '编辑名称' }), '编辑名称…');
  assert.equal(translateI18n('Open in Split Pane'), '在分屏窗格中打开');
  assert.equal(translateI18n('Pin to Top'), '置顶');
  assert.equal(translateI18n('Plugin Marketplace'), '插件市场');
  assert.equal(translateI18n('Copy Conversation Link'), '复制会话链接');
  assert.equal(translateI18n('Unknown submenu…'), 'Unknown submenu…');
});

test('matches singular and plural counts, elapsed time, and steps', () => {
  const dynamic = {
    '1 file changed': '已更改 1 个文件',
    '3 files changed': '已更改 3 个文件',
    '30s ago': '30 秒前',
    '12m ago': '12 分钟前',
    '2h ago': '2 小时前',
    '1d ago': '1 天前',
    '1 second ago': '1 秒前',
    '2 minutes ago': '2 分钟前',
    '3 hours ago': '3 小时前',
    '4 days ago': '4 天前',
    'Step 2 of 5': '第 2 步，共 5 步',
    'Worked for 1m 3s': '已处理 1 分钟 3 秒',
    'Thought for 2.5 seconds': '已思考 2.5 秒',
    'Thought for 1 hour, 2 minutes': '已思考 1 小时 2 分钟',
    '1 tool call': '1 次工具调用',
    '4 tool calls': '4 次工具调用',
    '1,200 results': '1,200 个结果',
    '1 match': '1 处匹配',
    '2 matches': '2 处匹配',
    '3 selected': '3 项已选中',
    '4 unread': '4 项未读',
    '5 errors': '5 个错误',
    '6 warnings': '6 条警告',
    '7 lines': '7 行',
  };
  for (const [label, translation] of Object.entries(dynamic)) {
    assert.equal(translateI18n(label), translation, label);
  }
});

test('applies own dictionary entries before built-ins and patterns, including empty overrides', () => {
  const custom = Object.assign(
    Object.create({ Settings: '继承的设置' }) as Record<string, string>,
    {
      '7 lines': '第七行',
      Cancel: '',
      'Custom Label': '自定义标签',
    },
  );
  assert.equal(translateI18n('Settings', custom), '设置');
  assert.equal(translateI18n(' 7 lines ', custom), ' 第七行 ');
  assert.equal(translateI18n('  Cancel\t', custom), '  \t');
  assert.equal(translateI18n('Custom Label', custom), '自定义标签');
});

test('keeps unknown paths, URLs, and identifiers while translating explicit overrides', () => {
  for (const value of [
    'https://example.com/settings',
    'mailto:someone@example.com',
    '~/Settings',
    'C:\\app\\Settings',
    '../README.md',
    'README.md',
    'Open Settings.json',
    'src/settings',
    'mySetting',
    'SETTINGS_KEY',
    'settings-panel',
    'getSettings()',
    'a.b()',
    '`Settings`',
    '--settings',
  ]) {
    assert.equal(translateI18n(value), value);
    assert.equal(translateI18n(value, { [value]: '覆盖' }), '覆盖');
  }
});

test('protects CJK and text without letters even when an override exists', () => {
  for (const value of [
    '123,456.00',
    ' + = • ',
    'Settings 设置',
    'Settings 設定',
    'Settings ひらがな',
    'Settings 한글',
  ]) {
    assert.equal(translateI18n(value, { [value.trim()]: '覆盖' }), value);
  }
});

test('translates 2.x navigation, tool summaries, permission controls, and settings labels', () => {
  const labels = {
    Automations: '自动化',
    Projects: '项目',
    Customizations: '自定义',
    Overview: '概览',
    Files: '文件',
    Terminal: '终端',
    Artifacts: '任务产物',
    Marketplace: '应用市场',
    Inbox: '收件箱',
    'Only Automations': '仅自动化',
    'Show Plugins': '显示插件',
    'Sort Workspaces': '工作区排序',
    'Auto Pin': '自动置顶',
    'No automations yet': '暂无自动化任务',
    'Explored file': '已探索文件',
    'Explored artifacts': '已探索产物',
    'Explored, ran command': '已探索、已运行命令',
    'Explored, edited files': '已探索、已编辑文件',
    'Ran commands': '已运行命令',
    'Editing files': '正在编辑文件',
    'Read file': '已读取文件',
    'Searched files': '已搜索文件',
    Compacting: '正在压缩上下文',
    'Thought Process': '思考过程',
    'Hide earlier steps': '收起更早的步骤',
    'Yes, allow this time': '是，仅允许本次',
    'Yes, save rule globally': '是，将规则保存到全局',
    'Remote Permissions': '远程权限',
    'Terminal & Tooling Permissions': '终端与工具权限',
    'Enable Terminal Sandbox': '启用终端沙盒',
    'Outside of folders file access policy': '工作文件夹以外的文件访问策略',
    'Waiting for tool permission approval': '等待批准工具权限',
    'Plan Review Policy': '计划审批策略',
    'Thinking Effort': '思考深度',
    'Thinking effort': '思考深度',
    'Models & Usage': '模型与用量',
    'Five Hour Limit Remaining': '5 小时周期剩余配额',
    'Weekly Limit Remaining': '每周剩余配额',
    'Orchestrator Model': '编排模型',
    'Executor Model': '执行模型',
    'Context and quota indicator': '上下文与配额指示器',
    'Voice Mode': '语音模式',
    'Remote Control': '远程控制',
    'Privacy & Security': '隐私与安全',
    'Danger Zone': '危险操作',
    'Optimize the interface and terminal output for screen readers.':
      '优化界面和终端输出，使其适配屏幕阅读器。',
  };
  for (const [label, translation] of Object.entries(labels)) {
    assert.equal(translateI18n(label), translation, label);
  }
});

test('localizes the native Settings gaps with exact and case-insensitive labels', () => {
  const labels = {
    'See less': '收起',
    'See more': '显示更多',
    'This computer': '本机',
    Advanced: '高级',
    'Input Box': '输入框',
    Queue: '排队',
    'Not Set': '未设置',
    Change: '更改',
    'Change…': '更改…',
    'System Default': '系统默认',
    'Notification settings': '通知设置',
    Version: '版本',
    Contrast: '对比度',
    Strong: '强',
    Font: '字体',
    Preset: '预设',
    'Default Light': '默认浅色',
    'Default Dark': '默认深色',
    Background: '背景',
    Foreground: '前景',
    Accent: '强调色',
    'Code Preview': '代码预览',
    'Voice Mode': '语音模式',
    Microphone: '麦克风',
    Volume: '音量',
    'Prevent Sleep': '防止休眠',
    'Keep In Menu Bar': '保留在菜单栏中',
    'Remote Control': '远程控制',
    'Device Name': '设备名称',
    Application: '应用',
    Environments: '环境',
    Subscription: '订阅',
    'Pay As You Go': '按量付费',
    'Marketing Emails': '营销邮件',
    Email: '邮箱',
    'App version': '应用版本',
    'Advanced Settings': '高级设置',
    Shortcuts: '快捷键',
    'Keybinding Scheme': '快捷键方案',
    'Delete All Data': '删除所有数据',
    'Danger Zone': '危险操作',
    'Conversation Steps': '对话步骤',
    Verbose: '详细',
    Concise: '简洁',
    'Interface Layout': '界面布局',
    'Knowledge Work': '知识工作',
    'Software Engineering': '软件工程',
    'Queued Messages': '排队消息',
    'Send Immediately': '立即发送',
    'Thinking Effort': '思考深度',
  };
  for (const [label, translation] of Object.entries(labels)) {
    assert.equal(translateI18n(label), translation, label);
    assert.equal(translateI18n(` ${label.toUpperCase()} `), ` ${translation} `, label);
  }
  assert.equal(translateI18n('Not set'), '未设置');
  assert.equal(translateI18n('System default'), '系统默认');
  assert.equal(translateI18n('See Less'), '收起');
  assert.equal(translateI18n('Notification Settings'), '通知设置');
  assert.equal(translateI18n('Narrator’s page'), '旁白页面');
  assert.equal(translateI18n("NARRATOR'S PAGE"), '旁白页面');
  assert.equal(translateI18n('Enable multi-account switching'), 'Enable multi-account switching');
});

test('translates all clauses of a step summary only when every clause is recognized', () => {
  const summaries = {
    'Explored files, ran commands, edited file': '已探索文件、已运行命令、已编辑文件',
    'Explored 3 files, ran 2 commands, edited 1 file':
      '已探索 3 个文件、已运行 2 条命令、已编辑 1 个文件',
    'Explored, ran commands, edited files': '已探索、已运行命令、已编辑文件',
    'Searched files, read 2 files, edited 1 file': '已搜索文件、已读取 2 个文件、已编辑 1 个文件',
    'ANALYZED,READ 2 FILES, EDITED ARTIFACT': '已分析、已读取 2 个文件、已编辑产物',
  };
  for (const [label, translation] of Object.entries(summaries)) {
    assert.equal(translateI18n(label), translation, label);
  }
  for (const label of ['Explored files, custom status, edited file', 'Explored, ran commands,']) {
    assert.equal(translateI18n(label), label);
  }
});

test('translates native notifications, home greetings, and dynamic browser and swarm labels', () => {
  const labels = {
    'Sending failed': '消息发送失败',
    'Dismiss suggestion': '忽略此建议',
    'Show more (4)': '显示更多 (4)',
    'Showing latest 8 browser steps': '显示最近 8 个浏览器步骤',
    'Select Sidebar Item 2': '选中侧栏第 2 项',
    'Welcome back, Alex. Where should we pick up?': '欢迎回来，Alex。要从哪里继续？',
    'Good to see you, 小明. What’s next?': '很高兴见到你，小明。接下来做什么？',
    'Coordinator · 2 of 3 done · Needs you': '协调者 · 已完成 2 / 3 · 需要你处理',
    '@runner looks stuck': '@runner 可能已停滞',
    'Rendering review…': '正在渲染 review…',
    'Version 2.31.0': '版本 2.31.0',
    '2 active conversations and 1 archived conversation': '2 个活动会话和 1 个已归档会话',
  };
  for (const [label, translation] of Object.entries(labels)) {
    assert.equal(translateI18n(label), translation, label);
  }
});

test('translates 2.x progress, reset, quota, and approval values while preserving payloads', () => {
  const labels = {
    '2/5 steps': '2/5 步',
    '1/1 step': '1/1 步',
    'Show 4 earlier steps': '显示更早的 4 步',
    '1 step': '1 步',
    '· 3 updates': '3 条更新',
    'Worked for 1m 7s · 4 steps': '已处理 1 分钟 7 秒 · 4 步',
    'Worked for 2 hours and 5 minutes • 1 update': '已处理 2 小时 5 分钟 · 1 条更新',
    'Thinking for <1s': '正在思考 <1 秒',
    'Explored 8 files': '已探索 8 个文件',
    'Explored 1 artifact': '已探索 1 个产物',
    'Ran 2 commands': '已运行 2 条命令',
    'Edited 3 artifacts': '已编辑 3 个产物',
    'Read 5 files': '已读取 5 个文件',
    'Analyzed 1 file': '已分析 1 个文件',
    'Exited with code -1': '退出码 -1',
    '3 tasks running': '3 个任务运行中',
    '1 subagent running': '1 个子智能体运行中',
    '2 background tasks running': '2 个后台任务运行中',
    '97.5% left': '剩余 97.5%',
    'Resets in 2d 1h': '2 天 1 小时后重置',
    'You have used some of your weekly limit, it will fully refresh in 1 day, 2 hours, and 3 minutes.':
      '每周配额将在 1 天 2 小时 3 分钟后重置。',
    'Your Plan: Google AI Pro': '当前套餐：Google AI Pro',
    'Available AI Credits: 100': '可用 AI 积分：100',
    'Shared with: Gemini 3 / Claude': '共享配额：Gemini 3 / Claude',
    'Yes, allow `cat ~/file.txt` this time': '是，本次允许 `cat ~/file.txt`',
    'Yes, allow downloads from https://example.test/files for this run':
      '是，本次允许从 https://example.test/files 下载',
    "Yes, and always allow '/tmp/work' in this conversation": "是，在此对话中始终允许 '/tmp/work'",
    "Yes, save rule for 'npm run lint' globally": "是，全局为 'npm run lint' 保存规则",
  };
  for (const [label, translation] of Object.entries(labels)) {
    assert.equal(translateI18n(label), translation, label);
  }
});

test('translates all built-in slash command descriptions and host labels containing slashes', () => {
  const descriptions = {
    '/compact': 'Compact the conversation now (summarize history to free up the context window).',
    '/btw': 'Ask a quick question without interrupting the main conversation.',
    '/goal': 'Run until the specified goal is completely finished.',
    '/schedule': 'Run an instruction on a recurring schedule or as a one-time timer.',
    '/browser': 'Invoke a browser agent for web tasks.',
    '/plan': 'Plan carefully before executing a task.',
    '/grill-me': 'Interview me to align on a plan.',
    '/teamwork': 'Invoke a team of agents to autonomously tackle large projects.',
    '/learn': 'Reflect on recent successes or corrections to capture reusable skills or rules.',
    '/boost': 'Invoke the Boost multi-agent orchestrator for complex tasks.',
  };
  for (const [command, description] of Object.entries(descriptions)) {
    assert.equal(translateI18n(command), command);
    assert.match(translateI18n(description), /\p{Script=Han}/u, command);
  }
  assert.equal(translateI18n(' Ask /btw '), ' 用 /btw 提问 ');
  assert.equal(translateI18n('Toggle Between Light/Dark Themes'), '切换浅色与深色主题');
  assert.equal(
    translateI18n('Allow/deny agent read access to specific files or directories.'),
    '允许或拒绝智能体读取指定文件或目录。',
  );
  const skill =
    'Interactive guide to design and create a scheduled background automation. Use this skill when the user wants to create an automated or recurring scheduled task (e.g. "summarize my emails every morning", "every Monday send me a to-do list"). Also triggered by the /automation slash command.';
  assert.match(translateI18n(skill), /\p{Script=Han}.*\/automation/u);
  assert.equal(translateI18n('2/5 steps', { '2/5 steps': '两步' }), '两步');
});

test('translates SessionStart hook labels with either colon form', () => {
  const notice = 'The following system message was injected by a SessionStart hook';
  assert.equal(translateI18n('Hook Json SessionStart'), 'SessionStart 钩子 JSON');
  assert.equal(translateI18n(notice), '以下系统消息由 SessionStart 钩子注入');
  assert.equal(translateI18n(` ${notice}: \n`), ' 以下系统消息由 SessionStart 钩子注入： \n');
  assert.equal(translateI18n(`${notice}：`), '以下系统消息由 SessionStart 钩子注入：');
});
