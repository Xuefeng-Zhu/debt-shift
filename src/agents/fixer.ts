import { existsSync, symlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { ensureWorktree, head } from '../git/worktree.js';
import { fixPrompt } from '../tirion/worker.js';
import type { Context, Job } from '../workflows/state.js';

export function fail(ctx: Context, job: Job, reason: string, retry = true) {
  const key = job.issue.key;
  const entry = ctx.ledger.snapshot().issues[key]!;
  job.failure = reason.slice(-4000);
  const again = retry && entry.attempts < ctx.night.attempts && Date.now() < ctx.night.deadline;
  ctx.ledger.update(key, again ? 'fixing' : 'abandoned', { reason: job.failure }, again);
  ctx.log('fixer', `${key} ${again ? 'retry' : 'abandoned'}: ${job.failure}`);
}

export function prepare(ctx: Context, job: Job) {
  const work = ensureWorktree(ctx.config.target, resolve('state/worktrees'), job.issue);
  const dependencies = resolve(ctx.config.target, 'node_modules');
  const link = resolve(work.path, 'node_modules');
  if (existsSync(dependencies) && !existsSync(link)) symlinkSync(dependencies, link, 'dir');
  job.work = { ...work, base: head(work.path) };
}

export async function fix(ctx: Context, job: Job, attempt: number) {
  const { ledger, worker, signal, log } = ctx;
  const key = job.issue.key;
  const entry = ledger.snapshot().issues[key]!;
  if (entry.status === 'queued') ledger.update(key, 'fixing');
  const active = ledger.snapshot().issues[key]!;
  if (active.status !== 'fixing' || active.attempts !== attempt) return;
  log('fixer', `${key} attempt ${attempt}`);
  const timeout = AbortSignal.timeout(Math.max(1, Math.min(2147483647, ctx.night.deadline - Date.now())));
  const result = await worker({
    prompt: fixPrompt(job.issue, job.failure ?? (attempt > 1 ? active.reason : undefined)),
    cwd: job.work!.path, mode: 'build', signal: AbortSignal.any([signal, timeout]), sessionId: active.sessionId,
    onSession: sessionId => ledger.update(key, 'fixing', { sessionId }),
  }).catch(error => {
    if (!timeout.aborted) throw error;
    return undefined;
  });
  signal.throwIfAborted();
  if (!result) return fail(ctx, job, 'Nightly deadline reached', false);
  job.usage.push(result.usage);
  if (result.sessionId) ledger.update(key, 'fixing', { sessionId: result.sessionId });
  if (result.status === 'ok') {
    ledger.update(key, 'verifying');
  } else {
    fail(ctx, job, result.error ?? `Tirion ${result.status}`, result.status === 'retry');
  }
}
