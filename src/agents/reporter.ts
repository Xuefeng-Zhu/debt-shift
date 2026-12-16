import { join } from 'node:path';
import { z } from 'zod';
import { ask, atomic, metrics, type Context, type Night } from '../workflows/state.js';

export async function refresh(ctx: Context) {
  const issues = await ctx.sonar.openIssues();
  ctx.night.after = await metrics(ctx.sonar, issues.length);
}

const turnUsage = z.object({ turn: z.object({
  input_tokens: z.number().nullish(), output_tokens: z.number().nullish(),
}) });

function tokenSummary(usage: unknown[]) {
  const turns = usage.map(value => turnUsage.safeParse(value).data?.turn);
  if (!turns.length || turns.some(turn => turn?.input_tokens == null || turn.output_tokens == null)) return 'unknown';
  const input = turns.reduce((sum, turn) => sum + (turn?.input_tokens ?? 0), 0);
  const output = turns.reduce((sum, turn) => sum + (turn?.output_tokens ?? 0), 0);
  return `${input} in / ${output} out`;
}

function observations({ before, after }: Night) {
  const row = (label: string, start: unknown, end: unknown) => `| ${label} | ${start ?? '—'} | ${end ?? '—'} |`;
  return [
    '## SonarQube Cloud', '', '| Metric | Before | After |', '| --- | ---: | ---: |',
    row('Open and confirmed', before?.issues, after?.issues), row('Quality gate', before?.gate, after?.gate),
    row('Debt (minutes)', before?.measures.debtMinutes, after?.measures.debtMinutes),
    row('Code smells', before?.measures.codeSmells, after?.measures.codeSmells),
    row('Bugs', before?.measures.bugs, after?.measures.bugs),
    row('Vulnerabilities', before?.measures.vulnerabilities, after?.measures.vulnerabilities), '',
    'These are project snapshots. Local commits do not change the analyzed branch.',
  ].join('\n');
}

export function reportFacts({ night, ledger, sonar }: Context) {
  const { issues, startedAt } = ledger.snapshot();
  const skipped = new Map<string, number>();
  for (const entry of Object.values(issues)) {
    if (entry.nightId !== night.id || entry.status !== 'skipped') continue;
    const category = entry.reason ?? 'other';
    skipped.set(category, (skipped.get(category) ?? 0) + 1);
  }
  const jobs = night.jobs.map(({ issue, work, risk, usage, checks, commit }) => {
    const entry = issues[issue.key];
    return {
      key: issue.key, link: sonar.issueUrl(issue.key), file: issue.file, rule: issue.rule,
      risk: risk.grade, branch: work?.branch, commit, checks, tokens: tokenSummary(usage),
      status: entry?.status ?? 'pending', attempts: entry?.attempts ?? 0,
      reason: entry?.reason?.replace(/[\r\n]+/g, ' ').slice(0, 500), pr: entry?.prUrl,
    };
  });
  return { startedAt, jobs, skipped: [...skipped] as [string, number][] };
}

export function renderReport(night: Night, facts: ReturnType<typeof reportFacts>, narrative: string, endedAt: string) {
  const { jobs, skipped, startedAt } = facts;
  const done = jobs.filter(job => job.status === 'done').length;
  const abandoned = jobs.filter(job => job.status === 'abandoned').length;
  const count = skipped.reduce((total, [, n]) => total + n, 0);
  const summary = `${done} fixed, ${abandoned} abandoned, ${count} skipped; ${jobs.filter(job => job.pr).length} draft PRs.`;
  const items = jobs.map(job => [
    `### [${job.key}](${job.link}) — ${job.status}`,
    `\`${job.rule}\` · \`${job.file}\` · ${job.risk} risk`,
    job.reason, job.branch && `Branch: \`${job.branch}\`${job.commit ? ` at \`${job.commit}\`` : ''}`,
    job.pr && `[Draft PR](${job.pr})`,
    `Checks passed: ${job.checks.map(check => `\`${check}\``).join(', ') || 'none'}`,
    `Attempts: ${job.attempts} · Fixer tokens: ${job.tokens}`,
  ].filter(Boolean).join('\n\n'));
  return [
    `# Morning report — ${night.id}`, summary, `Started ${startedAt} · Ended ${endedAt}`,
    observations(night), '## Selected issues', ...items.length ? items : ['None.'], '## Skipped',
    skipped.map(([reason, n]) => `- ${reason}: ${n}`).join('\n') || 'None.',
    '## What needs a human', narrative.trim(), '## Slack', `Debt Shift ${night.id}: ${summary}`,
  ].join('\n\n') + '\n';
}

export async function report(ctx: Context) {
  const { night } = ctx;
  const facts = reportFacts(ctx);
  const endedAt = night.endedAt ?? new Date().toISOString();
  night.endedAt = endedAt;
  let narrative = 'Review local branches, abandoned issues and skipped categories before merging.';
  if (night.finished || Date.now() < night.deadline) {
    try {
      narrative = await ask(ctx, 'reporter',
        'Write a brief morning handoff: what changed and what needs human review. Use only supplied facts. ' +
        'No headings, tools or file edits. Local commits do not resolve issues on the analyzed project.',
        { ...facts, before: night.before, after: night.after });
    } catch {
      ctx.signal.throwIfAborted();
      ctx.log('reporter', 'Model unavailable; using ledger-only handoff');
    }
  }
  const path = join('reports', `${night.id}-morning-report.md`);
  const markdown = renderReport(night, facts, narrative, endedAt);
  const secrets = [ctx.config.sonar.token, ctx.config.githubToken].filter(Boolean);
  atomic(path, secrets.reduce<string>((text, secret) => text.replaceAll(secret!, '[redacted]'), markdown));
  ctx.log('reporter', `Wrote ${path}`);
}
