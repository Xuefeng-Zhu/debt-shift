import { z } from 'zod';
import type { Config } from '../core/config.js';
import type { Issue, Risk } from '../core/risk.js';

export interface DraftRequest {
  owner: string;
  repo: string;
  head: string;
  base: string;
  issue: Issue;
  issueUrl: string;
  risk: Risk;
  checks: readonly string[];
}

const pull = z.object({ number: z.int().positive(), html_url: z.url() });
const draft = pull.extend({ draft: z.literal(true) });

function payload({ issue, issueUrl, risk, checks, head, base }: DraftRequest) {
  const title = `fix: ${issue.rule} in ${issue.file}`;
  const body = [
    `[SonarQube issue ${issue.key}](${issueUrl})`,
    `Rule: ${issue.rule}`,
    `Risk: ${risk.grade} — ${risk.reason}`,
    'Checks run:',
    ...checks.map(check => `- ${check}`),
  ].join('\n\n');
  return { title, body, head, base, draft: true };
}

export class GitHubClient {
  constructor(
    private readonly config: Pick<Config, 'openPrs' | 'githubToken'>,
    private readonly request: typeof fetch = fetch,
  ) {}

  private async send(url: URL, token: string, data?: ReturnType<typeof payload>): Promise<unknown> {
    const response = await this.request(url, {
      method: data ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: data && JSON.stringify(data),
      redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub pulls: HTTP ${response.status}`);
    return response.json();
  }

  async openDraft(input: DraftRequest) {
    if (!this.config.openPrs) return undefined;
    const token = this.config.githubToken?.trim();
    if (!token) throw new Error('GITHUB_TOKEN required');
    const { owner, repo, head, base } = input;
    if (!/^[\w-]+$/.test(owner) || !/^[\w.-]+$/.test(repo) || repo === '.' || repo === '..') {
      throw new Error('Invalid GitHub repository');
    }
    const url = new URL(`https://api.github.com/repos/${owner}/${repo}/pulls`);
    // A crash after creation but before the ledger write must not open another PR.
    const lookup = new URL(url);
    lookup.search = new URLSearchParams({ head: `${owner}:${head}`, base, state: 'all' }).toString();
    const [existing] = z.array(pull).parse(await this.send(lookup, token));
    const result = existing ?? draft.parse(await this.send(url, token, payload(input)));
    return { number: result.number, url: result.html_url };
  }
}
