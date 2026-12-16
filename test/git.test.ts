import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { branchName, ensureWorktree, removeWorktree, verifyDiff } from '../src/git/worktree.js';

let root: string;
let repo: string;
const issue = { rule: 'typescript:S1128', key: 'prefix12345678' };
const file = 'a file.ts';

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'debt-shift-git-'));
  repo = join(root, 'target');
  git(root, 'init', '-q', '-b', 'main', repo);
  writeFileSync(join(repo, file), 'before\n');
  writeFileSync(join(repo, 'other.ts'), 'other\n');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.org', 'commit', '-qm', 'initial');
});
afterEach(() => rmSync(root, { recursive: true }));

it('creates an isolated branch, resumes dirty work, and reattaches a clean branch', () => {
  const work = ensureWorktree(repo, root, issue);
  expect(work.branch).toBe('debt-shift/S1128-12345678');
  expect(git(work.path, 'branch', '--show-current')).toBe(work.branch);
  expect(git(repo, 'branch', '--show-current')).toBe('main');
  removeWorktree(repo, work.path);
  expect(ensureWorktree(repo, root, issue)).toEqual(work);
  writeFileSync(join(work.path, file), 'after\n');
  expect(ensureWorktree(repo, root, issue)).toEqual(work);
  expect(readFileSync(join(repo, file), 'utf8')).toBe('before\n');
  expect(() => removeWorktree(repo, work.path)).toThrow();
  expect(readFileSync(join(work.path, file), 'utf8')).toBe('after\n');
});

it('counts additions and removals including staged changes and rejects extra paths', () => {
  const { path } = ensureWorktree(repo, root, issue);
  expect(() => verifyDiff(path, [file], 2)).toThrow('No text changes');
  writeFileSync(join(path, file), 'after\n');
  git(path, 'add', file);
  expect(verifyDiff(path, [file], 2)).toEqual({ changes: [{ file, added: 1, removed: 1 }], lines: 2 });
  expect(() => verifyDiff(path, [file], 1)).toThrow('exceeds budget');
  writeFileSync(join(path, 'other.ts'), 'unexpected');
  expect(() => verifyDiff(path, [file], 10)).toThrow('Unexpected file: other.ts');
  writeFileSync(join(path, 'extra'), 'new');
  expect(() => verifyDiff(path, [file], 10)).toThrow('Untracked file: extra');
});

it('rejects unsafe branch inputs and binary diffs', () => {
  expect(() => branchName({ ...issue, key: '../x' })).toThrow('Invalid issue');
  writeFileSync(join(repo, file), '\0binary');
  expect(() => verifyDiff(repo, [file], 1)).toThrow('Binary');
});
