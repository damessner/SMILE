#!/usr/bin/env node
/**
 * Native git hook installer.
 *
 * Configures `git config core.hooksPath .githooks` on developer workstations
 * during `npm install` (via `prepare`) or when invoked via `npm run hooks:install`.
 *
 * Skips cleanly (exit 0, no git mutations) in production, CI, LXC deployments
 * (`/opt/smile` present), or non-git release directories.
 */
import { chmodSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function shouldSkipHookInstall(
  rootDir = defaultRoot,
  env = process.env,
  existsFn = existsSync,
) {
  if (env.NODE_ENV === 'production') {
    return { skip: true, reason: 'NODE_ENV=production' };
  }
  if (env.CI === 'true') {
    return { skip: true, reason: 'CI=true' };
  }
  if (existsFn('/opt/smile')) {
    return { skip: true, reason: 'production host (/opt/smile present)' };
  }
  if (!existsFn(join(rootDir, '.git'))) {
    return { skip: true, reason: 'not a git repository' };
  }
  return { skip: false, reason: null };
}

export function installHooks({
  rootDir = defaultRoot,
  env = process.env,
  existsFn = existsSync,
  execFn = execFileSync,
  chmodFn = chmodSync,
} = {}) {
  const skipCheck = shouldSkipHookInstall(rootDir, env, existsFn);
  if (skipCheck.skip) {
    return { installed: false, skipped: true, reason: skipCheck.reason };
  }

  const hookFile = join(rootDir, '.githooks', 'pre-commit');
  if (existsFn(hookFile) && process.platform !== 'win32') {
    try {
      chmodFn(hookFile, 0o755);
    } catch {
      // Non-fatal on filesystems that disallow chmod
    }
  }

  execFn('git', ['config', 'core.hooksPath', '.githooks'], {
    cwd: rootDir,
    stdio: 'pipe',
  });

  return { installed: true, skipped: false, reason: null };
}

const isDirectRun =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  try {
    const result = installHooks();
    if (result.skipped) {
      console.log(`[hooks:install] skipped (${result.reason})`);
    } else {
      console.log('[hooks:install] configured git core.hooksPath -> .githooks');
    }
    process.exit(0);
  } catch (err) {
    console.error(`[hooks:install] failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
