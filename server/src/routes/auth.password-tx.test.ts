import bcrypt from 'bcryptjs';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as passwordHashModule from '../lib/password-hash.js';

const DEFAULT_USER_ID = '11111111-2222-3333-4444-555555555555';

const { state } = vi.hoisted(() => ({
  state: {
    authUserId: '11111111-2222-3333-4444-555555555555',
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
let resetPasswordChangeFailuresFn: () => void;
let dateNowSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeAll(async () => {
  savedEnvironment = { ...process.env };
  Object.assign(process.env, TEST_ENV);
  currentHash = await bcrypt.hash('CurrentPass123!', 4);

  const Fastify = (await import('fastify')).default;
  const { authRoutes, resetPasswordChangeFailures } = await import('./auth.js');
  resetPasswordChangeFailuresFn = resetPasswordChangeFailures;
  app = Fastify({ logger: false });
  app.decorate('jwt', { sign: () => 'signed-test-token' } as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    request.authUser = {
      id: state.authUserId,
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
  resetPasswordChangeFailuresFn();
  state.authUserId = DEFAULT_USER_ID;
  state.users = [
    {
      id: DEFAULT_USER_ID,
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

afterEach(() => {
  dateNowSpy?.mockRestore();
  dateNowSpy = null;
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

describe('POST /api/auth/password rate limiting and lockout', () => {
  const MINUTE_MS = 60 * 1000;

  function setNow(ms: number) {
    if (!dateNowSpy) dateNowSpy = vi.spyOn(Date, 'now');
    dateNowSpy.mockReturnValue(ms);
  }

  it('returns HTTP 429 without invoking verifyPassword after 5 failed currentPassword attempts', async () => {
    const now = Date.now();
    setNow(now);
    const verifySpy = vi.spyOn(passwordHashModule, 'verifyPassword');

    try {
      const statuses: number[] = [];
      for (let i = 1; i <= 12; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/password',
          payload: {
            currentPassword: `WrongPassMarker${String(i).padStart(2, '0')}`,
            newPassword: 'ValidNewPassword99',
          },
        });
        statuses.push(res.statusCode);
        if (i <= 5) {
          expect(res.json()).toMatchObject({ code: 'INVALID_CURRENT_PASSWORD' });
        } else {
          expect(res.json()).toEqual({
            error: 'Zu viele Fehlversuche. Bitte warten Sie 15 Minuten.',
          });
        }
      }

      expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429, 429, 429, 429, 429]);
      // Only the first 5 attempts may reach bcrypt; locked attempts must be rejected before verifyPassword.
      expect(verifySpy).toHaveBeenCalledTimes(5);
    } finally {
      verifySpy.mockRestore();
    }
  });

  it('also locks mustChangePassword accounts after 5 failed attempts and unlocks after 15 minutes', async () => {
    const now = Date.now();
    setNow(now);
    state.users[0].mustChangePassword = true;

    for (let i = 1; i <= 5; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/password',
        payload: {
          currentPassword: `WrongBootstrap${i}`,
          newPassword: 'ValidNewPassword99',
        },
      });
      expect(res.statusCode).toBe(401);
    }

    const lockedRes = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: {
        currentPassword: 'CurrentPass123!',
        newPassword: 'ValidNewPassword99',
      },
    });
    expect(lockedRes.statusCode).toBe(429);

    // Advance past the 15-minute lockout window; legitimate rotation succeeds again.
    setNow(now + 15 * MINUTE_MS);
    const unlockedRes = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: {
        currentPassword: 'CurrentPass123!',
        newPassword: 'ValidNewPassword99',
      },
    });
    expect(unlockedRes.statusCode).toBe(200);
    expect(unlockedRes.json()).toMatchObject({
      success: true,
      user: { mustChangePassword: false },
    });
  });

  it('resets the failure counter after a successful password change within the limit', async () => {
    const now = Date.now();
    setNow(now);

    for (let i = 1; i <= 4; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/password',
        payload: {
          currentPassword: `WrongAttempt${i}`,
          newPassword: 'ValidNewPassword99',
        },
      });
      expect(res.statusCode).toBe(401);
    }

    // 5th request with the valid current password succeeds and clears the failure counter.
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: {
        currentPassword: 'CurrentPass123!',
        newPassword: 'ValidNewPassword99',
      },
    });
    expect(okRes.statusCode).toBe(200);

    // Subsequent wrong attempts start from 1 again instead of immediately returning 429.
    const nextWrongRes = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: {
        currentPassword: 'StillWrongPassword1',
        newPassword: 'AnotherNewPassword99',
      },
    });
    expect(nextWrongRes.statusCode).toBe(401);
  });

  it('isolates password-change lockout per account id', async () => {
    const now = Date.now();
    setNow(now);

    for (let i = 1; i <= 5; i += 1) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/password',
        payload: {
          currentPassword: `WrongUserA${i}`,
          newPassword: 'ValidNewPassword99',
        },
      });
      expect(res.statusCode).toBe(401);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/password',
          payload: { currentPassword: 'WrongUserA6', newPassword: 'ValidNewPassword99' },
        })
      ).statusCode,
    ).toBe(429);

    // A different authenticated user is unaffected.
    state.authUserId = '22222222-3333-4444-5555-666666666666';
    state.users[0].id = state.authUserId;
    const otherUserRes = await app.inject({
      method: 'POST',
      url: '/api/auth/password',
      payload: { currentPassword: 'CurrentPass123!', newPassword: 'ValidNewPassword99' },
    });
    expect(otherUserRes.statusCode).toBe(200);
  });

  it('enforces the route-level @fastify/rate-limit override keyed per authUser.id before verifyPassword', async () => {
    const Fastify = (await import('fastify')).default;
    const { authRoutes } = await import('./auth.js');
    const rateLimitedApp = Fastify({ logger: false });

    let activeUserId = DEFAULT_USER_ID;
    await rateLimitedApp.register(rateLimit, {
      global: true,
      max: 600,
      timeWindow: '60s',
      hook: 'preHandler',
      keyGenerator: (request) =>
        request.authUser ? `user:${request.authUser.id}` : `ip:${request.ip}`,
    });
    rateLimitedApp.decorate('jwt', { sign: () => 'signed-test-token' } as never);
    rateLimitedApp.decorate('authenticate', async (request: FastifyRequest) => {
      request.authUser = {
        id: activeUserId,
        username: 'muster',
        role: 'teacher',
        teacherId: 42,
        mustChangePassword: false,
        sessionVersion: 1,
      };
    });
    rateLimitedApp.decorate('requireAccountAdministrator', async () => {});
    rateLimitedApp.decorate('rateLimitLoginMax', 3);
    rateLimitedApp.decorate('rateLimitLoginWindowSeconds', 300);
    rateLimitedApp.decorateReply(
      'setCookie',
      function (this: FastifyReply, name: string, value: string) {
        this.header('set-cookie', `${name}=${value}`);
        return this;
      },
    );
    rateLimitedApp.decorateReply('clearCookie', function (this: FastifyReply) {
      return this;
    });
    await rateLimitedApp.register(authRoutes, { prefix: '/api/auth' });
    await rateLimitedApp.ready();

    const verifySpy = vi.spyOn(passwordHashModule, 'verifyPassword');
    try {
      // Even with a different remoteAddress on each call, the limiter keys on authUser.id
      // and overrides the global 600 limit with rateLimitLoginMax (3).
      for (let i = 1; i <= 3; i += 1) {
        const res = await rateLimitedApp.inject({
          method: 'POST',
          url: '/api/auth/password',
          remoteAddress: `10.0.0.${i}`,
          payload: {
            currentPassword: `WrongPass${i}`,
            newPassword: 'ValidNewPassword99',
          },
        });
        expect(res.statusCode).toBe(401);
        expect(res.headers['x-ratelimit-limit']).toBe('3');
      }

      // 4th request from yet another IP is rejected by @fastify/rate-limit (429) without calling verifyPassword.
      const rateLimitedRes = await rateLimitedApp.inject({
        method: 'POST',
        url: '/api/auth/password',
        remoteAddress: '10.0.0.99',
        payload: {
          currentPassword: 'WrongPass4',
          newPassword: 'ValidNewPassword99',
        },
      });
      expect(rateLimitedRes.statusCode).toBe(429);
      expect(rateLimitedRes.headers['x-ratelimit-limit']).toBe('3');
      expect(verifySpy).toHaveBeenCalledTimes(3);

      // A different user behind the same shared NAT IP gets their own bucket and succeeds.
      activeUserId = '33333333-4444-5555-6666-777777777777';
      state.users[0].id = activeUserId;
      const otherUserRes = await rateLimitedApp.inject({
        method: 'POST',
        url: '/api/auth/password',
        remoteAddress: '10.0.0.99',
        payload: {
          currentPassword: 'CurrentPass123!',
          newPassword: 'ValidNewPassword99',
        },
      });
      expect(otherUserRes.statusCode).toBe(200);
      expect(otherUserRes.headers['x-ratelimit-limit']).toBe('3');
    } finally {
      verifySpy.mockRestore();
      await rateLimitedApp.close();
    }
  });
});
