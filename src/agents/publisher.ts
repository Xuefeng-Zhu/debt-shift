import { assertBranch, commitFix, head, pushBranch } from '../git/worktree.js';
import { GitHubClient } from '../github/client.js';
import type { Context, Job } from '../workflows/state.js';
import { checkDiff } from './verifier.js';

export function commit(ctx: Context, job: Job) {
  const { issue, work } = job;
  if (!work || ctx.ledger.snapshot().issues[issue.key]?.status !== 'publishing') return;
  assertBranch(work.path, work.branch);
  const current = head(work.path);
  // The process can die between git commit and the Omega checkpoint.
  if (current === work.base) {
    checkDiff(ctx, job);
    job.commit = commitFix(work.path, issue.file, `fix: ${issue.rule} in ${issue.file} (${issue.key})`);
  } else {
    job.commit = current;
  }
  ctx.log('publisher', `${issue.key} local commit ${job.commit}`);
}

export function push(ctx: Context, job: Job) {
  if (!ctx.config.openPrs || !job.commit) return;
  const { path, branch } = job.work!;
  if (head(path) !== job.commit) throw new Error('Commit changed after verification');
  pushBranch(path, branch);
}

export async function publish(ctx: Context, job: Job) {
  if (!job.commit) return;
  const { config, sonar, ledger } = ctx;
  const [owner, repo] = config.repo.split('/');
  const pr = await new GitHubClient(config).openDraft({
    owner: owner!, repo: repo!, base: config.base, head: job.work!.branch,
    issue: job.issue, issueUrl: sonar.issueUrl(job.issue.key), risk: job.risk, checks: job.checks,
  });
  ledger.update(job.issue.key, 'done', { prUrl: pr?.url, reason: job.reason });
  ctx.log('publisher', `${job.issue.key} done: ${pr?.url ?? job.work!.branch}`);
}
