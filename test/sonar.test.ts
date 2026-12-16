import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SonarClient } from '../src/sonar/client.js';
import { assessRisk } from '../src/core/risk.js';

const fixture: Record<string, unknown> = JSON.parse(
  readFileSync(new URL('./fixtures/sonar.json', import.meta.url), 'utf8'),
);
const config = { host: 'https://sonarqube.us', organization: 'org', projectKey: 'demo', token: 'placeholder' };

function fake(...responses: unknown[]) {
  const urls: URL[] = [];
  const client = new SonarClient(config, async (input, init) => {
    const url = new URL(String(input));
    urls.push(url);
    expect(url.origin).toBe(config.host);
    expect(url.href).not.toContain(config.token);
    expect(init?.headers).toEqual({ Authorization: 'Bearer placeholder' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const response = responses.shift();
    return response instanceof Response ? response : Response.json(response);
  });
  return { client, urls };
}

it('pages through open and confirmed issues and preserves locations for risk grading', async () => {
  const { client, urls } = fake(fixture.first, fixture.last);
  const issues = await client.openIssues();
  expect(urls.map(url => url.searchParams.get('p'))).toEqual(['1', '2']);
  for (const url of urls) {
    expect(url.pathname).toBe('/api/issues/search');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      componentKeys: 'demo', organization: 'org', issueStatuses: 'OPEN,CONFIRMED', ps: '500',
    });
    expect(url.searchParams.has('branch')).toBe(false);
  }
  expect(issues).toMatchObject([
    { key: 'A', file: 'src/index.ts', line: 2, endLine: 4 },
    { key: 'B', file: 'test/a.test.ts', line: 7 },
    { key: 'C', file: '' },
  ]);
  expect(issues.map(issue => assessRisk(issue).grade)).toEqual(['medium', 'low', 'high']);
});

it('fetches branch-specific measures and quality gate and handles an empty issue list', async () => {
  const branch = 'debt-shift/a+b';
  const empty = { issues: [], paging: { pageIndex: 1, pageSize: 500, total: 0 } };
  const { client, urls } = fake(empty, fixture.measures, fixture.gate);
  expect(await client.openIssues(branch)).toEqual([]);
  expect(await client.measures(branch)).toEqual({ debtMinutes: 1234, codeSmells: 42, bugs: 3, vulnerabilities: 0 });
  expect(await client.qualityGate(branch)).toBe('ERROR');
  for (const url of urls) expect(url.searchParams.get('branch')).toBe(branch);
  expect(urls[1]?.pathname).toBe('/api/measures/component');
  expect(urls[1]?.searchParams.get('component')).toBe('demo');
  expect(urls[1]?.searchParams.get('metricKeys')).toBe('sqale_index,code_smells,bugs,vulnerabilities');
  expect(urls[2]?.pathname).toBe('/api/qualitygates/project_status');
  expect(urls[2]?.searchParams.get('projectKey')).toBe('demo');
  expect(client.issueUrl('a&b')).toBe('https://sonarqube.us/project/issues?id=demo&open=a%26b');
});

it('omits the authorization header for public projects without a token', async () => {
  const client = new SonarClient({ ...config, token: '' }, async (_, init) => {
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
    return Response.json(fixture.gate);
  });
  expect(await client.qualityGate()).toBe('ERROR');
});

it('distinguishes missing measures from zero', async () => {
  const { client } = fake({ component: { measures: [] } });
  expect((await client.measures()).debtMinutes).toBeUndefined();
});

it('fails closed on unexpected pages and malformed responses', async () => {
  const { client } = fake(fixture.last, {}, new Response('not JSON'), new Response(config.token, { status: 401 }));
  await expect(client.openIssues()).rejects.toThrow('inconsistent pagination');
  await expect(client.openIssues()).rejects.toThrow('unexpected response');
  await expect(client.qualityGate()).rejects.toThrow('invalid JSON');
  await expect(client.measures()).rejects.toThrow(/^Sonar measures\/component: HTTP 401$/);
});
