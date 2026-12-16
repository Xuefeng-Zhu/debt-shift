import { join, resolve } from 'node:path';
import {
  AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry, defineWorkflow, inputStep,
  outputStep, tool, toolStep, type AgentWorkflowCheckpoint,
} from '@future-agi/omega-core';
import type { Config } from '../core/config.js';
import { isTerminal, openLedger, readLedger } from '../core/ledger.js';
import { createLogger, localDate } from '../core/log.js';
import { SonarClient } from '../sonar/client.js';
import { createModel } from '../tirion/model.js';
import { createWorker } from '../tirion/worker.js';
import { collect, queue, triage } from '../agents/triage.js';
import { fix, prepare } from '../agents/fixer.js';
import { verify } from '../agents/verifier.js';
import { commit, publish, push } from '../agents/publisher.js';
import { refresh, report } from '../agents/reporter.js';
import { atomic, readState, statePath, type Context, type Job, type Night } from './state.js';

type Step = [string, () => void | Promise<void>];

function stepsFor(ctx: Context): Step[] {
  const { night, ledger } = ctx;
  const steps: Step[] = [
    ['collect', () => collect(ctx)], ['triage', () => triage(ctx)], ['queue', () => queue(ctx)],
  ];
  // Freeze graph dimensions for resume, even if the environment changes overnight.
  for (let slot = 0; slot < night.slots; slot++) {
    function add(name: string, run: (job: Job) => void | Promise<void>) {
      steps.push([`${name}_${slot}`, async () => {
        const job = night.jobs[slot];
        if (!job || isTerminal(ledger.snapshot().issues[job.issue.key]!.status)) return;
        if (Date.now() >= night.deadline) {
          ledger.update(job.issue.key, 'abandoned', { reason: 'Nightly deadline reached' });
          return;
        }
        await run(job);
      }]);
    }
    add('prepare', job => prepare(ctx, job));
    for (let attempt = 1; attempt <= night.attempts; attempt++) {
      add(`fix_${attempt}`, job => fix(ctx, job, attempt));
      add(`verify_${attempt}`, job => verify(ctx, job, attempt));
    }
    add('commit', job => commit(ctx, job));
    add('push', job => push(ctx, job));
    add('publish', job => publish(ctx, job));
  }
  steps.push(['refresh', () => refresh(ctx)], ['report', () => report(ctx)]);
  return steps;
}

async function execute(ctx: Context, tools: ToolRegistry) {
  const { night, runtime, signal, log } = ctx;
  const file = join('state', night.id, 'checkpoint.json');
  const saved = readState<AgentWorkflowCheckpoint>(file);
  if (saved?.phase === 'finished') return;
  const actions = stepsFor(ctx);
  for (const [name, action] of actions) {
    tools.register(tool({ name, description: `Debt Shift ${name}`, inputSchema: {}, execute: async () => {
      signal.throwIfAborted();
      if (!night.completed.includes(name)) {
        await action();
        night.completed.push(name);
        ctx.save();
      }
      return { step: name };
    } }));
  }
  const workflow = defineWorkflow({
    id: 'debt-shift', name: 'Debt Shift', steps: [inputStep(),
      ...actions.map(([name]) => toolStep(name, name, { arguments: {} })), outputStep('final')],
  }).workflow;
  const runner = new AgentWorkflowRunner({
    runtime, agents: [], maxSupersteps: actions.length + 4,
    onEvent(event) {
      if (event.kind === 'workflow.checkpointed') atomic(file, JSON.stringify(event.checkpoint));
      log('omega', event.kind);
    },
  });
  const input = { input: saved?.state.input ?? { night: night.id }, signal };
  const result = saved ? await runner.resume(workflow, input, { checkpoint: saved })
    : await runner.run(workflow, input);
  if (result.status !== 'succeeded') {
    throw new Error(result.steps.findLast(step => step.error)?.error ?? `Night ${result.status}`);
  }
}

export async function runNight(config: Config, mode: 'night' | 'resume' | 'report', signal: AbortSignal) {
  const previous = readLedger('state/ledger.json');
  const last = previous && readState<Night>(statePath(previous.nightId));
  const today = localDate(new Date());
  if (mode !== 'night' && !last) throw new Error('No saved night');
  const id = last && (!last.finished || mode !== 'night') ? last.id : today;
  const ledger = openLedger(id);
  const night: Night = last?.id === id ? last : {
    id, slots: config.maxIssues, attempts: config.maxAttempts, completed: [], issues: [], jobs: [],
    target: resolve(config.target), project: config.sonar.projectKey,
    deadline: Date.parse(ledger.snapshot().startedAt) + config.maxMinutes * 60_000,
  };
  if (night.target !== resolve(config.target) || night.project !== config.sonar.projectKey) {
    throw new Error('Target does not match saved night');
  }
  const save = () => atomic(statePath(id), JSON.stringify(night));
  const log = createLogger(id, 'runs', [config.sonar.token, config.githubToken ?? '']);
  const tools = new ToolRegistry();
  const scripted = () => night.issues.filter(issue => issue.type === 'CODE_SMELL')
    .map(issue => ({ key: issue.key, reason: 'Mechanical cleanup' }));
  const model = createModel(config, { turns: Array.from({ length: 2 }, () => request =>
    request.agent.id === 'triage' ? JSON.stringify(scripted()) : 'Review the selected branches and skipped issues before merging.') });
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(model) });
  const ctx = { config, night, ledger, log, runtime, signal, save,
    sonar: new SonarClient(config.sonar), worker: createWorker(config.tirion) };
  if (mode === 'report') return report(ctx);
  if (night.finished) return;
  save();
  log('night', `${last?.id === id ? 'Resuming' : 'Starting'} ${id}`);
  await execute(ctx, tools);
  night.finished = true;
  save();
  log('night', 'Finished');
}
