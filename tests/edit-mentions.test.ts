import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createEditMentionProvider } from '../src/core/edit-mentions.ts';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'aether-edit-mentions-'));
  const home = join(root, 'home');
  const workspacePath = join(root, 'repo');
  mkdirSync(home);
  mkdirSync(workspacePath);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function file(path: string, content = '') {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  }
  function link(to: string, path: string, type: 'file' | 'dir' = 'dir') {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(to, path, type);
  }
  const provider = createEditMentionProvider({ home });
  return { root, home, workspacePath, file, link, provider };
}

test('ranks slash commands, merges workflows, and resolves duplicate skills in source order', async (t) => {
  const { home, workspacePath, file, provider } = fixture(t);
  file(
    join(workspacePath, '.agents/skills/renamed/SKILL.md'),
    '---\nname: "Review"\ndescription: "' + '中'.repeat(81) + '"\n---\nbody',
  );
  file(join(workspacePath, '.agents/skills/pre-review/SKILL.md'), '# No frontmatter');
  file(join(workspacePath, '.agents/workflows/preview.md'));
  file(join(workspacePath, '.agents/workflows/ignored.txt'));
  file(join(home, '.gemini/config/skills/review/SKILL.md'), '---\nname: review\n---\n');
  file(join(home, '.gemini/config/skills/run/SKILL.md'));
  file(join(home, '.gemini/config/workflows/review-ci.md'));
  file(join(home, '.gemini/config/plugins/a/skills/run/SKILL.md'));
  file(
    join(home, '.gemini/config/plugins/a/skills/menu/SKILL.md'),
    '---\ndescription: >-\n  First line of the description\n  More detail\n---\n',
  );
  file(join(home, '.gemini/antigravity/builtin/skills/menu/SKILL.md'));
  file(join(home, '.gemini/antigravity/builtin/skills/format/SKILL.md'));

  const suggest = (query: string) => provider.suggest({ kind: 'slash', workspacePath, query });
  const { items } = await suggest('REVIEW');
  assert.deepEqual(
    items.map(({ value }) => value),
    ['Review', 'review-ci', 'pre-review', 'preview'],
  );
  assert.deepEqual(items[0], {
    kind: 'slash',
    value: 'Review',
    label: '/Review',
    detail: '中'.repeat(80),
    source: 'workspace',
  });
  assert.equal((await suggest('menu')).items[0]?.detail, 'First line of the description');
  assert.deepEqual(
    (await suggest('')).items.map(({ value, source }) => [value, source]),
    [
      ['format', 'builtin'],
      ['menu', 'plugin'],
      ['pre-review', 'workspace'],
      ['preview', 'workspace'],
      ['Review', 'workspace'],
      ['review-ci', 'global'],
      ['run', 'global'],
    ],
  );
  const global = await provider.suggest({
    kind: 'slash',
    query: 'review',
    workspacePath: 'relative',
  });
  assert.equal(global.items[0]?.source, 'global');
});

test('keeps skill and workflow symlinks within their scan boundaries and skips loops', async (t) => {
  const { home, workspacePath, root, file, link, provider } = fixture(t);
  const privateSkill = file(join(root, 'repo-outside', 'SKILL.md'), '---\nname: leak\n---\n');
  const localSkill = file(join(workspacePath, 'shared/available/SKILL.md'));
  const skills = join(workspacePath, '.agents/skills');
  link(dirname(localSkill), join(skills, 'local'));
  link(dirname(privateSkill), join(skills, 'outside'));
  link(privateSkill, join(skills, 'outside-file', 'SKILL.md'), 'file');
  link(join(skills, 'loop'), join(skills, 'loop'));
  file(join(workspacePath, 'SKILL.md'), '---\nname: ancestor-loop\n---\n');
  link(workspacePath, join(skills, 'ancestor-loop'));
  link(privateSkill, join(workspacePath, '.agents/workflows/leak.md'), 'file');
  link(dirname(privateSkill), join(home, '.gemini/config/skills/outside'));
  const privateHomeSkill = file(join(home, 'private/SKILL.md'));
  link(dirname(privateHomeSkill), join(home, '.gemini/config/skills/private'));
  assert.deepEqual((await provider.suggest({ kind: 'slash', workspacePath, query: '' })).items, [
    { kind: 'slash', label: '/local', value: 'local', source: 'workspace' },
  ]);
});

