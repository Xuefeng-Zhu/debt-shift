import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertBranch, head, verifyDiff } from '../git/worktree.js';
import type { Context, Job } from '../workflows/state.js';
import { fail } from './fixer.js';

const execute = promisify(execFile);

export function checkDiff(ctx: Context, job: Job) {
  const work = job.work!;
  assertBranch(work.path, work.branch);
  if (head(work.path) !== work.base) throw new Error('Unexpected worker commit');
  return verifyDiff(work.path, [job.issue.file], ctx.config.maxLines);
}

async function command(ctx: Context, job: Job, args: string[], scan = false) {
  const env = { ...process.env, CI: 'true', GITHUB_TOKEN: undefined, GH_TOKEN: undefined,
    SONAR_TOKEN: scan ? ctx.config.sonar.token : undefined };
  const label = args.join(' ');
  ctx.log('verifier', `${job.issue.key} ${label}`);
  try {
    await execute(args[0]!, args.slice(1), {
      cwd: job.work!.path, env, signal: ctx.signal, timeout: ctx.config.tirion.timeoutSeconds * 1000,
      killSignal: 'SIGKILL', maxBuffer: 2 * 1024 * 1024,
    });
    job.checks.push(label);
  } catch (error) {
    ctx.signal.throwIfAborted();
    const detail = error as { stdout?: string; stderr?: string };
    const message = `${label} failed: ${detail.stdout ?? ''} ${detail.stderr ?? ''}`;
    const token = ctx.config.sonar.token;
    throw new Error(token ? message.replaceAll(token, '[redacted]') : message, { cause: error });
  }
}

async function scan(ctx: Context, job: Job) {
  const { branch } = job.work!;
  const { host, projectKey, organization } = ctx.config.sonar;
  await command(ctx, job, ['npx', '@sonar/scan', `-Dsonar.branch.name=${branch}`,
    `-Dsonar.host.url=${host}`, `-Dsonar.projectKey=${projectKey}`,
    `-Dsonar.organization=${organization}`, '-Dsonar.qualitygate.wait=true'], true);
  const existing = new Set(ctx.night.issues.map(issue => issue.key));
  const remaining = await ctx.sonar.openIssues(branch);
  if (remaining.some(issue => issue.key === job.issue.key || !existing.has(issue.key))) {
    throw new Error('Issue remains or branch introduces new issues');
  }
}

export async function verify(ctx: Context, job: Job, attempt: number) {
  const entry = ctx.ledger.snapshot().issues[job.issue.key]!;
  if (entry.status !== 'verifying' || entry.attempts !== attempt) return;
  try {
    checkDiff(ctx, job);
    for (const args of ctx.config.checks.slice(job.checks.length)) {
      await command(ctx, job, args.map(arg => arg === '{file}' ? job.issue.file : arg));
      ctx.save();
    }
    if (ctx.config.scan) await scan(ctx, job);
    checkDiff(ctx, job);
  } catch (error) {
    ctx.signal.throwIfAborted();
    job.checks = [];
    fail(ctx, job, error instanceof Error ? error.message : 'Verification failed');
    return;
  }
  ctx.ledger.update(job.issue.key, 'publishing');
}
