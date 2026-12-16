import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

type Command = 'git' | 'tirion';

function executable(path: string): string | undefined {
  try {
    if (statSync(dirname(path)).mode & 0o022) return;
    const file = realpathSync(path);
    const info = statSync(file);
    if (!info.isFile() || (info.mode & 0o022) || (statSync(dirname(file)).mode & 0o022)) return;
    accessSync(file, constants.X_OK);
    return file;
  } catch {
    return undefined;
  }
}

export function resolveExecutable(command: Command, env: NodeJS.ProcessEnv = process.env): string {
  const key = command === 'git' ? 'DEBT_SHIFT_GIT_BIN' : 'DEBT_SHIFT_TIRION_BIN';
  const override = env[key];
  if (override !== undefined) {
    const file = isAbsolute(override) && executable(override);
    if (!file) throw new Error(`${key} must be an absolute path to a trusted executable`);
    return file;
  }

  // Never let an empty or relative PATH entry select a program in a checkout.
  for (const dir of env.PATH?.split(delimiter) ?? []) {
    if (!isAbsolute(dir)) continue;
    const file = executable(join(dir, command));
    if (file) return file;
  }
  throw new Error(`Cannot find a trusted ${command} executable; set ${key}`);
}
