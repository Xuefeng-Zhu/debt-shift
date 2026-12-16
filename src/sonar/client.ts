import { z } from 'zod';
import type { Config } from '../core/config.js';
import type { Issue } from '../core/risk.js';

const name = z.string().min(1);
const line = z.int().positive();
const rawIssue = z.object({
  key: name, rule: name, type: name, severity: name, message: z.string(), component: name,
  line: line.optional(),
  textRange: z.object({ startLine: line, endLine: line }).optional(),
});
const searchPage = z.object({
  paging: z.object({ pageIndex: z.int().positive(), pageSize: z.int().positive(), total: z.int().nonnegative() }),
  issues: z.array(rawIssue),
});
const metrics = ['sqale_index', 'code_smells', 'bugs', 'vulnerabilities'] as const;
const measures = z.object({
  component: z.object({
    measures: z.array(z.object({
      metric: z.enum(metrics), value: z.string().regex(/^\d+$/).transform(Number).pipe(z.int()),
    })),
  }),
});
const gate = z.object({ projectStatus: z.object({ status: name }) });

function normalize(raw: z.infer<typeof rawIssue>, projectKey: string): Issue {
  const prefix = `${projectKey}:`;
  const file = raw.component.startsWith(prefix) ? raw.component.slice(prefix.length) : '';
  return {
    key: raw.key, rule: raw.rule, type: raw.type, severity: raw.severity, message: raw.message,
    file, line: raw.textRange?.startLine ?? raw.line, endLine: raw.textRange?.endLine,
  };
}

export class SonarClient {
  constructor(
    private readonly config: Config['sonar'],
    private readonly request: typeof fetch = fetch,
  ) {}

  private async get<T>(endpoint: string, params: Record<string, string>, schema: z.ZodType<T>) {
    const url = new URL(`/api/${endpoint}`, this.config.host);
    url.search = new URLSearchParams(params).toString();
    const response = await this.request(url, {
      headers: this.config.token ? { Authorization: `Bearer ${this.config.token}` } : {},
      redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Sonar ${endpoint}: HTTP ${response.status}`);
    const body = await response.json().catch(() => { throw new Error(`Sonar ${endpoint}: invalid JSON`); });
    const result = schema.safeParse(body);
    if (!result.success) throw new Error(`Sonar ${endpoint}: unexpected response`);
    return result.data;
  }

  async openIssues(branch?: string): Promise<Issue[]> {
    const { projectKey, organization } = this.config;
    const issues = new Map<string, Issue>();
    for (let page = 1; ; page++) {
      const result = await this.get('issues/search', {
        componentKeys: projectKey, organization, issueStatuses: 'OPEN,CONFIRMED',
        p: String(page), ps: '500', ...(branch && { branch }),
      }, searchPage);
      const { pageIndex, pageSize, total } = result.paging;
      if (pageIndex !== page || (!result.issues.length && total > issues.size)) {
        throw new Error('Sonar issues/search: inconsistent pagination');
      }
      for (const issue of result.issues) issues.set(issue.key, normalize(issue, projectKey));
      if (page * pageSize >= total) return [...issues.values()];
    }
  }

  async measures(branch?: string) {
    const result = await this.get('measures/component', {
      component: this.config.projectKey, metricKeys: metrics.join(','), ...(branch && { branch }),
    }, measures);
    const values = new Map(result.component.measures.map(({ metric, value }) => [metric, value]));
    return {
      debtMinutes: values.get('sqale_index'), codeSmells: values.get('code_smells'),
      bugs: values.get('bugs'), vulnerabilities: values.get('vulnerabilities'),
    };
  }

  async qualityGate(branch?: string) {
    const result = await this.get('qualitygates/project_status', {
      projectKey: this.config.projectKey, ...(branch && { branch }),
    }, gate);
    return result.projectStatus.status;
  }

  issueUrl(key: string) {
    const url = new URL('/project/issues', this.config.host);
    url.search = new URLSearchParams({ id: this.config.projectKey, open: key }).toString();
    return url.toString();
  }
}
