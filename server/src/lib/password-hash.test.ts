import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createPasswordHashPool,
  defaultWorkerPoolSize,
  hashPassword,
  PasswordHashQueueFullError,
  resolvePasswordHashWorkerUrl,
  shutdownPasswordHashPool,
  verifyPassword,
} from './password-hash.js';

afterAll(async () => {
  await shutdownPasswordHashPool();
});

describe('defaultWorkerPoolSize', () => {
  it('scales with CPU parallelism and enforces a safe upper bound', () => {
    expect(defaultWorkerPoolSize(0)).toBe(1);
    expect(defaultWorkerPoolSize(1)).toBe(1);
    expect(defaultWorkerPoolSize(2)).toBe(2);
    expect(defaultWorkerPoolSize(3)).toBe(2);
    expect(defaultWorkerPoolSize(4)).toBe(3);
    expect(defaultWorkerPoolSize(8)).toBe(4);
    expect(defaultWorkerPoolSize(64)).toBe(4);
  });
});

describe('resolvePasswordHashWorkerUrl', () => {
  it('resolves .ts worker in src/ and .js worker in dist/', () => {
    const srcUrl = resolvePasswordHashWorkerUrl(
      pathToFileURL('/app/SMILE/server/src/lib/password-hash.ts').href,
    );
    expect(srcUrl.pathname).toMatch(/\/src\/lib\/password-hash-worker\.ts$/);

    const distUrl = resolvePasswordHashWorkerUrl(
      pathToFileURL('/app/SMILE/server/dist/lib/password-hash.js').href,
    );
    expect(distUrl.pathname).toMatch(/\/dist\/lib\/password-hash-worker\.js$/);
  });
});

describe('password-hash worker pool', () => {
  it('hashes and verifies passwords in a worker thread with standard bcryptjs $2a$12$ format', async () => {
    const secret = 'Geheimes-Passwort-2026!';
    const hash = await hashPassword(secret, 12);

    expect(hash).toHaveLength(60);
    expect(hash.startsWith('$2a$12$')).toBe(true);
    expect(bcrypt.getRounds(hash)).toBe(12);
    expect(await verifyPassword(secret, hash)).toBe(true);
    expect(await verifyPassword('falsch-passwort', hash)).toBe(false);
  });

  it('rejects excess requests when the bounded queue is full without leaking plaintext', async () => {
    const pool = createPasswordHashPool({ poolSize: 1, maxQueueSize: 1 });
    const hash = await pool.hash('QueueSeedPass123!', 12);
    const leakedCandidate = 'SuperSecretOverflowPassword99!';

    try {
      const p1 = pool.compare('QueueSeedPass123!', hash);
      const p2 = pool.compare('QueueSeedPass123!', hash);
      const p3 = pool.compare(leakedCandidate, hash);

      await expect(p3).rejects.toBeInstanceOf(PasswordHashQueueFullError);
      try {
        await p3;
      } catch (err) {
        const error = err as PasswordHashQueueFullError;
        expect(error.code).toBe('PASSWORD_HASH_QUEUE_FULL');
        expect(error.statusCode).toBe(503);
        expect(error.message).not.toContain(leakedCandidate);
      }

      expect(await p1).toBe(true);
      expect(await p2).toBe(true);
    } finally {
      await pool.shutdown();
      expect(pool.activeWorkerCount).toBe(0);
    }
  });

  it('restarts a worker gracefully after an unexpected exit and drains queued work', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'smile-pw-worker-'));
    const crashWorkerPath = path.join(tmpDir, 'crash-worker.mjs');
    writeFileSync(
      crashWorkerPath,
      `
import { parentPort } from 'node:worker_threads';
parentPort.on('message', (msg) => {
  if (msg.password === '__CRASH_NOW__') {
    process.exit(1);
  }
  parentPort.postMessage({ id: msg.id, ok: true, result: msg.op === 'hash' ? 'ok-hash' : true });
});
`,
      'utf8',
    );

    const pool = createPasswordHashPool({
      poolSize: 1,
      maxQueueSize: 4,
      workerUrl: pathToFileURL(crashWorkerPath),
    });

    try {
      const crashedTask = pool.compare('__CRASH_NOW__', 'placeholder-hash');
      const queuedTask = pool.hash('ValidNextPassword123', 4);

      await expect(crashedTask).rejects.toThrow(/exited unexpectedly/i);
      try {
        await crashedTask;
      } catch (err) {
        expect((err as Error).message).not.toContain('__CRASH_NOW__');
      }

      // The queued task must be served by a freshly spawned replacement worker.
      expect(await queuedTask).toBe('ok-hash');
      expect(pool.activeWorkerCount).toBe(1);
    } finally {
      await pool.shutdown();
      expect(pool.activeWorkerCount).toBe(0);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps main-thread event-loop delay below 20 ms p99 under concurrent cost-12 hashing', async () => {
    const pool = createPasswordHashPool();
    const hash = await pool.hash('EventLoopTest123!', 12);

    const delay = monitorEventLoopDelay({ resolution: 10 });
    delay.enable();

    try {
      const results = await Promise.all(
        Array.from({ length: 6 }, () => pool.compare('EventLoopTest123!', hash)),
      );
      expect(results).toEqual([true, true, true, true, true, true]);
    } finally {
      delay.disable();
      await pool.shutdown();
    }

    const p99Ms = delay.percentile(99) / 1e6;
    // Windows default timer granularity (~15.6 ms) adds jitter to sub-20 ms histograms.
    expect(p99Ms).toBeLessThan(process.platform === 'win32' ? 60 : 20);
  });
});