test('ranks project files by their names and paths and ignores generated and linked entries', async (t) => {
  const { root, workspacePath, file, link, provider } = fixture(t);
  for (const relativePath of [
    'README.md',
    'composer',
    'docs/composer-review.md',
    'composer-dir/note.txt',
    'src/my-composer.ts',
    'src/injected/composer.ts',
    'src/composer-dir/notes.md',
    'notes/my file.md',
  ])
    file(join(workspacePath, relativePath));
  for (const ignored of [
    '.git',
    'node_modules',
    'dist',
    'build',
    '.next',
    '.nuxt',
    'coverage',
    'target',
    '__pycache__',
    '.venv',
    '.cache',
    '.DS_Store',
  ])
    file(join(workspacePath, ignored, 'hidden.txt'));
  const outside = file(join(root, 'repo-outside', 'hidden.txt'));
  link(dirname(outside), join(workspacePath, 'outside'));
  link(outside, join(workspacePath, 'outside-file.txt'), 'file');
  link(workspacePath, join(workspacePath, 'loop'));
  file(join(workspacePath, ...Array.from({ length: 10 }, () => 'dir'), 'depth-limit.txt'));
  file(join(workspacePath, ...Array.from({ length: 11 }, () => 'dir'), 'hidden.txt'));

  const suggest = async (query: string) =>
    (
      await provider.suggest({
        kind: 'mention',
        workspacePath,
        query,
      })
    ).items;
  assert.equal((await suggest(''))[0]?.value, 'README.md');
  assert.deepEqual(
    (await suggest('COMPOSER')).map(({ value }) => value),
    [
      'composer',
      'docs/composer-review.md',
      'src/injected/composer.ts',
      'composer-dir/note.txt',
      'src/my-composer.ts',
      'src/composer-dir/notes.md',
    ],
  );
  assert.deepEqual(await suggest('src/injected'), [
    {
      kind: 'mention',
      value: 'src/injected/composer.ts',
      label: 'composer.ts',
      detail: 'src/injected',
      source: 'workspace',
    },
  ]);
  assert.equal((await suggest('my file'))[0]?.value, 'notes/my file.md');
  assert.equal((await suggest('depth-limit')).length, 1);
  assert.deepEqual(await suggest('hidden'), []);
  assert.deepEqual(await suggest('outside'), []);
  for (const invalid of [undefined, null, './repo', outside, join(root, 'missing')]) {
    assert.deepEqual(
      await provider.suggest({
        kind: 'mention',
        ...(invalid !== undefined ? { workspacePath: invalid } : {}),
        query: '',
      }),
      { items: [] },
    );
  }
});

test('limits results and indexed files, and expires cached scans by kind', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { workspacePath, file, provider } = fixture(t);
  for (let index = 0; index < 3000; index++)
    file(join(workspacePath, 'a' + String(index).padStart(4, '0') + '.ts'));
  file(join(workspacePath, 'zzz-last.ts'));
  const suggest = (kind: 'slash' | 'mention', query = '') =>
    provider.suggest({ kind, query, workspacePath });
  assert.equal((await suggest('mention')).items.length, 30);
  assert.deepEqual(await suggest('mention', 'zzz-last'), { items: [] });
  assert.deepEqual(await suggest('slash'), { items: [] });
  rmSync(join(workspacePath, 'a0000.ts'));
  file(join(workspacePath, '.agents/skills/fresh/SKILL.md'));
  t.mock.timers.tick(10_000);
  assert.equal((await suggest('slash')).items[0]?.value, 'fresh');
  assert.equal((await suggest('mention', 'a0000')).items[0]?.value, 'a0000.ts');
  t.mock.timers.tick(5000);
  assert.deepEqual(await suggest('mention', 'a0000'), { items: [] });
  assert.equal((await suggest('mention', 'zzz-last')).items[0]?.value, 'zzz-last.ts');
});
