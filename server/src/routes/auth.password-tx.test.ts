import bcrypt from 'bcryptjs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as passwordHashModule from '../lib/password-hash.js';

const { state } = vi.hoisted(() => ({
  state: {
    users: [] as Array<Record<string, unknown>>,
    events: [] as string[],
    insideTransaction: false,
    updatedPasswordHash: null as string | null,
  },
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const { getTableName } = await import('drizzle-orm');

  interface MockSelectQuery {
    source: string;
    from(table: unknown): MockSelectQuery;
    where(): MockSelectQuery;
    limit(count: number): Promise<Array<Record<string, unknown>>>;
  }

  const selectQuery: MockSelectQuery = {
    source: '',
    from(table: unknown) {
      this.source = getTableName(table as never);
      return this;
    },
    where() {
      return this;
    },
    limit(count: number) {
      const rows = this.source === 'users' ? state.users : [];
      return Promise.resolve(rows.slice(0, count));
    },
  };

  const makeTx = () => ({
    update(table: unknown) {
      const tableName = getTableName(table as never);
      return {
        set(values: Record<string, unknown>) {
          if (tableName === 'users' && typeof values.passwordHash === 'string') {
            state.updatedPasswordHash = values.passwordHash;
          }
          return {
            where() {
              return Object.assign(Promise.resolve(undefined), {
                returning() {
                  return Promise.resolve([{ sessionVersion: 2 }]);
                },
              });
            },
          };
        },
      };
    },
    insert() {
      return {
        values() {
          return Promise.resolve(undefined);
        },
      };
    },
  });

  return {
    ...actual,
    db: {
      select: () => Object.create(selectQuery),
      async transaction(callback: (tx: unknown) => Promise<unknown>) {
        state.insideTransaction = true;
        state.events.push('tx:start');
        try {
          return await callback(makeTx());
        } finally {
          state.events.push('tx:end');
          state.insideTransaction = false;
        }
      },
    },
  };
});

const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '3000',
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
};

let app: FastifyInstance;
let savedEnvironment: NodeJS.ProcessEnv;
let currentHash: string;

beforeAll(async () => {
  savedEnvironment = { ...process.env };
  Object.assign(process.env, TEST_ENV);
  currentHash = await bcrypt.hash('CurrentPass123!', 4);

  const Fastify = (await import('fastify')).default;
  const { authRoutes } = await import('./auth.js');
  app = Fastify({ logger: false });
  app.decorate('jwt', { sign: () => 'signed-test-token' } as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    request.authUser = {
      id: '11111111-2222-3333-4444-555555555555',
      username: 'muster',
      role: 'teacher',
      teacherId: 42,
      mustChangePassword: false,
      sessionVersion: 1,
    };
  });
  app.decorate('requireAccountAdministrator', async (request: FastifyRequest) => {
    request.authUser = {
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      username: 'admin',
      role: 'admin',
      teacherId: 9_000_000,
      mustChangePassword: false,
      sessionVersion: 1,
    };
  });
  app.decorate('rateLimitLoginMax', 1000);
  app.decorate('rateLimitLoginWindowSeconds', 60);
  app.decorateReply('setCookie', function (this: FastifyReply, name: string, value: string) {
    this.header('set-cookie', `${name}=${value}`);
    return this;
  });
  app.decorateReply('clearCookie', function (this: FastifyReply) {
    return this;
  });

  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app?.close();
  await passwordHashModule.shutdownPasswordHashPool();
  process.env = savedEnvironment;
});

beforeEach(() => {
  state.users = [
    {
      id: '11111111-2222-3333-4444-555555555555',
      username: 'muster',
      passwordHash: currentHash,
      role: 'teacher',
      teacherId: null,
      pupilId: null,
      mustChangePassword: false,
      passwordIssuedAt: new Date(),
      sessionVersion: 1,
      createdAt: new Date(),
    },
  ];
  state.events = [];
  state.insideTransaction = false;
  state.updatedPasswordHash = null;
});

describe('password hashing outside db.transaction', () => {
  it('completes verifyPassword and hashPassword before entering db.transaction in POST /api/auth/password', async () => {
    const origVerify = passwordHashModule.verifyPassword;
    const origHash = passwordHashModule.hashPassword;

    const verifySpy = vi
      .spyOn(passwordHashModule, 'verifyPassword')
      .mockImplementation(async (pw, hash) => {
        expect(state.insideTransaction).toBe(false);
        state.events.push('verify:start');
        const result = await origVerify(pw, hash);
        state.events.push('verify:end');
        return result;
      });
    const hashSpy = vi
      .spyOn(passwordHashModule, 'hashPassword')
      .mockImplementation(async (pw, rounds) => {
        expect(state.insideTransaction).toBe(false);
        state.events.push('hash:start');
        const result = await origHash(pw, rounds);
        state.events.push('hash:end');
        return result;
      });

    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/password',
        payload: {
          currentPassword: 'CurrentPass123!',
          newPassword: 'BrandNewPassword2026!',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(verifySpy).toHaveBeenCalledTimes(2);
      expect(hashSpy).toHaveBeenCalledTimes(1);
      expect(state.updatedPasswordHash).toMatch(/^\$2a\$12\$.{53}$/);
      expect(state.events).toEqual([
        'verify:start',
        'verify:end',
        'verify:start',
        'verify:end',
        'hash:start',
        'hash:end',
        'tx:start',
        'tx:end',
      ]);
    } finally {
      verifySpy.mockRestore();
      hashSpy.mockRestore();
    }
  });

  it('completes hashPassword before entering db.transaction in POST /api/auth/admin/temporary-password', async () => {
    const origHash = passwordHashModule.hashPassword;

    const hashSpy = vi
      .spyOn(passwordHashModule, 'hashPassword')
      .mockImplementation(async (pw, rounds) => {
        expect(state.insideTransaction).toBe(false);
        state.events.push('hash:start');
        const result = await origHash(pw, rounds);
        state.events.push('hash:end');
        return result;
      });

    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/admin/temporary-password',
        payload: { username: 'muster' },
      });

      expect(res.statusCode).toBe(201);
      expect(hashSpy).toHaveBeenCalledTimes(1);
      expect(state.updatedPasswordHash).toMatch(/^\$2a\$12\$.{53}$/);
      expect(state.events).toEqual(['hash:start', 'hash:end', 'tx:start', 'tx:end']);
    } finally {
      hashSpy.mockRestore();
    }
  });
});
