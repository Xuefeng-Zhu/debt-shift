#!/usr/bin/env node
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';

const args = process.argv.slice(2);
const value = flag => args[args.indexOf(flag) + 1];
const prompt = value('--prompt');
const code = Number(/^exit:(\d+)/.exec(prompt)?.[1] ?? 0);
if (prompt === 'hang') await setTimeout(10000);
const secret = Boolean(process.env.SONAR_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN);
const result = {
  outcome: { status: code || prompt === 'incomplete' ? 'failed' : 'completed' },
  session_id: args.includes('--resume') ? value('--resume') : 'sess_fake',
  final_text: JSON.stringify({ args, cwd: process.cwd(), secret }),
  usage: { turn: { input_tokens: 9, output_tokens: 3, reasoning_output_tokens: null } },
};
process.stdout.write(prompt === 'invalid' ? '{' : JSON.stringify(result));
process.exitCode = code;
