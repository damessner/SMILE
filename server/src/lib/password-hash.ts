import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import type {
  PasswordHashWorkerRequest,
  PasswordHashWorkerResponse,
} from './password-hash-worker.js';

const MAX_WORKER_POOL_SIZE = 4;
const DEFAULT_MAX_QUEUE_SIZE = 128;

export interface PasswordHashPoolOptions {
  /** Maximum number of concurrent worker threads. Defaults to `defaultWorkerPoolSize()`. */
  poolSize?: number;
  /** Maximum number of queued tasks waiting for a free worker. Defaults to 128. */
  maxQueueSize?: number;
  /** Override the worker script URL (primarily for tests). */
  workerUrl?: URL;
}

interface PendingTask {
  id: number;
  request: PasswordHashWorkerRequest;
  resolve: (value: string | boolean) => void;
  reject: (reason: Error) => void;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  currentTask: PendingTask | null;
  closed: boolean;
}

export class PasswordHashQueueFullError extends Error {
  readonly code = 'PASSWORD_HASH_QUEUE_FULL';
  readonly statusCode = 503;

  constructor() {
    super('Password hashing queue is full');
    this.name = 'PasswordHashQueueFullError';
  }
}

/**
 * Size the worker pool from `os.availableParallelism()` with a safe upper bound
 * so concurrent logins use multiple CPU cores without starving the main event
 * loop or the PostgreSQL connection pool.
 */
export function defaultWorkerPoolSize(parallelism: number = os.availableParallelism()): number {
  if (!Number.isFinite(parallelism) || parallelism <= 1) {
    return 1;
  }
  return Math.min(MAX_WORKER_POOL_SIZE, Math.max(2, Math.floor(parallelism) - 1));
}

/**
 * Resolve the sibling worker script path for both compiled `dist/` execution
 * under `node` (`.js`) and `src/` TypeScript execution under `tsx` / `vitest` (`.ts`).
 */
export function resolvePasswordHashWorkerUrl(baseUrl: string = import.meta.url): URL {
  const basePath = fileURLToPath(baseUrl);
  const ext = path.extname(basePath);
  const workerFilename = ext === '.ts' ? 'password-hash-worker.ts' : 'password-hash-worker.js';
  return pathToFileURL(path.join(path.dirname(basePath), workerFilename));
}

export interface PasswordHashPool {
  hash(password: string, rounds: number): Promise<string>;
  compare(password: string, hash: string): Promise<boolean>;
  shutdown(): Promise<void>;
  readonly activeWorkerCount: number;
  readonly queuedTaskCount: number;
}

function workerExecArgv(): string[] {
  const filtered: string[] = [];
  for (let i = 0; i < process.execArgv.length; i += 1) {
    const arg = process.execArgv[i];
    if (arg === '--input-type') {
      i += 1;
      continue;
    }
    if (arg.startsWith('--input-type=')) {
      continue;
    }
    filtered.push(arg);
  }
  return filtered;
}

class WorkerThreadPasswordHashPool implements PasswordHashPool {
  private readonly poolSize: number;
  private readonly maxQueueSize: number;
  private readonly workerUrl: URL;
  private readonly slots = new Set<WorkerSlot>();
  private readonly queue: PendingTask[] = [];
  private nextTaskId = 1;
  private shuttingDown = false;

  constructor(options: PasswordHashPoolOptions = {}) {
    this.poolSize = Math.max(1, Math.floor(options.poolSize ?? defaultWorkerPoolSize()));
    this.maxQueueSize = Math.max(0, Math.floor(options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE));
    this.workerUrl = options.workerUrl ?? resolvePasswordHashWorkerUrl();
  }

  get activeWorkerCount(): number {
    return this.slots.size;
  }

  get queuedTaskCount(): number {
    return this.queue.length;
  }

  async hash(password: string, rounds: number): Promise<string> {
    const result = await this.enqueue({ id: 0, op: 'hash', password, rounds });
    if (typeof result !== 'string') {
      throw new Error('Password hash worker returned an invalid hash result');
    }
    return result;
  }

  async compare(password: string, hash: string): Promise<boolean> {
    const result = await this.enqueue({ id: 0, op: 'compare', password, hash });
    if (typeof result !== 'boolean') {
      throw new Error('Password hash worker returned an invalid compare result');
    }
    return result;
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;

    const shutdownError = new Error('Password hash worker pool is shutting down');
    while (this.queue.length > 0) {
      const queued = this.queue.shift();
      queued?.reject(shutdownError);
    }

    const slotsToTerminate = Array.from(this.slots);
    this.slots.clear();

    await Promise.all(
      slotsToTerminate.map(async (slot) => {
        slot.closed = true;
        if (slot.currentTask) {
          const task = slot.currentTask;
          slot.currentTask = null;
          task.reject(shutdownError);
        }
        try {
          await slot.worker.terminate();
        } catch {
          // Worker may have already exited.
        }
      }),
    );

    // Allow lazy re-initialization if the singleton is used again after shutdown (e.g. in tests).
    this.shuttingDown = false;
  }

