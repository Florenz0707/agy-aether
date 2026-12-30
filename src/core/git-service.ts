import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import {
  isSafeGitBranchName,
  type GitBranchInfo,
  type GitCheckoutResult,
  type GitStatusSnapshot,
} from '../shared/protocol.ts';

type RunGit = (args: string[], cwd: string) => Promise<string>;

const runGit: RunGit = (args, cwd) =>
  new Promise((resolve, reject) => {
    // Scope Git to the validated directory even when the sidecar inherits repository variables.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
    );
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: 3000,
        env: { ...env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });

function parseStatus(repoRoot: string, output: string): GitStatusSnapshot {
  const result: GitStatusSnapshot = {
    repoRoot,
    repoName: basename(repoRoot) || repoRoot,
    branch: '',
    detached: false,
    commitShort: '',
    staged: 0,
    unstaged: 0,
    untracked: 0,
    dirtyCount: 0,
    added: 0,
    modified: 0,
    deleted: 0,
    ahead: 0,
    behind: 0,
  };
  const records = output.split('\0');
  for (let index = 0; index < records.length; index++) {
    const record = records[index] ?? '';
    if (record.startsWith('# branch.head ')) result.branch = record.slice(14);
    else if (record.startsWith('# branch.oid ')) {
      const oid = record.slice(13);
      if (oid !== '(initial)') result.commitShort = oid.slice(0, 7);
    } else if (record.startsWith('# branch.ab ')) {
      const [ahead, behind] = record.slice(12).split(' ');
      result.ahead = Number(ahead) || 0;
      result.behind = Math.abs(Number(behind) || 0);
    } else if (record.startsWith('? ')) {
      result.untracked++;
      result.added++;
    } else if (/^[12u] /.test(record)) {
      const x = record[2];
      const y = record[3];
      if (x !== '.') result.staged++;
      if (y !== '.') result.unstaged++;
      if (x === 'D' || y === 'D') result.deleted++;
      else if (x === 'A' || y === 'A') result.added++;
      else result.modified++;
      if (record.startsWith('2 ')) index++;
    }
  }
  result.dirtyCount = result.added + result.modified + result.deleted;
  result.detached = result.branch === '(detached)';
  if (result.detached) result.branch = 'detached@' + result.commitShort;
  return result;
}

