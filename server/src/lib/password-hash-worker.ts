import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

export type PasswordHashWorkerRequest =
  | { id: number; op: 'hash'; password: string; rounds: number }
  | { id: number; op: 'compare'; password: string; hash: string };

export type PasswordHashWorkerResponse =
  | { id: number; ok: true; result: string | boolean }
  | { id: number; ok: false; errorMessage: string };

if (!parentPort) {
  throw new Error('password-hash-worker must be executed inside a worker thread.');
}

const port = parentPort;

port.on('message', async (message: PasswordHashWorkerRequest) => {
  try {
    if (message.op === 'hash') {
      const result = await bcrypt.hash(message.password, message.rounds);
      const response: PasswordHashWorkerResponse = { id: message.id, ok: true, result };
      port.postMessage(response);
      return;
    }

    if (message.op === 'compare') {
      const result = await bcrypt.compare(message.password, message.hash);
      const response: PasswordHashWorkerResponse = { id: message.id, ok: true, result };
      port.postMessage(response);
      return;
    }

    const response: PasswordHashWorkerResponse = {
      id: (message as { id?: number }).id ?? -1,
      ok: false,
      errorMessage: 'Unsupported password hashing operation',
    };
    port.postMessage(response);
  } catch {
    // Never forward bcryptjs internals or input strings out of the worker.
    const response: PasswordHashWorkerResponse = {
      id: message.id,
      ok: false,
      errorMessage: 'Password hashing operation failed',
    };
    port.postMessage(response);
  }
});
