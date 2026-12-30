import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createGitService } from '../src/core/git-service.ts';
import { tempDir, until } from './helpers.ts';

function repository(t: TestContext) {
  const dir = realpathSync(tempDir(t));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Aether Test');
  git('config', 'user.email', 'aether@example.test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', join(dir, '.git', 'disabled-hooks'));
  git('config', 'core.autocrlf', 'false');
  git('config', 'status.renames', 'true');
  const file = join(dir, 'file.txt');
  writeFileSync(file, 'original\n');
  git('add', 'file.txt');
  git('commit', '-m', 'base');
  return { dir, file, git, service: createGitService() };
}

test('reads clean, dirty, renamed, detached and upstream status from a real repository', async (t) => {
  const { dir, git, service } = repository(t);
  const nested = join(dir, 'nested');
  mkdirSync(nested);
  const clean = await service.status(nested);
  assert.ok(clean);
  assert.equal(clean.repoRoot, dir);
  assert.equal(clean.branch, 'main');
  assert.equal(clean.detached, false);
  assert.equal(clean.commitShort, git('rev-parse', 'HEAD').slice(0, 7));
  assert.deepEqual([clean.staged, clean.unstaged, clean.untracked, clean.dirtyCount], [0, 0, 0, 0]);
  assert.deepEqual([clean.added, clean.modified, clean.deleted], [0, 0, 0]);

  git('mv', 'file.txt', 'renamed.txt');
  writeFileSync(join(dir, 'renamed.txt'), 'unstaged\n');
  writeFileSync(join(nested, 'with\na newline.txt'), 'untracked');
  assert.equal(await service.status(nested), clean);
  const dirty = await service.status(nested, true);
  assert.ok(dirty);
  assert.deepEqual([dirty.staged, dirty.unstaged, dirty.untracked, dirty.dirtyCount], [1, 1, 1, 2]);
  assert.deepEqual([dirty.added, dirty.modified, dirty.deleted], [1, 1, 0]);

  git('commit', '-m', 'rename');
  git('branch', 'upstream', 'HEAD~1');
  git('branch', '--set-upstream-to=upstream', 'main');
  assert.deepEqual(
    [(await service.status(dir, true))?.ahead, (await service.status(dir, true))?.behind],
    [1, 0],
  );
  git('checkout', '--detach', 'HEAD');
  const detached = await service.status(dir, true);
  assert.ok(detached);
  assert.equal(detached.detached, true);
  assert.equal(detached.branch, 'detached@' + detached.commitShort);
  assert.equal(
    (await service.listBranches(dir)).branches.some(({ current }) => current),
    false,
  );
  assert.equal((await service.listBranches(dir)).branches.length, 2);
  assert.equal(readFileSync(join(dir, 'renamed.txt'), 'utf8'), 'unstaged\n');
});

test('classifies each porcelain record once using both index and worktree status', async (t) => {
  const dir = realpathSync(tempDir(t));
  const output = [
    '# branch.head main',
    '? untracked\nfile',
    '! ignored',
    '1 A. staged-add',
    '1 .A worktree-add',
    '1 AD added-then-deleted',
    '1 D. staged-deletion',
    '1 MD worktree-deletion',
    '1 MM staged-and-unstaged',
    '1 .T type-change',
    '2 R. renamed',
    '? original name resembles a status record',
    '2 C. copied',
    '1 D. original name resembles a status record',
    'u UU unmerged',
    'u DU deleted-by-us',
    'u AA both-added',
    '',
  ].join('\0');
  const run = t.mock.fn(async (args: string[]) => (args[0] === 'rev-parse' ? dir + '\n' : output));
  const snapshot = await createGitService(run).status(dir);
  assert.ok(snapshot);
  assert.deepEqual(
    [snapshot.added, snapshot.modified, snapshot.deleted, snapshot.dirtyCount],
    [4, 5, 4, 13],
  );
  assert.deepEqual([snapshot.staged, snapshot.unstaged, snapshot.untracked], [10, 8, 1]);
  assert.deepEqual(
    run.mock.calls.map(({ arguments: [args] }) => args),
    [
      ['rev-parse', '--show-toplevel'],
      ['status', '--porcelain=v2', '--branch', '--untracked-files=all', '-z'],
    ],
  );
});

