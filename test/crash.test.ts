import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { readLedger } from '../src/core/ledger.js';

function launch(root: string, ...args: string[]) {
  const loader = createRequire(import.meta.url).resolve('tsx');
  const child = spawn(process.execPath, ['--import', loader, '--import', resolve('test/fixtures/sonar-preload.mjs'),
    resolve('src/cli.ts'), ...args], {
    cwd: root, env: {
      PATH: `${root}:${process.env.PATH}`, HOME: root, TEST_NIGHT: root,
      SONAR_TOKEN: 'fake', SONAR_PROJECT_KEY: 'demo', DEBT_SHIFT_TARGET: join(root, 'repo'),
      DEBT_SHIFT_MODEL: 'scripted', DEBT_SHIFT_MAX_ISSUES: '2',
      DEBT_SHIFT_CHECKS: JSON.stringify([['node', '--check', '{file}']]),
    },
  });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const exit = new Promise<string>((accept, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0 || signal === 'SIGKILL') accept(signal ?? output);
      else reject(new Error(output));
    });
  });
  return { child, exit };
}

function setup(root: string) {
  symlinkSync(resolve('test/fixtures/night-tirion.mjs'), join(root, 'tirion'));
  const repo = join(root, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo });
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.org');
  for (const file of ['one.ts', 'two.ts']) writeFileSync(join(repo, file), 'before\n');
  writeFileSync(join(repo, '.gitignore'), '/node_modules\n');
  mkdirSync(join(repo, 'node_modules'));
  git('add', '.');
  git('commit', '-qm', 'fixture');
}

it('resumes the in-flight Omega step after SIGKILL without repeating completed work', async () => {
  const root = mkdtempSync(join(tmpdir(), 'night-'));
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const ledger = () => readLedger(join(root, 'state/ledger.json'));
  setup(root);
  const first = launch(root, 'night');
  try {
    const started = Date.now();
    while (!ledger()?.issues.two?.sessionId) {
      if (Date.now() - started > 100000) throw new Error(`Worker never reached issue two: ${JSON.stringify(ledger())}`);
      await Promise.race([setTimeout(50), first.exit.then(() => { throw new Error('Exited early'); })]);
    }
    first.child.kill('SIGKILL');
    expect(await first.exit).toBe('SIGKILL');
    const id = ledger()!.nightId;
    const checkpoint = () => JSON.parse(read(`state/${id}/checkpoint.json`));
    expect(checkpoint().nextNodeIds).toEqual(['fix_1_1']);
    expect(ledger()?.issues.one?.status).toBe('done');
    expect(readlinkSync(join(root, 'state/worktrees/debt-shift/S1128-one/node_modules')))
      .toBe(join(root, 'repo/node_modules'));
    await launch(root, 'night', '--resume').exit;
    expect(checkpoint().phase).toBe('finished');
    expect(ledger()?.issues).toMatchObject({
      one: { status: 'done', attempts: 1 }, two: { status: 'done', attempts: 1 }, three: { status: 'skipped' },
    });
    const report = read(`reports/${id}-morning-report.md`);
    expect(report).toContain('Morning report');
    expect(report).toContain('2 fixed, 0 abandoned, 1 skipped; 0 draft PRs.');
    expect(report).toContain('Needs human review: BUG: 1');
    expect(report).toContain('## Slack');
    expect(await launch(root, 'status').exit).toContain('"done":2');
    expect(read('workers.log')).toBe('one.ts new\ntwo.ts new\ntwo.ts sess_abcdef\n');
    expect(read('calls.log').match(/issues\/search/g)).toHaveLength(2);
  } finally {
    first.child.kill('SIGKILL');
    rmSync(root, { recursive: true });
  }
}, 210000);
