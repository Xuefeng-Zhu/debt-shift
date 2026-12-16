import { fileURLToPath } from 'node:url';
import type { ModelRequest } from '@future-agi/omega-core';
import { afterEach, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { createModel } from '../src/tirion/model.js';
import { createWorker, fixPrompt } from '../src/tirion/worker.js';

const fake = fileURLToPath(new URL('./fixtures/fake-tirion.mjs', import.meta.url));
const cwd = process.cwd();
const config = loadConfig({ SONAR_TOKEN: 'test', DEBT_SHIFT_TARGET: cwd,
  DEBT_SHIFT_TIRION_MODEL: 'custom', DEBT_SHIFT_TIRION_PROFILE: 'local' });
const run = createWorker(config.tirion, fake);
const request: ModelRequest = {
  agent: { id: 'pick', name: 'pick', instructions: 'choose', model: 'tirion' },
  messages: [{ role: 'system', content: 'choose' }, { role: 'user', content: [{ type: 'text', text: 'issues' }] }],
  tools: [], modalities: ['text'],
};

afterEach(() => vi.unstubAllEnvs());

it('pins the configured Tirion executable before running worker tasks', async () => {
  vi.stubEnv('DEBT_SHIFT_TIRION_BIN', fake);
  const worker = createWorker(config.tirion);
  vi.stubEnv('DEBT_SHIFT_TIRION_BIN', 'invalid');
  const result = await worker({ prompt: 'hello', mode: 'ask', cwd });
  expect(result.sessionId).toBe('sess_fake');
  expect(() => createWorker(config.tirion, './tirion')).toThrow('DEBT_SHIFT_TIRION_BIN');
});

it('runs a bounded build with literal prompt, resume and no publishing secrets', async () => {
  vi.stubEnv('SONAR_TOKEN', 'secret').stubEnv('GITHUB_TOKEN', 'secret');
  const prompt = fixPrompt({ key: 'x', rule: 'S1128', file: 'a b.ts', line: 9, message: '$(echo test)',
    type: 'CODE_SMELL', severity: 'MINOR' }, 'lint failed');
  expect(prompt).toContain('lint failed');
  const result = await run({ prompt, mode: 'build', sessionId: 'sess_previous', cwd });
  expect(result).toMatchObject({ status: 'ok', sessionId: 'sess_previous', usage: { turn: { input_tokens: 9 } } });
  expect(JSON.parse(result.text)).toEqual({ cwd, secret: false, args: [
    '--prompt', prompt, '--mode', 'build', '--format', 'result-json', '--prompt-permission-mode', 'fail-on-ask',
    '--timeout', '600', '--cd', cwd, '--build-provider-profile', 'local', '--build-base-model', 'custom',
    '--resume', 'sess_previous', '--no-resume-picker',
  ] });
});

it.each([['exit:1', 'failed'], ['exit:2', 'malformed'], ['exit:75', 'retry'], ['exit:130', 'timeout'],
  ['exit:143', 'timeout'], ['invalid', 'malformed'], ['incomplete', 'failed']])('classifies %s', async (prompt, status) => {
  expect((await run({ prompt, mode: 'build', cwd })).status).toBe(status);
});

it('stops a hung process and respects request cancellation', async () => {
  const short = createWorker({ ...config.tirion, timeoutSeconds: 1 }, fake);
  const task = { prompt: 'hang', mode: 'ask' as const, cwd };
  expect((await short(task)).status).toBe('timeout');
  const controller = new AbortController();
  const pending = run({ ...task, signal: controller.signal });
  controller.abort(new Error('cancelled'));
  await expect(pending).rejects.toThrow('cancelled');
});

it('translates Omega text turns into ask mode and reports turn usage', async () => {
  const model = createModel(config, { worker: run });
  const answer = await model.generate(request);
  expect(JSON.parse(String(answer.content)).args.slice(0, 4)).toEqual([
    '--prompt', 'system: choose\n\nuser: issues', '--mode', 'ask',
  ]);
  expect(answer.usage).toMatchObject({ inputTokens: 9, outputTokens: 3 });
});

it('uses real Omega scripted turns without spawning a worker', async () => {
  const model = createModel({ ...config, model: 'scripted' }, { turns: ['picked'] });
  expect((await model.generate(request)).content).toBe('picked');
});
