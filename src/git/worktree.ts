import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Issue } from '../core/risk.js';
import { resolveExecutable } from '../core/executable.js';

const gitBin = resolveExecutable('git');

function git(cwd: string, ...args: string[]) {
  return execFileSync(gitBin, args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_DIR: undefined,
      GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined },
  });
}

export function head(path: string) {
  return git(path, 'rev-parse', 'HEAD').trim();
}

export function assertBranch(path: string, branch: string) {
  if (git(path, 'branch', '--show-current').trim() !== branch) throw new Error('Unexpected branch');
}

export function commitFix(path: string, file: string, message: string) {
  git(path, '--literal-pathspecs', 'commit', '-m', message, '--', file);
  return head(path);
}

export function pushBranch(path: string, branch: string) {
  assertBranch(path, branch);
  git(path, 'push', 'origin', `HEAD:refs/heads/${branch}`);
}

export function branchName({ rule, key }: Pick<Issue, 'rule' | 'key'>) {
  const id = rule.split(':').at(-1);
  if (!id || !/^[\w-]+$/.test(id) || !/^[\w-]+$/.test(key)) throw new Error('Invalid issue identifier');
  return `debt-shift/${id}-${key.slice(-8)}`;
}

export function ensureWorktree(repo: string, root: string, issue: Pick<Issue, 'rule' | 'key'>) {
  const branch = branchName(issue);
  const path = resolve(root, branch);
  const records = git(repo, 'worktree', 'list', '--porcelain', '-z').split('\0\0');
  const existing = records.find(record => record.split('\0').includes(`branch refs/heads/${branch}`));
  if (existing) {
    const location = existing.split('\0')[0]!.slice('worktree '.length);
    if (realpathSync(location) !== realpathSync(path)) throw new Error('Branch checked out elsewhere');
  } else if (git(repo, 'branch', '--list', branch).trim()) {
    git(repo, 'worktree', 'add', path, branch);
  } else {
    git(repo, 'worktree', 'add', '-b', branch, path, 'HEAD');
  }
  return { path, branch };
}

// Never discard an unfinished fix. Git refuses removal when the checkout is dirty.
export function removeWorktree(repo: string, path: string) {
  git(repo, 'worktree', 'remove', resolve(path));
}

function parseStat(record: string) {
  const match = /^(\d+)\t(\d+)\t(.+)$/s.exec(record);
  if (!match) throw new Error('Binary or unsupported diff');
  return { file: match[3]!, added: Number(match[1]), removed: Number(match[2]) };
}

export function verifyDiff(path: string, expected: readonly string[], maxLines: number) {
  if (!Number.isSafeInteger(maxLines) || maxLines < 1) throw new Error('Invalid line budget');
  const untracked = git(path, 'ls-files', '--others', '--exclude-standard', '-z');
  if (untracked) throw new Error(`Untracked file: ${untracked.split('\0')[0]}`);
  // Compare the entire working tree (including staged changes) against the checkout commit.
  const diff = git(path, 'diff', '--no-renames', '--numstat', '-z', 'HEAD', '--');
  const changes = diff.split('\0').filter(Boolean).map(parseStat);
  const unexpected = changes.find(change => !expected.includes(change.file));
  if (unexpected) throw new Error(`Unexpected file: ${unexpected.file}`);
  const lines = changes.reduce((sum, change) => sum + change.added + change.removed, 0);
  if (!lines) throw new Error('No text changes');
  if (lines > maxLines) throw new Error(`Diff exceeds budget: ${lines} > ${maxLines}`);
  return { changes, lines };
}
