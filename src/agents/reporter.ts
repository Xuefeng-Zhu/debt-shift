import { join } from 'node:path';
import { ask, atomic, metrics, type Context } from '../workflows/state.js';

export async function refresh(ctx: Context) {
  const issues = await ctx.sonar.openIssues();
  ctx.night.after = await metrics(ctx.sonar, issues.length);
}

export async function report(ctx: Context) {
  const { night, ledger } = ctx;
  const { issues, startedAt } = ledger.snapshot();
  const skipped: Record<string, number> = {};
  for (const entry of Object.values(issues)) {
    if (entry.nightId !== night.id || entry.status !== 'skipped') continue;
    const category = entry.reason ?? 'other';
    skipped[category] = (skipped[category] ?? 0) + 1;
  }
  const jobs = night.jobs.map(({ issue, work, reason, usage, checks, commit }) => ({
    key: issue.key, file: issue.file, rule: issue.rule, branch: work?.branch, commit,
    reason, checks, usage, ...issues[issue.key],
  }));
  const facts = { night: night.id, startedAt, endedAt: new Date().toISOString(),
    before: night.before, after: night.after, jobs, skipped };
  const markdown = !night.finished && Date.now() >= night.deadline
    ? `# Nightly budget exhausted\n\n${JSON.stringify(facts, null, 2)}`
    : await ask(ctx, 'reporter',
    'Write a Markdown morning report and short Slack summary using only these facts. Include before/after metrics, ' +
    'local fixes vs draft PR links, abandoned reasons, skipped categories, time, attempts, token usage and what needs a human.', facts);
  const path = join('reports', `${night.id}-morning-report.md`);
  atomic(path, `${markdown.trim()}\n`);
  ctx.log('reporter', `Wrote ${path}`);
}
