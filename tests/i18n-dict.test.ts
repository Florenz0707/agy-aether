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
  assert.equal(translateI18n('settings'), 'settings');
  assert.equal(translateI18n('Open Settings in another window'), 'Open Settings in another window');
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

test('protects paths, URLs, code-like identifiers, CJK, numbers, and punctuation from overrides', () => {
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
