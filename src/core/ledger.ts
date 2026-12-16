import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const status = z.enum(['queued', 'fixing', 'verifying', 'publishing', 'done', 'abandoned', 'skipped']);
const entry = z.object({
  nightId: z.iso.date(),
  status,
  attempts: z.int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  sessionId: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
  prUrl: z.url().optional(),
});
const ledger = z.object({
  nightId: z.iso.date(),
  startedAt: z.iso.datetime(),
  issues: z.record(z.string().min(1), entry),
});
export type Ledger = z.infer<typeof ledger>;
export type Entry = z.infer<typeof entry>;
type Status = Entry['status'];

const next: Record<Status, Status[]> = {
  queued: ['fixing', 'skipped', 'abandoned'],
  fixing: ['verifying', 'abandoned'],
  verifying: ['fixing', 'publishing', 'done', 'abandoned'],
  publishing: ['done', 'abandoned'],
  done: [], abandoned: [], skipped: [],
};

export function isTerminal(value: Status) {
  return next[value].length === 0;
}

export function readLedger(path: string): Ledger | undefined {
  try {
    return ledger.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

// One writer per state directory. A crash before rename leaves the previous snapshot intact.
export function openLedger(nightId: string, directory = 'state', now = () => new Date()) {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, 'ledger.json');
  function save(snapshot: Ledger) {
    const validated = ledger.parse(snapshot);
    const temp = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify(validated, null, 2), { mode: 0o600, flush: true });
    renameSync(temp, path);
    return validated;
  }

  const previous = readLedger(path);
  let current = previous?.nightId === nightId ? previous : save({
    nightId, startedAt: now().toISOString(), issues: previous?.issues ?? {},
  });

  function update(key: string, target: Status, details: Pick<Entry, 'reason' | 'sessionId' | 'prUrl'> = {}, retry = false) {
    if (!key || key in Object.prototype) throw new Error('Invalid issue key');
    const old = current.issues[key];
    if (old && isTerminal(old.status)) return;
    const allowed = old ? next[old.status].includes(target) || old.status === target
      : target === 'queued' || target === 'skipped';
    if (!allowed) throw new Error(`Invalid transition: ${old?.status} -> ${target}`);
    const timestamp = now().toISOString();
    const attempt = target === 'fixing' && (retry || old?.status !== 'fixing');
    const updated: Entry = {
      ...old, ...details, nightId, status: target,
      attempts: (old?.attempts ?? 0) + Number(attempt),
      createdAt: old?.createdAt ?? timestamp, updatedAt: timestamp,
    };
    current = save({ ...current, issues: { ...current.issues, [key]: updated } });
  }

  return { snapshot: () => structuredClone(current), update };
}
