import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { isTerminal, openLedger } from '../src/core/ledger.js';
import { createLogger, localDate } from '../src/core/log.js';
import { assessRisk, type Issue } from '../src/core/risk.js';

const night = '2026-01-02';
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'debt-shift-')); });
afterEach(() => rmSync(dir, { recursive: true }));

it('defaults to OpenSlot with bounded local work and no scan or PRs', () => {
  expect(loadConfig({ SONAR_TOKEN: 'test' })).toMatchObject({
    sonar: { host: 'https://sonarqube.us', projectKey: 'Xuefeng-Zhu_OpenSlot' },
    openPrs: false, scan: false, maxAttempts: 2, maxIssues: 5,
    model: 'tirion', tirion: { timeoutSeconds: 600 },
  });
});

it('requires explicit public reads to omit a token and never allows anonymous scans', () => {
  expect(() => loadConfig({})).toThrow('SONAR_TOKEN');
  expect(loadConfig({ SONAR_PUBLIC_READS: '1' }).sonar.token).toBe('');
  expect(() => loadConfig({ SONAR_PUBLIC_READS: '1', DEBT_SHIFT_SCAN: '1' })).toThrow('SONAR_TOKEN');
});

it('accepts explicit publishing, scripted models and budgets', () => {
  expect(loadConfig({
    SONAR_TOKEN: 'test', GITHUB_TOKEN: 'gh', DEBT_SHIFT_OPEN_PRS: '1',
    DEBT_SHIFT_MODEL: 'scripted', DEBT_SHIFT_MAX_ISSUES: '10',
  })).toMatchObject({ openPrs: true, model: 'scripted', maxIssues: 10 });
});

it.each([
  ['SONAR_TOKEN', ' '], ['DEBT_SHIFT_MODEL', 'other'], ['DEBT_SHIFT_OPEN_PRS', '1'],
  ['DEBT_SHIFT_MAX_MINUTES', '0'], ['DEBT_SHIFT_MAX_ATTEMPTS', '1.2'],
  ['DEBT_SHIFT_TIMEOUT_SECONDS', '2147484'], ['DEBT_SHIFT_SCAN', 'yes'],
])('rejects invalid configuration: %s', (name, value) => {
  expect(() => loadConfig({ SONAR_TOKEN: 'test', [name]: value })).toThrow();
});

it('keeps a single night across midnight and appends sanitized text and ISO JSON lines', () => {
  const start = new Date(2026, 0, 2, 23, 59, 58);
  const log = createLogger(localDate(start), dir, ['secret']);
  log('triage', 'a\r\nsecret', start);
  log('fixer', 'b', new Date(2026, 0, 3, 1, 2, 3));
  const base = join(dir, `${night}-night`);
  expect(readFileSync(`${base}.log`, 'utf8')).toBe('23:59:58 triage a [redacted]\n01:02:03 fixer b\n');
  const events = readFileSync(`${base}.jsonl`, 'utf8').trim().split('\n');
  expect(events).toHaveLength(2);
  expect(JSON.parse(events[0]!)).toEqual({ timestamp: start.toISOString(), role: 'triage', message: 'a [redacted]' });
  expect(() => createLogger('../oops', dir)).toThrow();
});

it('resumes in-flight work, counts retries not restarts, and never requeues terminal entries', () => {
  const first = openLedger(night, dir);
  first.update('a', 'queued');
  first.update('a', 'fixing');
  first.update('a', 'fixing', { sessionId: 's1' });
  writeFileSync(join(dir, 'ledger.json.orphan.tmp'), '{');
  const resumed = openLedger(night, dir);
  expect(resumed.snapshot()).toEqual(first.snapshot());
  expect(resumed.snapshot().issues.a).toMatchObject({ status: 'fixing', attempts: 1, sessionId: 's1' });
  resumed.update('a', 'verifying');
  resumed.update('a', 'fixing');
  resumed.update('a', 'verifying');
  resumed.update('a', 'publishing');
  resumed.update('a', 'done');
  resumed.update('b', 'queued');
  resumed.update('b', 'abandoned', { reason: 'timeout' });
  resumed.update('c', 'skipped', { reason: 'high risk' });
  const later = openLedger('2026-01-03', dir);
  for (const key of ['a', 'b', 'c']) {
    later.update(key, 'queued');
    expect(isTerminal(later.snapshot().issues[key]!.status)).toBe(true);
  }
  expect(later.snapshot().issues).toEqual(resumed.snapshot().issues);
  expect(later.snapshot().issues.a?.attempts).toBe(2);
});

it('rejects invalid transitions and refuses to overwrite corrupted state', () => {
  const store = openLedger(night, dir);
  expect(() => store.update('x', 'done')).toThrow('Invalid transition');
  expect(() => store.update('__proto__', 'queued')).toThrow();
  const path = join(dir, 'ledger.json');
  writeFileSync(path, '{}');
  expect(() => openLedger(night, dir)).toThrow();
  expect(readFileSync(path, 'utf8')).toBe('{}');
});

const issue: Issue = {
  key: 'a', type: 'CODE_SMELL', severity: 'MINOR', rule: 'typescript:S1128',
  file: 'src/main.ts', message: 'Unused import', line: 5,
};

it.each([
  ['tests/main.ts', 'low'], ['src/__tests__/main.ts', 'low'], ['src/spec/main.js', 'low'],
  ['main.spec.mts', 'low'], ['src/main.test.jsx', 'low'], ['contest/main.ts', 'medium'],
  ['specification/main.ts', 'medium'], ['src/main.test.ts.bak', 'medium'],
])('classifies test directory and suffix boundaries for %s', (file, grade) => {
  expect(assessRisk({ ...issue, severity: 'MAJOR', file }).grade).toBe(grade);
});

it('grades by scope, severity, rule and test location', () => {
  expect(assessRisk(issue).grade).toBe('low');
  const heading = { ...issue, rule: 'typescript:S6850', file: 'card.tsx' };
  expect(assessRisk(heading).grade).toBe('medium');
  expect(assessRisk({ ...heading, endLine: 15 }).grade).toBe('high');
  expect(assessRisk({ ...heading, file: 'other.ts' }).grade).toBe('high');
  expect(assessRisk({ ...issue, endLine: 6 }, 2).grade).toBe('medium');
  expect(assessRisk({ ...issue, rule: 'S1874' }).grade).toBe('medium');
  const major = { ...issue, severity: 'MAJOR' };
  expect(assessRisk(major).grade).toBe('medium');
  expect(assessRisk({ ...major, file: 'main.test.ts' }).grade).toBe('low');
});

it.each([{ type: 'BUG' }, { severity: 'BLOCKER' }, { line: undefined }, { endLine: 55 }, { rule: 'other:S1128' }])(
  'flags unsafe work: %o', changes => {
    expect(assessRisk({ ...issue, ...changes })).toMatchObject({ grade: 'high', reason: expect.any(String) });
  },
);
