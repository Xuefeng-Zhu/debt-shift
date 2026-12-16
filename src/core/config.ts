import { z } from 'zod';

const text = z.string().trim().min(1);
const flag = z.enum(['0', '1']).default('0').transform(value => value === '1');
const positive = (fallback: number) => z.string().regex(/^[1-9]\d*$/)
  .transform(Number).pipe(z.int().positive()).default(fallback);

const environment = z.object({
  SONAR_TOKEN: z.string().trim().default(''),
  SONAR_PUBLIC_READS: flag,
  SONAR_HOST_URL: z.url({ protocol: /^https$/ }).default('https://sonarqube.us'),
  SONAR_ORGANIZATION: text.default('xuefeng-zhu'),
  SONAR_PROJECT_KEY: text.default('Xuefeng-Zhu_OpenSlot'),
  DEBT_SHIFT_TARGET: text.default('/workspace/work/openslot'),
  DEBT_SHIFT_MODEL: z.enum(['tirion', 'scripted']).default('tirion'),
  DEBT_SHIFT_TIRION_PROFILE: text.default('openai_codex'),
  DEBT_SHIFT_TIRION_MODEL: text.default('gpt-6.3-astra'),
  DEBT_SHIFT_MAX_ISSUES: positive(5),
  DEBT_SHIFT_MAX_ATTEMPTS: positive(2),
  DEBT_SHIFT_MAX_MINUTES: positive(480),
  DEBT_SHIFT_TIMEOUT_SECONDS: positive(600).pipe(z.number().max(2147483)),
  DEBT_SHIFT_MAX_LINES: positive(50),
  DEBT_SHIFT_CHECKS: z.string().transform((value, ctx) => {
    try { return JSON.parse(value) as unknown; }
    catch { ctx.addIssue({ code: 'custom', message: 'Expected JSON command arrays' }); return z.NEVER; }
  }).pipe(z.array(z.array(text).min(1)).min(1)).default([
    ['npx', 'eslint', '{file}'], ['npx', 'tsc', '--noEmit', '-p', '.'],
    ['npx', 'vitest', 'related', '{file}', '--run'],
  ]),
  DEBT_SHIFT_REPO: text.default('Xuefeng-Zhu/OpenSlot'),
  DEBT_SHIFT_BASE: text.default('main'),
  DEBT_SHIFT_SCAN: flag,
  DEBT_SHIFT_OPEN_PRS: flag,
  GITHUB_TOKEN: z.string().trim().optional(),
}).refine(env => env.SONAR_TOKEN || (env.SONAR_PUBLIC_READS && !env.DEBT_SHIFT_SCAN), {
  path: ['SONAR_TOKEN'], message: 'Required unless using public reads without scans',
}).refine(env => !env.DEBT_SHIFT_OPEN_PRS || env.GITHUB_TOKEN, {
  path: ['GITHUB_TOKEN'], message: 'Required for draft PRs',
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const values = environment.parse(env);
  return {
    sonar: {
      host: values.SONAR_HOST_URL, organization: values.SONAR_ORGANIZATION,
      projectKey: values.SONAR_PROJECT_KEY, token: values.SONAR_TOKEN,
    },
    target: values.DEBT_SHIFT_TARGET,
    model: values.DEBT_SHIFT_MODEL,
    tirion: {
      profile: values.DEBT_SHIFT_TIRION_PROFILE, model: values.DEBT_SHIFT_TIRION_MODEL,
      timeoutSeconds: values.DEBT_SHIFT_TIMEOUT_SECONDS,
    },
    maxIssues: values.DEBT_SHIFT_MAX_ISSUES,
    maxAttempts: values.DEBT_SHIFT_MAX_ATTEMPTS,
    maxMinutes: values.DEBT_SHIFT_MAX_MINUTES,
    maxLines: values.DEBT_SHIFT_MAX_LINES,
    checks: values.DEBT_SHIFT_CHECKS,
    repo: values.DEBT_SHIFT_REPO,
    base: values.DEBT_SHIFT_BASE,
    scan: values.DEBT_SHIFT_SCAN,
    openPrs: values.DEBT_SHIFT_OPEN_PRS,
    githubToken: values.GITHUB_TOKEN,
  };
}

export type Config = ReturnType<typeof loadConfig>;
