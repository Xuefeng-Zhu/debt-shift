import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const pad = (n: number) => String(n).padStart(2, '0');

export function localDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function createLogger(nightId: string, directory = 'runs', secrets: string[] = []) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nightId)) throw new Error('Invalid night id');
  mkdirSync(directory, { recursive: true });
  const base = join(directory, `${nightId}-night`);
  function sanitize(input: string) {
    let result = input;
    for (const secret of secrets) {
      if (secret) result = result.replaceAll(secret, '[redacted]');
    }
    return result.replace(/[\r\n]+/g, ' ');
  }
  return (source: string, text: string, now = new Date()) => {
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join(':');
    const role = sanitize(source);
    const message = sanitize(text);
    const event = { timestamp: now.toISOString(), role, message };
    appendFileSync(`${base}.log`, `${time} ${role} ${message}\n`);
    appendFileSync(`${base}.jsonl`, `${JSON.stringify(event)}\n`);
  };
}