export function createGitService(run: RunGit = runGit) {
  const pending = new Map<string, Promise<GitStatusSnapshot | null>>();
  const cache = new Map<string, { snapshot: GitStatusSnapshot | null; expires: number }>();
  const switching = new Set<string>();

  async function directory(path: string) {
    if (!isAbsolute(path) || /\p{Cc}/u.test(path)) throw new Error('需要有效的绝对工作区路径');
    const resolved = await realpath(path).catch(() => null);
    if (!resolved || !(await stat(resolved).catch(() => null))?.isDirectory())
      throw new Error('工作区目录不存在');
    return resolved;
  }

  async function root(cwd: string) {
    const output = await run(['rev-parse', '--show-toplevel'], cwd).catch((error: unknown) => {
      if (
        error instanceof Error &&
        /ENOENT|not a git repository|must be run in a work tree/i.test(error.message)
      )
        return '';
      throw new Error('无法读取 Git 仓库，请检查工作区权限或稍后重试');
    });
    const path = output.replace(/\r?\n$/, '');
    return path ? directory(path) : null;
  }

  async function branchRefsAt(repo: string) {
    const [branchOutput, worktrees] = await Promise.all([
      run(['branch', '--format=%(HEAD)%09%(refname:short)%09%(refname)'], repo),
      run(['worktree', 'list', '--porcelain', '-z'], repo),
    ]).catch(() => {
      throw new Error('无法读取本地分支，请刷新后重试');
    });
    const occupied = new Map<string, string>();
    for (const entry of worktrees.split('\0\0')) {
      const [location, ...details] = entry.split('\0');
      const ref = details.find((line) => line.startsWith('branch refs/heads/'));
      if (!location?.startsWith('worktree ') || !ref) continue;
      const path = location.slice(9);
      const normalized = await realpath(path).catch(() => path);
      if (normalized !== repo) occupied.set(ref.slice(18), normalized);
    }
    return branchOutput
      .split(/\r?\n/)
      .flatMap((line): GitBranchInfo[] => {
        const [head, , ref] = line.split('\t');
        if (!ref?.startsWith('refs/heads/')) return [];
        const name = ref.slice('refs/heads/'.length);
        const worktreePath = occupied.get(name) ?? null;
        return [
          { name, current: head === '*', worktreePath, isOtherWorktree: worktreePath !== null },
        ];
      })
      .sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
  }

  async function readStatus(repo: string) {
    return parseStatus(
      repo,
      await run(['status', '--porcelain=v2', '--branch', '--untracked-files=all', '-z'], repo),
    );
  }

  async function branchesAt(repo: string) {
    const branches = await branchRefsAt(repo);
    return Promise.all(
      branches.map(async (branch) => {
        const path = branch.current ? repo : branch.worktreePath;
        const snapshot = path ? await readStatus(path).catch(() => null) : null;
        const {
          added = 0,
          modified = 0,
          deleted = 0,
          dirtyCount = 0,
        } = snapshot?.branch === branch.name && !snapshot.detached ? snapshot : {};
        return { ...branch, added, modified, deleted, dirtyCount };
      }),
    );
  }

  async function status(workspacePath: string, force = false) {
    const cwd = await directory(workspacePath);
    const running = pending.get(cwd);
    if (running) return running;
    const cached = cache.get(cwd);
    if (!force && cached && cached.expires > Date.now()) return cached.snapshot;
    const reading = root(cwd)
      .then((repo) =>
        repo
          ? readStatus(repo).catch(() => {
              throw new Error('无法读取 Git 状态，请刷新后重试');
            })
          : null,
      )
      .then((snapshot) => {
        if (pending.get(cwd) === reading) {
          cache.delete(cwd);
          if (cache.size >= 64) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
          cache.set(cwd, { snapshot, expires: Date.now() + 2000 });
        }
        return snapshot;
      })
      .finally(() => {
        if (pending.get(cwd) === reading) pending.delete(cwd);
      });
    pending.set(cwd, reading);
    return reading;
  }

  async function listBranches(workspacePath: string) {
    const repo = await root(await directory(workspacePath));
    return { branches: repo ? await branchesAt(repo) : [] };
  }

  async function checkout(workspacePath: string, branch: string): Promise<GitCheckoutResult> {
    if (!isSafeGitBranchName(branch)) throw new Error('无效的 Git 分支名');
    const repo = await root(await directory(workspacePath));
    if (!repo) throw new Error('工作区不是 Git 仓库');
    if (switching.has(repo)) throw new Error('正在切换分支，请稍后重试');
    switching.add(repo);
    try {
      const target = (await branchRefsAt(repo)).find(({ name }) => name === branch);
      if (!target) throw new Error('本地分支不存在');
      if (target.isOtherWorktree && target.worktreePath)
        throw new Error('分支已被其他 Worktree 占用（' + basename(target.worktreePath) + '）');
      try {
        // The empty pathspec prevents path restoration if the branch disappears.
        if (!target.current) await run(['checkout', '--no-guess', branch, '--'], repo);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (/already (?:checked out|used by worktree)/i.test(message))
          throw new Error('分支已被其他 Worktree 占用，请刷新分支列表');
        if (
          /would be overwritten|would be removed|needs merge|resolve your current index/i.test(
            message,
          )
        )
          throw new Error('本地未提交改动与目标分支冲突，请先提交或暂存改动');
        throw new Error('无法切换 Git 分支，请刷新后重试');
      } finally {
        cache.clear();
        pending.clear();
      }
      const snapshot = await status(repo, true);
      if (!snapshot || snapshot.detached || snapshot.branch !== branch)
        throw new Error('无法确认切换后的 Git 分支，请刷新后重试');
      return { branch, status: snapshot };
    } finally {
      switching.delete(repo);
    }
  }

  return { status, listBranches, checkout };
}
