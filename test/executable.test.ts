import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { resolveExecutable } from '../src/core/executable.js';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'debt-shift-bin-')); });
afterEach(() => rmSync(root, { recursive: true }));

it.each(['git', 'tirion'] as const)('prefers the absolute %s override and fails closed if invalid', command => {
  const key = `DEBT_SHIFT_${command.toUpperCase()}_BIN`;
  const file = join(root, command);
  writeFileSync(file, '', { mode: 0o700 });
  const env = { PATH: root, [key]: process.execPath };
  expect(resolveExecutable(command, env)).toBe(realpathSync(process.execPath));
  for (const invalid of ['', `./${command}`, root, join(root, 'missing')]) {
    expect(() => resolveExecutable(command, { ...env, [key]: invalid })).toThrow(key);
  }
});

it('skips unsafe PATH entries, directories and non-executable files and pins symlink targets', () => {
  const dirs = ['directory', 'plain', 'writable', 'shared', 'safe'].map(name => {
    const dir = join(root, name);
    mkdirSync(dir, { mode: 0o700 });
    return dir;
  });
  mkdirSync(join(root, 'directory/git'));
  writeFileSync(join(root, 'plain/git'), '');
  writeFileSync(join(root, 'writable/git'), '');
  chmodSync(join(root, 'writable/git'), 0o777);
  symlinkSync(process.execPath, join(root, 'shared/git'));
  chmodSync(join(root, 'shared'), 0o777);
  symlinkSync(process.execPath, join(root, 'safe/git'));
  expect(resolveExecutable('git', { PATH: dirs.join(delimiter) })).toBe(realpathSync(process.execPath));
  expect(() => resolveExecutable('git', { PATH: ['', '.', 'bin', ...dirs.slice(0, -1)].join(delimiter) }))
    .toThrow('DEBT_SHIFT_GIT_BIN');
  expect(() => resolveExecutable('tirion', {})).toThrow('DEBT_SHIFT_TIRION_BIN');
});