  private enqueue(template: PasswordHashWorkerRequest): Promise<string | boolean> {
    if (this.shuttingDown) {
      return Promise.reject(new Error('Password hash worker pool is shutting down'));
    }

    return new Promise<string | boolean>((resolve, reject) => {
      const id = this.nextTaskId++;
      const request: PasswordHashWorkerRequest = { ...template, id };
      const task: PendingTask = { id, request, resolve, reject };

      const idleSlot = this.findIdleSlot();
      if (idleSlot) {
        this.assignTask(idleSlot, task);
        return;
      }

      if (this.slots.size < this.poolSize) {
        const slot = this.spawnWorker();
        this.assignTask(slot, task);
        return;
      }

      if (this.queue.length >= this.maxQueueSize) {
        reject(new PasswordHashQueueFullError());
        return;
      }

      this.queue.push(task);
    });
  }

  private findIdleSlot(): WorkerSlot | null {
    for (const slot of this.slots) {
      if (!slot.busy && !slot.closed) {
        return slot;
      }
    }
    return null;
  }

  private spawnWorker(): WorkerSlot {
    const worker = new Worker(this.workerUrl, { execArgv: workerExecArgv() });
    // Idle workers must not keep Node.js or vitest alive on their own.
    worker.unref();

    const slot: WorkerSlot = {
      worker,
      busy: false,
      currentTask: null,
      closed: false,
    };

    worker.on('message', (response: PasswordHashWorkerResponse) => {
      if (slot.closed) return;
      const task = slot.currentTask;
      if (!task || response.id !== task.id) return;

      slot.currentTask = null;
      slot.busy = false;
      worker.unref();

      if (response.ok) {
        task.resolve(response.result);
      } else {
        task.reject(new Error(response.errorMessage || 'Password hashing operation failed'));
      }

      this.drainQueue(slot);
    });

    const handleWorkerFailure = (reasonMessage: string) => {
      if (slot.closed) return;
      slot.closed = true;
      this.slots.delete(slot);

      const failedTask = slot.currentTask;
      slot.currentTask = null;
      slot.busy = false;

      if (failedTask) {
        failedTask.reject(new Error(reasonMessage));
      }

      // Gracefully replace the dead worker if queued work is waiting.
      if (!this.shuttingDown && this.queue.length > 0 && this.slots.size < this.poolSize) {
        const nextTask = this.queue.shift();
        if (nextTask) {
          const replacement = this.spawnWorker();
          this.assignTask(replacement, nextTask);
        }
      }
    };

    worker.on('error', () => {
      handleWorkerFailure('Password hash worker failed unexpectedly');
    });

    worker.on('exit', (code) => {
      handleWorkerFailure(
        code === 0
          ? 'Password hash worker exited unexpectedly'
          : `Password hash worker exited unexpectedly with code ${code}`,
      );
    });

    this.slots.add(slot);
    return slot;
  }

  private assignTask(slot: WorkerSlot, task: PendingTask): void {
    slot.busy = true;
    slot.currentTask = task;
    // Keep the event loop alive while an active hashing task is in flight.
    slot.worker.ref();
    slot.worker.postMessage(task.request);
  }

  private drainQueue(slot: WorkerSlot): void {
    if (this.shuttingDown || slot.closed || slot.busy) return;
    const nextTask = this.queue.shift();
    if (nextTask) {
      this.assignTask(slot, nextTask);
    }
  }
}

export function createPasswordHashPool(options?: PasswordHashPoolOptions): PasswordHashPool {
  return new WorkerThreadPasswordHashPool(options);
}

let defaultPool: PasswordHashPool | null = null;

function getDefaultPool(): PasswordHashPool {
  if (!defaultPool) {
    defaultPool = createPasswordHashPool();
  }
  return defaultPool;
}

export async function hashPassword(password: string, rounds: number): Promise<string> {
  return getDefaultPool().hash(password, rounds);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return getDefaultPool().compare(password, hash);
}

export async function shutdownPasswordHashPool(): Promise<void> {
  if (!defaultPool) return;
  const pool = defaultPool;
  defaultPool = null;
  await pool.shutdown();
}
