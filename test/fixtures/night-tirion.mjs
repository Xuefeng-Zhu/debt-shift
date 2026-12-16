#!/usr/bin/env node
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import process from 'node:process';

const args = process.argv.slice(2);
const prompt = args[args.indexOf('--prompt') + 1];
const { file } = JSON.parse(prompt.split('\n').at(-1));
const root = process.env.TEST_NIGHT;
const resumed = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : 'new';
appendFileSync(`${root}/workers.log`, `${file} ${resumed}\n`);
if (file === 'two.ts' && !existsSync(`${root}/interrupted`)) {
  process.stderr.write('tirion: session sess_abcdef\n');
  writeFileSync(`${root}/interrupted`, 'started');
  const parent = process.ppid;
  while (process.ppid === parent) await setTimeout(50);
  process.exit(1);
}
writeFileSync(file, 'fixed\n');
process.stdout.write(JSON.stringify({ outcome: { status: 'completed' }, session_id: 'sess_abcdef', usage: {} }));
