import { expect, it, vi } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { GitHubClient, type DraftRequest } from '../src/github/client.js';

const input: DraftRequest = {
  owner: 'team', repo: 'demo', head: 'debt-shift/S1128-key', base: 'main',
  issue: { key: 'key', rule: 'typescript:S1128', type: 'CODE_SMELL', severity: 'MINOR',
    file: 'src/index.ts', message: 'Remove unused import' },
  issueUrl: 'https://sonarqube.us/project/issues?id=demo&open=key',
  risk: { grade: 'low', reason: 'unused import' }, checks: ['eslint', 'vitest related'],
};
const config = loadConfig({ SONAR_TOKEN: 'test', GITHUB_TOKEN: 'fixture', DEBT_SHIFT_OPEN_PRS: '1' });
const pull = { number: 42, html_url: 'https://github.com/team/demo/pull/42', draft: true };

it('makes no requests in dry run or without credentials', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  expect(await new GitHubClient({ openPrs: false, githubToken: undefined }, fetch).openDraft(input)).toBeUndefined();
  await expect(new GitHubClient({ openPrs: true, githubToken: undefined }, fetch).openDraft(input)).rejects.toThrow('GITHUB_TOKEN');
  expect(fetch).not.toHaveBeenCalled();
});

it('creates only a draft, with authenticated requests and a review summary', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json(pull, { status: 201 }));
  const client = new GitHubClient(config, fetch);
  expect(await client.openDraft(input)).toEqual({ number: 42, url: pull.html_url });
  expect(fetch).toHaveBeenCalledTimes(2);
  const [url, init] = fetch.mock.calls[1]!;
  expect(String(url)).toBe('https://api.github.com/repos/team/demo/pulls');
  expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer fixture' } });
  const data = JSON.parse(String(init?.body));
  expect(data).toMatchObject({ draft: true, head: input.head, base: input.base });
  for (const text of [input.issueUrl, input.issue.rule, input.risk.grade, ...input.checks]) {
    expect(data.body).toContain(text);
  }
});

it('recovers a previous creation by branch without posting again', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json([pull]));
  expect(await new GitHubClient(config, fetch).openDraft(input)).toMatchObject({ number: 42 });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(init?.method).toBe('GET');
  expect(Object.fromEntries(new URL(String(url)).searchParams)).toEqual({
    head: `team:${input.head}`, base: 'main', state: 'all',
  });
});

it('does not leak API error bodies or proceed after a failed lookup', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('sensitive', { status: 403 }));
  await expect(new GitHubClient(config, fetch).openDraft(input)).rejects.toThrow(/^GitHub pulls: HTTP 403$/);
  expect(fetch).toHaveBeenCalledTimes(1);
});
