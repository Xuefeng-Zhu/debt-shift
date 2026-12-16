import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { OmegaRuntime } from '@future-agi/omega-core';
import type { Config } from '../core/config.js';
import type { openLedger } from '../core/ledger.js';
import type { Issue, Risk } from '../core/risk.js';
import type { SonarClient } from '../sonar/client.js';
import type { Worker } from '../tirion/worker.js';

export interface Job {
  issue: Issue;
  risk: Risk;
  reason: string;
  checks: string[];
  failure?: string;
  work?: { path: string; branch: string; base: string };
  commit?: string;
  usage: unknown[];
}

interface Metrics {
  issues: number;
  gate: string;
  measures: Awaited<ReturnType<SonarClient['measures']>>;
}

export interface Night {
  id: string;
  target: string;
  project: string;
  slots: number;
  attempts: number;
  deadline: number;
  completed: string[];
  issues: Issue[];
  jobs: Job[];
  before?: Metrics;
  after?: Metrics;
  finished?: boolean;
  endedAt?: string;
}

export interface Context {
  config: Config;
  night: Night;
  ledger: ReturnType<typeof openLedger>;
  sonar: SonarClient;
  worker: Worker;
  runtime: OmegaRuntime;
  signal: AbortSignal;
  log: (role: string, message: string) => void;
  save: () => void;
}

export function atomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600, flush: true });
  renameSync(tmp, path);
}

export function readState<T>(path: string): T | undefined {
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
}

export function statePath(id: string) {
  return join('state', id, 'night.json');
}

export async function ask(ctx: Context, role: string, instructions: string, data: unknown) {
  const { runtime, config, signal } = ctx;
  const remaining = ctx.night.finished ? config.tirion.timeoutSeconds * 1000 : ctx.night.deadline - Date.now();
  if (remaining <= 0) throw new Error('Nightly deadline reached');
  const timeout = AbortSignal.timeout(Math.min(remaining, config.tirion.timeoutSeconds * 1000));
  const response = await runtime.run({
    id: role, name: role, instructions, model: config.model, tools: [],
  }, { input: JSON.stringify(data), signal: AbortSignal.any([signal, timeout]) });
  if (typeof response.content !== 'string' || !response.content.trim() || response.decline || response.truncated) {
    throw new Error(`${role} returned no usable answer`);
  }
  return response.content;
}

export async function metrics(sonar: SonarClient, issues: number): Promise<Metrics> {
  const [gate, measures] = await Promise.all([sonar.qualityGate(), sonar.measures()]);
  return { issues, gate, measures };
}