test('marks a branch in another worktree, rejects it privately and switches to a local branch', async (t) => {
  const { dir, file, git, service } = repository(t);
  const external = realpathSync(tempDir(t));
  const worktree = join(external, 'linked copy');
  git('branch', 'busy');
  git('branch', 'feature/local');
  git('tag', 'feature/local');
  git('worktree', 'add', worktree, 'busy');
  const alias = join(external, 'alias');
  symlinkSync(worktree, alias, 'dir');
  writeFileSync(file, 'modified\n');
  writeFileSync(join(dir, 'untracked.txt'), 'main\n');
  unlinkSync(join(worktree, 'file.txt'));
  writeFileSync(join(worktree, 'untracked.txt'), 'linked\n');

  assert.deepEqual((await service.listBranches(dir)).branches, [
    {
      name: 'main',
      current: true,
      isOtherWorktree: false,
      worktreePath: null,
      added: 1,
      modified: 1,
      deleted: 0,
      dirtyCount: 2,
    },
    {
      name: 'busy',
      current: false,
      isOtherWorktree: true,
      worktreePath: worktree,
      added: 1,
      modified: 0,
      deleted: 1,
      dirtyCount: 2,
    },
    {
      name: 'feature/local',
      current: false,
      isOtherWorktree: false,
      worktreePath: null,
      added: 0,
      modified: 0,
      deleted: 0,
      dirtyCount: 0,
    },
  ]);
  const linked = (await service.listBranches(alias)).branches[0];
  assert.deepEqual(linked, {
    name: 'busy',
    current: true,
    isOtherWorktree: false,
    worktreePath: null,
    added: 1,
    modified: 0,
    deleted: 1,
    dirtyCount: 2,
  });
  await assert.rejects(service.checkout(dir, 'busy'), (error: Error) => {
    assert.match(error.message, /Worktree 占用（linked copy）/);
    assert.ok(!error.message.includes(external));
    return true;
  });
  assert.equal((await service.status(dir))?.branch, 'main');
  const switched = await service.checkout(dir, 'feature/local');
  assert.equal(switched.branch, 'feature/local');
  assert.equal(switched.status.branch, 'feature/local');
  assert.equal(git('branch', '--show-current'), 'feature/local');
  assert.equal((await service.status(dir))?.branch, 'feature/local');
  assert.equal((await service.checkout(dir, 'feature/local')).status.branch, 'feature/local');
  await assert.rejects(service.checkout(dir, 'missing'), /本地分支不存在/);
});

test('reads occupied worktrees concurrently and reports an unreadable worktree as clean', async (t) => {
  const dir = realpathSync(tempDir(t));
  const linked = join(dir, 'missing worktree');
  let releaseMain!: (output: string) => void;
  const mainStatus = new Promise<string>((resolve) => {
    releaseMain = resolve;
  });
  let linkedStarted = false;
  const service = createGitService(async ([command], cwd) => {
    if (command === 'rev-parse') return dir + '\n';
    if (command === 'branch') return '*\tmain\trefs/heads/main\n \tbusy\trefs/heads/busy\n';
    if (command === 'worktree') return `worktree ${linked}\0branch refs/heads/busy\0\0`;
    if (cwd === dir) return mainStatus;
    assert.equal(cwd, linked);
    linkedStarted = true;
    throw new Error('worktree is unavailable');
  });
  const listing = service.listBranches(dir);
  await until(() => linkedStarted);
  releaseMain('# branch.head main\0? new.txt\0');
  const { branches } = await listing;
  assert.deepEqual(
    branches.map(({ name, added, modified, deleted, dirtyCount }) => [
      name,
      added,
      modified,
      deleted,
      dirtyCount,
    ]),
    [
      ['main', 1, 0, 0, 1],
      ['busy', 0, 0, 0, 0],
    ],
  );
});

test('rejects checkout conflicts while preserving the active branch and uncommitted file', async (t) => {
  const { dir, file, git, service } = repository(t);
  git('checkout', '-b', 'other');
  writeFileSync(file, 'other branch\n');
  git('add', 'file.txt');
  git('commit', '-m', 'other version');
  git('checkout', 'main');
  writeFileSync(file, 'my unsaved changes\n');
  await assert.rejects(service.checkout(dir, 'other'), /本地未提交改动与目标分支冲突/);
  assert.equal(git('branch', '--show-current'), 'main');
  assert.equal(readFileSync(file, 'utf8'), 'my unsaved changes\n');

  const run = t.mock.fn(async () => '');
  const guarded = createGitService(run);
  for (const branch of ['--force', '-f', 'main\nother', 'a..b', 'a@{0}', 'a\\b', 'x.lock'])
    await assert.rejects(guarded.checkout(dir, branch), /无效的 Git 分支名/);
  assert.equal(run.mock.callCount(), 0);
});

test('validates the directory, and tolerates non-repositories and missing Git', async (t) => {
  const dir = tempDir(t);
  const service = createGitService();
  assert.equal(await service.status(dir), null);
  assert.deepEqual(await service.listBranches(dir), { branches: [] });
  assert.equal(
    await createGitService(async () => {
      throw new Error('ENOENT');
    }).status(dir),
    null,
  );
  const file = join(dir, 'file.txt');
  writeFileSync(file, '');
  await assert.rejects(service.status(file), /工作区目录不存在/);
  await assert.rejects(service.status('relative/path'), /绝对工作区路径/);
});

test('coalesces concurrent status calls and expires cached status after two seconds', async (t) => {
  const dir = realpathSync(tempDir(t));
  t.mock.timers.enable({ apis: ['Date'] });
  const run = t.mock.fn(async (args: string[]) =>
    args[0] === 'rev-parse' ? dir + '\n' : '# branch.oid (initial)\0# branch.head main\0',
  );
  const service = createGitService(run);
  const snapshots = await Promise.all([
    service.status(dir),
    service.status(dir),
    service.status(dir, true),
  ]);
  assert.equal(run.mock.callCount(), 2);
  assert.ok(snapshots.every((snapshot) => snapshot === snapshots[0]));
  t.mock.timers.tick(1999);
  assert.equal(await service.status(dir), snapshots[0]);
  t.mock.timers.tick(1);
  await service.status(dir);
  assert.equal(run.mock.callCount(), 4);
  await service.status(dir, true);
  assert.equal(run.mock.callCount(), 6);
});
