import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { SQL } from 'drizzle-orm';
import bcrypt from 'bcryptjs';

const { logoutMockState, closeUserWebSocketsMock, invalidateSessionStateCacheSpy } = vi.hoisted(
  () => ({
    logoutMockState: {
      active: false,
      users: new Map<string, { id: string; sessionVersion: number }>(),
      updateCalls: 0,
    },
    closeUserWebSocketsMock: vi.fn(),
    invalidateSessionStateCacheSpy: vi.fn(),
  }),
);

vi.mock('../lib/session.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/session.js')>();
  return {
    ...actual,
    invalidateSessionStateCache: (userId: string) => {
      invalidateSessionStateCacheSpy(userId);
      actual.invalidateSessionStateCache(userId);
    },
  };
});
import {
  assertPasswordCurrent,
  buildAuthenticate,
  buildRequireAccountAdministrator,
  buildRequireRole,
  clearUserMustChangePassword,
  isUserForcedToChangePassword,
  markUserMustChangePassword,
} from '../lib/guards.js';
import * as guardModule from '../lib/guards.js';
import type { AuthUser } from '../lib/guards.js';

const { mockState, emailMocks, wsMocks } = vi.hoisted(() => ({
  mockState: {
    users: [] as Array<Record<string, any>>,
    teachers: [] as Array<Record<string, any>>,
    notification_preferences: [] as Array<Record<string, any>>,
    password_resets: [] as Array<Record<string, any>>,
    audit_logs: [] as Array<Record<string, any>>,
  },
  emailMocks: {
    smtpConfigured: true,
    sentMails: [] as Array<{ to: string[]; subject: string; text: string; html: string }>,
  },
  wsMocks: {
    closeUserWebSockets: vi.fn(),
  },
}));

vi.mock('../lib/email.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/email.js')>();
  return {
    ...actual,
    isSmtpConfigured: () => emailMocks.smtpConfigured,
    sendMail: vi.fn(async (mail: { to: string[]; subject: string; text: string; html: string }) => {
      if (!emailMocks.smtpConfigured || mail.to.length === 0) return false;
      emailMocks.sentMails.push(mail);
      return true;
    }),
  };
});

vi.mock('../ws/live-sync.js', () => ({
  closeUserWebSockets: (...args: unknown[]) => {
    closeUserWebSocketsMock(...args);
    return wsMocks.closeUserWebSockets(...args);
  },
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const { getTableName } = await import('drizzle-orm');
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();

  function flattenSqlChunks(expr: any, out: Array<{ col?: string; val?: unknown; raw?: string }> = []) {
    if (!expr) return out;
    if (Array.isArray(expr.queryChunks)) {
      for (const chunk of expr.queryChunks) {
        if (!chunk) continue;
        if (Array.isArray(chunk.queryChunks)) {
          flattenSqlChunks(chunk, out);
        } else if (typeof chunk === 'object' && 'name' in chunk && 'table' in chunk) {
          out.push({ col: String(chunk.name) });
        } else if (typeof chunk === 'object' && 'value' in chunk) {
          if (Array.isArray(chunk.value)) {
            out.push({ raw: chunk.value.join('') });
          } else {
            out.push({ val: chunk.value });
          }
        } else if (typeof chunk === 'string' || typeof chunk === 'number' || chunk instanceof Date) {
          out.push({ val: chunk });
        }
      }
    }
    return out;
  }

  function matchRows(tableName: string, whereExpr: any): Array<Record<string, any>> {
    const rows = (mockState as Record<string, Array<Record<string, any>>>)[tableName] ?? [];
    if (!whereExpr) return [...rows];
    const chunks = flattenSqlChunks(whereExpr);
    const cols = chunks.filter((c) => c.col !== undefined).map((c) => c.col!);
    const vals = chunks.filter((c) => c.val !== undefined).map((c) => c.val);

    return rows.filter((row) => {
      if (tableName === 'users') {
        if (cols.includes('email') && cols.includes('id')) {
          const emailVal = String(vals[0]).toLowerCase();
          const excludeId = vals[1];
          return typeof row.email === 'string' && row.email.toLowerCase() === emailVal && row.id !== excludeId;
        }
        if (cols.includes('username')) return row.username === vals[0];
        if (cols.includes('email')) return typeof row.email === 'string' && row.email.toLowerCase() === String(vals[0]).toLowerCase();
        if (cols.includes('id')) return row.id === vals[0];
      }
      if (tableName === 'teachers') {
        if (cols.includes('id')) return row.id === vals[0];
      }
      if (tableName === 'notification_preferences') {
        if (cols.includes('email')) return typeof row.email === 'string' && row.email.toLowerCase() === String(vals[0]).toLowerCase();
        if (cols.includes('user_id')) return row.userId === vals[0];
      }
      if (tableName === 'password_resets') {
        if (cols.includes('token_hash')) {
          const hashVal = vals.find((v) => typeof v === 'string');
          const nowVal = vals.find((v) => v instanceof Date) as Date | undefined;
          if (row.tokenHash !== hashVal) return false;
          if (row.completedAt !== null && row.completedAt !== undefined) return false;
          if (nowVal && (!(row.expiresAt instanceof Date) || row.expiresAt.getTime() <= nowVal.getTime())) {
            return false;
          }
          return true;
        }
        if (cols.includes('user_id')) {
          return row.userId === vals[0] && (row.completedAt === null || row.completedAt === undefined);
        }
      }
      return true;
    });
  }

  const dbMock: any = {
    select(projection?: Record<string, any>) {
      let tableName = '';
      let whereExpr: any = null;
      const joins: string[] = [];
      const resolveRows = () => {
        const base = matchRows(tableName, whereExpr);
        if (tableName === 'users' && joins.length > 0 && projection) {
          return base.map((u) => {
            const teacher = mockState.teachers.find((t) => t.id === u.teacherId);
            const pref = mockState.notification_preferences.find((p) => p.userId === u.id);
            return {
              ...u,
              teacherShort: teacher?.shortName ?? null,
              teacherName: teacher?.fullName ?? null,
              notificationEmail: pref?.email ?? null,
            };
          });
        }
        return base;
      };
      const chain: any = {
        from(table: unknown) {
          tableName = getTableName(table as never);
          return chain;
        },
        leftJoin(table: unknown) {
          joins.push(getTableName(table as never));
          return chain;
        },
        where(expr: any) {
          whereExpr = expr;
          return chain;
        },
        orderBy() {
          const sorted = resolveRows().sort((a, b) =>
            String(a.username ?? '').localeCompare(String(b.username ?? '')),
          );
          return Promise.resolve(sorted);
        },
        limit(count: number) {
          return Promise.resolve(resolveRows().slice(0, count));
        },
      };
      return chain;
    },
    update(table: unknown) {
      const tableName = getTableName(table as never);
      if (logoutMockState.active && tableName === 'users') {
        return {
          set: () => ({
            where: (condition: SQL) => ({
              returning: async () => {
                logoutMockState.updateCalls += 1;
                const { sql: querySql, params } = dialect.sqlToQuery(condition);
                // Require both id and session_version predicates in the WHERE clause.
                const hasIdCheck = /"users"\."id"\s*=\s*\$\d+/.test(querySql);
                const hasVersionCheck = /"users"\."session_version"\s*=\s*\$\d+/.test(querySql);
                if (!hasIdCheck || !hasVersionCheck || params.length < 2) {
                  throw new Error(`Expected id and session_version predicates, got: ${querySql}`);
                }
                const [userId, expectedVersion] = params as [string, number];
                const user = logoutMockState.users.get(userId);
                if (!user || user.sessionVersion !== expectedVersion) {
                  return [];
                }
                user.sessionVersion += 1;
                return [{ id: user.id }];
              },
            }),
          }),
        };
      }
      let patch: Record<string, any> = {};
      let whereExpr: any = null;
      const applyUpdate = () => {
        const matched = matchRows(tableName, whereExpr);
        for (const row of matched) {
          for (const [k, v] of Object.entries(patch)) {
            if (k === 'sessionVersion' && typeof v === 'object' && v !== null) {
              row.sessionVersion = (row.sessionVersion ?? 0) + 1;
            } else if (k === 'completedAt' && typeof v === 'object' && v !== null && !(v instanceof Date)) {
              row.completedAt = new Date(Date.now());
            } else {
              row[k] = v;
            }
          }
        }
        return matched;
      };
      const chain: any = {
        set(values: Record<string, any>) {
          patch = values;
          return chain;
        },
        where(expr: any) {
          whereExpr = expr;
          return {
            returning: () => Promise.resolve(applyUpdate()),
            then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
              Promise.resolve(applyUpdate()).then(resolve, reject),
          };
        },
      };
      return chain;
    },
    insert(table: unknown) {
      const tableName = getTableName(table as never);
      return {
        values(values: Record<string, any>) {
          const record = {
            id: `row-${Math.random().toString(36).slice(2)}`,
            requestedAt: new Date(Date.now()),
            completedAt: null,
            ...values,
          };
          const bucket = (mockState as Record<string, Array<Record<string, any>>>)[tableName];
          if (bucket) bucket.push(record);
          return {
            returning: () => Promise.resolve([record]),
            then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
              Promise.resolve([record]).then(resolve, reject),
          };
        },
      };
    },
    async transaction(fn: (tx: any) => Promise<any>) {
      return fn(dbMock);
    },
  };

  return { ...actual, db: dbMock };
});

describe('Auth session and password reset immediate revocation (Task 2.5)', () => {
  const userId = '11111111-2222-3333-4444-555555555555';

  it('marks and clears forced password change in memory', () => {
    expect(isUserForcedToChangePassword(userId)).toBe(false);
    markUserMustChangePassword(userId);
    expect(isUserForcedToChangePassword(userId)).toBe(true);
    clearUserMustChangePassword(userId);
    expect(isUserForcedToChangePassword(userId)).toBe(false);
  });

  it('buildAuthenticate intercepts active session when admin requests reset', async () => {
    // Simulated token payload where mustChangePassword was initially false when token was issued
    const fakePayload: AuthUser = {
      id: userId,
      username: 'testteacher',
      role: 'teacher',
      teacherId: 42,
      mustChangePassword: false,
    };

    const jwtVerify = async () => fakePayload;
    const authenticate = buildAuthenticate(jwtVerify);

    const req1 = {} as FastifyRequest;
    const reply1 = {
      status: () => reply1,
      send: () => reply1,
    } as unknown as FastifyReply;

    // 1. Normal state: mustChangePassword is false
    clearUserMustChangePassword(userId);
    await (authenticate as any)(req1, reply1);
    expect(req1.authUser).toBeDefined();
    expect(req1.authUser?.mustChangePassword).toBe(false);

    // assertPasswordCurrent succeeds
    let rejected1 = false;
    const mockReplySuccess = {
      status: () => ({ send: () => { rejected1 = true; } }),
    } as unknown as FastifyReply;
    const allowed = assertPasswordCurrent(req1.authUser!, mockReplySuccess);
    expect(allowed).toBe(true);
    expect(rejected1).toBe(false);

    // 2. Admin issues reset for this user
    markUserMustChangePassword(userId);

    const req2 = {} as FastifyRequest;
    await (authenticate as any)(req2, reply1);
    expect(req2.authUser?.mustChangePassword).toBe(true);

    // assertPasswordCurrent immediately fails closed
    let statusCode = 0;
    let sentPayload: any = null;
    const mockReplyBlocked = {
      status: (code: number) => {
        statusCode = code;
        return {
          send: (body: any) => {
            sentPayload = body;
          },
        };
      },
    } as unknown as FastifyReply;

    const blocked = assertPasswordCurrent(req2.authUser!, mockReplyBlocked);
    expect(blocked).toBe(false);
    expect(statusCode).toBe(403);
    expect(sentPayload).toEqual({
      error: 'Bitte setzen Sie zuerst ein neues Passwort.',
      code: 'PASSWORD_CHANGE_REQUIRED',
    });

    // 3. User updates password -> clearing forced state restores access
    clearUserMustChangePassword(userId);
    const req3 = {} as FastifyRequest;
    await (authenticate as any)(req3, reply1);
    expect(req3.authUser?.mustChangePassword).toBe(false);

    const allowedAgain = assertPasswordCurrent(req3.authUser!, mockReplySuccess);
    expect(allowedAgain).toBe(true);
  });

  it('rejects a token whose durable session version was revoked', async () => {
    const fakePayload = {
      id: userId,
      username: 'testteacher',
      role: 'teacher',
      teacherId: 42,
      mustChangePassword: false,
      sessionVersion: 3,
    };
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    expect(buildSessionGuard).toBeTypeOf('function');
    const guard = buildSessionGuard(async () => ({ sessionVersion: 4, mustChangePassword: false, teacherActive: true }));
    const req = {
      authUser: fakePayload,
      method: 'POST',
      url: '/api/auth/password',
      routeOptions: { url: '/api/auth/password' },
    } as unknown as FastifyRequest;
    let statusCode = 0;
    const reply = {
      status: (code: number) => {
        statusCode = code;
        return reply;
      },
      send: () => reply,
      clearCookie: vi.fn(),
    } as unknown as FastifyReply;

    await guard(req, reply);

    expect(statusCode).toBe(401);
    expect((reply.clearCookie as any)).toHaveBeenCalled();
  });

  it('rejects a valid token whose durable role no longer matches the claim', async () => {
    // The admin gates run in preValidation on the token's role, before this guard.
    // If the durable role changed (demotion), letting the request through here would
    // mean the stale claim already authorised the handler - backup export and restore
    // included - for the rest of the token lifetime. The session must end instead.
    const fakePayload = {
      id: userId,
      username: 'testteacher',
      role: 'admin',
      teacherId: 42,
      mustChangePassword: false,
      sessionVersion: 3,
    };
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    const guard = buildSessionGuard(async () => ({
      sessionVersion: 3,
      mustChangePassword: false,
      teacherActive: true,
      role: 'teacher',
    }));
    const req = {
      authUser: fakePayload,
      method: 'GET',
      url: '/api/backup/export-json',
      routeOptions: { url: '/api/backup/export-json' },
    } as unknown as FastifyRequest;
    let statusCode = 0;
    const reply = {
      status: (code: number) => {
        statusCode = code;
        return reply;
      },
      send: () => reply,
      clearCookie: vi.fn(),
    } as unknown as FastifyReply;

    await guard(req, reply);

    expect(statusCode).toBe(401);
    expect((reply.clearCookie as any)).toHaveBeenCalled();
  });

  it('allows a revoked token only into forced-password-change state while the DB reset is pending', async () => {
    const fakePayload = {
      id: userId,
      username: 'testteacher',
      role: 'teacher',
      teacherId: 42,
      mustChangePassword: false,
      sessionVersion: 3,
    };
    clearUserMustChangePassword(userId);
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    expect(buildSessionGuard).toBeTypeOf('function');
    const guard = buildSessionGuard(async () => ({ sessionVersion: 4, mustChangePassword: true, teacherActive: true }));
    const req = {
      authUser: fakePayload,
      method: 'POST',
      url: '/api/auth/password',
      routeOptions: { url: '/api/auth/password' },
    } as unknown as FastifyRequest;
    const reply = {
      status: () => reply,
      send: () => reply,
    } as unknown as FastifyReply;

    await guard(req, reply);

    expect(req.authUser).toMatchObject({ mustChangePassword: true, sessionVersion: 4 });
  });

  it('blocks protected reads for a reset-pending stale token but permits the password endpoint', async () => {
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    const guard = buildSessionGuard(async () => ({ sessionVersion: 4, mustChangePassword: true, teacherActive: true }));
    const req = {
      authUser: {
        id: userId,
        username: 'testteacher',
        role: 'teacher',
        mustChangePassword: false,
        sessionVersion: 3,
      },
      method: 'GET',
      routeOptions: { url: '/api/classes/:classId/pupils' },
    } as unknown as FastifyRequest;
    let statusCode = 0;
    let responseBody: unknown;
    const reply = {
      status: (code: number) => {
        statusCode = code;
        return reply;
      },
      send: (body: unknown) => {
        responseBody = body;
        return reply;
      },
      clearCookie: vi.fn(),
    } as unknown as FastifyReply;

    await guard(req, reply);

    expect(statusCode).toBe(403);
    expect(responseBody).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    expect(req.authUser?.mustChangePassword).toBe(true);
  });

  it('permits /api/auth/me, /api/auth/session, and /api/auth/logout for mustChangePassword accounts with current sessionVersion', async () => {
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    const guard = buildSessionGuard(async () => ({ sessionVersion: 4, mustChangePassword: true, teacherActive: true }));

    for (const [method, url] of [
      ['GET', '/api/auth/me'],
      ['GET', '/api/auth/session'],
      ['POST', '/api/auth/logout'],
    ] as const) {
      const req = {
        authUser: {
          id: userId,
          username: 'testteacher',
          role: 'teacher',
          mustChangePassword: true,
          sessionVersion: 4,
        },
        method,
        url,
      } as unknown as FastifyRequest;
      let statusCode = 0;
      const reply = {
        status: (code: number) => {
          statusCode = code;
          return reply;
        },
        send: vi.fn(),
        clearCookie: vi.fn(),
      } as unknown as FastifyReply;

      await guard(req, reply);
      expect(statusCode).toBe(0); // Guard did not block or reply with 401/403
    }
  });

  it('rejects /api/auth/me with 401 when mustChangePassword is true but token has stale sessionVersion', async () => {
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    const guard = buildSessionGuard(async () => ({ sessionVersion: 4, mustChangePassword: true, teacherActive: true }));
    const req = {
      authUser: {
        id: userId,
        username: 'testteacher',
        role: 'teacher',
        mustChangePassword: true,
        sessionVersion: 3,
      },
      method: 'GET',
      url: '/api/auth/me',
    } as unknown as FastifyRequest;
    let statusCode = 0;
    const clearCookie = vi.fn();
    const reply = {
      status: (code: number) => {
        statusCode = code;
        return reply;
      },
      send: vi.fn(),
      clearCookie,
    } as unknown as FastifyReply;

    await guard(req, reply);
    expect(statusCode).toBe(401);
    expect(clearCookie).toHaveBeenCalled();
  });

  it('blocks a deactivated teacher with 403 ACCOUNT_DEACTIVATED and clears the session cookie', async () => {
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    const guard = buildSessionGuard(async () => ({
      sessionVersion: 4,
      mustChangePassword: false,
      teacherActive: false,
    }));
    const req = {
      authUser: {
        id: userId,
        username: 'testteacher',
        role: 'teacher',
        teacherId: 42,
        mustChangePassword: false,
        sessionVersion: 4,
      },
      method: 'GET',
      url: '/api/classes/501/pupils',
    } as unknown as FastifyRequest;
    let statusCode = 0;
    let responseBody: unknown;
    const clearCookie = vi.fn();
    const reply = {
      status: (code: number) => {
        statusCode = code;
        return reply;
      },
      send: (body: unknown) => {
        responseBody = body;
        return reply;
      },
      clearCookie,
    } as unknown as FastifyReply;

    await guard(req, reply);

    expect(statusCode).toBe(403);
    expect(responseBody).toMatchObject({ code: 'ACCOUNT_DEACTIVATED' });
    expect(clearCookie).toHaveBeenCalled();
  });

  it('does not lock out the admin actor row, whose placeholder teacher row is inactive by design', async () => {
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    const guard = buildSessionGuard(async () => ({
      sessionVersion: 4,
      mustChangePassword: false,
      teacherActive: false,
    }));
    const req = {
      authUser: {
        id: 'admin-1',
        username: 'admin',
        role: 'admin',
        mustChangePassword: false,
        sessionVersion: 4,
      },
      method: 'GET',
      url: '/api/backup/export-json',
    } as unknown as FastifyRequest;
    let statusCode = 0;
    const reply = {
      status: (code: number) => {
        statusCode = code;
        return reply;
      },
      send: () => reply,
      clearCookie: vi.fn(),
    } as unknown as FastifyReply;

    await guard(req, reply);

    expect(statusCode).toBe(0);
  });

  it('uses persisted account state instead of a stale worker-local reset flag', async () => {
    markUserMustChangePassword(userId);
    const buildSessionGuard = (guardModule as any).buildSessionGuard;
    const guard = buildSessionGuard(async () => ({ sessionVersion: 4, mustChangePassword: false, teacherActive: true }));
    const req = {
      authUser: {
        id: userId,
        username: 'testteacher',
        role: 'teacher',
        mustChangePassword: false,
        sessionVersion: 4,
      },
    } as unknown as FastifyRequest;
    const reply = {
      status: () => reply,
      send: () => reply,
    } as unknown as FastifyReply;
    const mockReplySuccess = {
      status: () => ({ send: vi.fn() }),
    } as unknown as FastifyReply;

    await guard(req, reply);

    expect(req.authUser?.mustChangePassword).toBe(false);
    expect(assertPasswordCurrent(req.authUser!, mockReplySuccess)).toBe(true);
    clearUserMustChangePassword(userId);
  });

  it('buildRequireRole also intercepts forced password change immediately', async () => {
    const fakePayload: AuthUser = {
      id: userId,
      username: 'testteacher',
      role: 'teacher',
      teacherId: 42,
      mustChangePassword: false,
    };

    const jwtVerify = async () => fakePayload;
    const requireTeacher = buildRequireRole(jwtVerify)('teacher');

    markUserMustChangePassword(userId);

    const req = {} as FastifyRequest;
    const reply = {
      status: () => reply,
      send: () => reply,
    } as unknown as FastifyReply;

    await (requireTeacher as any)(req, reply);
    expect(req.authUser?.mustChangePassword).toBe(true);

    clearUserMustChangePassword(userId);
  });

  it('restricts the credential endpoints to administrators and school leadership', () => {
    const source = readFileSync(new URL('./auth.ts', import.meta.url), 'utf8');

    // A missing role guard here would let any teacher mint credentials for any account.
    for (const route of ['/users', '/admin/temporary-password', '/request-reset']) {
      const routeBlock = new RegExp(
        `fastify\\.(?:get|post)\\(\\s*['"]${route.replace('/', '\\/')}['"][\\s\\S]*?\\n  \\);`,
      ).exec(source);
      expect(routeBlock, `no handler found for ${route}`).toBeTruthy();
      expect(routeBlock![0]).toMatch(/requireAccountAdministrator/);
    }
  });

  it('allows administrators without a teacher lookup', async () => {
    const req = {} as FastifyRequest;
    const calls: Array<{ status?: number; body?: unknown }> = [];
    const reply = {
      status: (code: number) => {
        calls.push({ status: code });
        return reply;
      },
      send: (body: unknown) => {
        calls.push({ body });
        return reply;
      },
    } as unknown as FastifyReply;
    const lookup = vi.fn();

    const handler = buildRequireAccountAdministrator(
      async () => ({ id: 'admin-1', username: 'admin', role: 'admin' }),
      lookup as any,
    );
    await (handler as any)(req, reply);

    expect(req.authUser?.role).toBe('admin');
    expect(lookup).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('allows the school leadership (MED/SLC) through the teacher row', async () => {
    const req = {} as FastifyRequest;
    const calls: Array<{ status?: number; body?: unknown }> = [];
    const reply = {
      status: (code: number) => {
        calls.push({ status: code });
        return reply;
      },
      send: (body: unknown) => {
        calls.push({ body });
        return reply;
      },
    } as unknown as FastifyReply;

    const handler = buildRequireAccountAdministrator(
      async () => ({ id: 't-1', username: 'muster', role: 'teacher', teacherId: 42 }),
      async () => ({ shortName: 'SLC' }) as any,
    );
    await (handler as any)(req, reply);

    expect(req.authUser?.role).toBe('teacher');
    expect(calls).toEqual([]);
  });

  it('keeps ordinary teachers out of account administration', async () => {
    const req = {} as FastifyRequest;
    const calls: Array<{ status?: number; body?: unknown }> = [];
    const reply = {
      status: (code: number) => {
        calls.push({ status: code });
        return reply;
      },
      send: (body: unknown) => {
        calls.push({ body });
        return reply;
      },
    } as unknown as FastifyReply;

    const handler = buildRequireAccountAdministrator(
      async () => ({ id: 't-2', username: 'lehrer', role: 'teacher', teacherId: 7 }),
      async () => ({ shortName: 'AUT' }) as any,
    );
    await (handler as any)(req, reply);

    expect(calls).toEqual([
      { status: 403 },
      { body: { error: 'Für diese Aktion fehlt Ihnen die Berechtigung.' } },
    ]);
  });

  it('fails closed on an unverifiable token', async () => {
    const req = {} as FastifyRequest;
    const calls: Array<{ status?: number; body?: unknown }> = [];
    const reply = {
      status: (code: number) => {
        calls.push({ status: code });
        return reply;
      },
      send: (body: unknown) => {
        calls.push({ body });
        return reply;
      },
    } as unknown as FastifyReply;

    const handler = buildRequireAccountAdministrator(async () => {
      throw new Error('bad token');
    });
    await (handler as any)(req, reply);

    expect(calls).toEqual([{ status: 401 }, { body: { error: 'Nicht authentifiziert' } }]);
  });

  it('buildRequireAccountAdministrator does not invoke lookupTeacher or send a second response on 401', async () => {
    const req = {} as FastifyRequest;
    const calls: Array<{ status?: number; body?: unknown }> = [];
    const reply = {
      status: (code: number) => {
        calls.push({ status: code });
        return reply;
      },
      send: (body: unknown) => {
        calls.push({ body });
        return reply;
      },
    } as unknown as FastifyReply;
    const lookup = vi.fn<typeof guardModule.getTeacher>();

    const handler = buildRequireAccountAdministrator(async () => {
      throw new Error('bad token');
    }, lookup) as unknown as (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    await handler(req, reply);

    expect(req.authUser).toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
    expect(calls).toEqual([{ status: 401 }, { body: { error: 'Nicht authentifiziert' } }]);
  });

  it('buildAuthenticate returns 401 and leaves authUser unset when JWT verification fails', async () => {
    const req = {} as FastifyRequest;
    const calls: Array<{ status?: number; body?: unknown }> = [];
    const reply = {
      status: (code: number) => {
        calls.push({ status: code });
        return reply;
      },
      send: (body: unknown) => {
        calls.push({ body });
        return reply;
      },
    } as unknown as FastifyReply;

    const handler = buildAuthenticate(async () => {
      throw new Error('invalid token');
    }) as unknown as (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    await handler(req, reply);

    expect(req.authUser).toBeUndefined();
    expect(calls).toEqual([{ status: 401 }, { body: { error: 'Nicht authentifiziert' } }]);
  });

  it('buildRequireRole returns a single 401 response without sending 403 when JWT verification fails', async () => {
    const req = {} as FastifyRequest;
    const calls: Array<{ status?: number; body?: unknown }> = [];
    const reply = {
      status: (code: number) => {
        calls.push({ status: code });
        return reply;
      },
      send: (body: unknown) => {
        calls.push({ body });
        return reply;
      },
    } as unknown as FastifyReply;

    const handler = buildRequireRole(async () => {
      throw new Error('expired token');
    })('admin') as unknown as (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    await handler(req, reply);

    expect(req.authUser).toBeUndefined();
    expect(calls).toEqual([{ status: 401 }, { body: { error: 'Nicht authentifiziert' } }]);
  });

  it('buildRequireRole returns 403 when authenticated user does not hold an allowed role', async () => {
    const req = {} as FastifyRequest;
    const calls: Array<{ status?: number; body?: unknown }> = [];
    const reply = {
      status: (code: number) => {
        calls.push({ status: code });
        return reply;
      },
      send: (body: unknown) => {
        calls.push({ body });
        return reply;
      },
    } as unknown as FastifyReply;

    const handler = buildRequireRole(async () => ({
      id: 'teacher-403',
      username: 'lehrer',
      role: 'teacher',
      teacherId: 12,
    }))('admin', 'head_teacher') as unknown as (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => Promise<void>;
    await handler(req, reply);

    expect(req.authUser?.role).toBe('teacher');
    expect(calls).toEqual([
      { status: 403 },
      { body: { error: 'Für diese Aktion fehlt Ihnen die Berechtigung.' } },
    ]);
  });

  it('hydrates all AuthUser fields identically across all three guard factories', async () => {
    type GuardHook = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    const createReply = () => {
      const calls: Array<{ status?: number; body?: unknown }> = [];
      const reply = {
        status: (code: number) => {
          calls.push({ status: code });
          return reply;
        },
        send: (body: unknown) => {
          calls.push({ body });
          return reply;
        },
      } as unknown as FastifyReply;
      return { reply, calls };
    };

    const fullPayload = {
      id: 987,
      username: 'admin-view',
      role: 'admin' as const,
      teacherId: 15,
      pupilId: 204,
      mustChangePassword: false,
      sessionVersion: 7,
      viewAs: true,
      act: 'actor-id-1',
      actUsername: 'slc-actor',
      actSessionVersion: 3,
    };

    const expectedFull: AuthUser = {
      id: '987',
      username: 'admin-view',
      role: 'admin',
      teacherId: 15,
      pupilId: 204,
      mustChangePassword: false,
      sessionVersion: 7,
      viewAs: true,
      act: 'actor-id-1',
      actUsername: 'slc-actor',
      actSessionVersion: 3,
    };

    const runAllThree = async (payload: unknown) => {
      const jwtVerify = async () => payload;
      const reqAuth = {} as FastifyRequest;
      const reqRole = {} as FastifyRequest;
      const reqAdmin = {} as FastifyRequest;

      const r1 = createReply();
      const r2 = createReply();
      const r3 = createReply();

      await (buildAuthenticate(jwtVerify) as unknown as GuardHook)(reqAuth, r1.reply);
      await (buildRequireRole(jwtVerify)('admin') as unknown as GuardHook)(reqRole, r2.reply);
      await (buildRequireAccountAdministrator(jwtVerify) as unknown as GuardHook)(
        reqAdmin,
        r3.reply,
      );

      expect(r1.calls).toEqual([]);
      expect(r2.calls).toEqual([]);
      expect(r3.calls).toEqual([]);

      return { auth: reqAuth.authUser, role: reqRole.authUser, admin: reqAdmin.authUser };
    };

    const fullResult = await runAllThree(fullPayload);
    expect(fullResult.auth).toEqual(expectedFull);
    expect(fullResult.role).toEqual(expectedFull);
    expect(fullResult.admin).toEqual(expectedFull);

    const edgePayload = {
      id: 'edge-user',
      username: 'edge-admin',
      role: 'admin' as const,
      sessionVersion: -2,
      viewAs: 'true',
      act: 123,
      actUsername: null,
      actSessionVersion: -1,
    };

    const expectedEdge: AuthUser = {
      id: 'edge-user',
      username: 'edge-admin',
      role: 'admin',
      teacherId: undefined,
      pupilId: undefined,
      mustChangePassword: false,
      sessionVersion: 0,
      viewAs: false,
      act: undefined,
      actUsername: undefined,
      actSessionVersion: undefined,
    };

    const edgeResult = await runAllThree(edgePayload);
    expect(edgeResult.auth).toEqual(expectedEdge);
    expect(edgeResult.role).toEqual(expectedEdge);
    expect(edgeResult.admin).toEqual(expectedEdge);
  });

  it('never selects or returns the password hash', () => {
    const source = readFileSync(new URL('./auth.ts', import.meta.url), 'utf8');
    const usersRoute = /fastify\.get\(\s*['"]\/users['"][\s\S]*?\n  \);/.exec(source);
    expect(usersRoute).toBeTruthy();
    // The account list must not even SELECT passwordHash, so a later edit that forwards
    // the row cannot leak it.
    expect(usersRoute![0]).not.toMatch(/passwordHash/);
  });

  it('issues a random one-time credential and requires changing it', () => {
    const source = readFileSync(new URL('./auth.ts', import.meta.url), 'utf8');
    const issueRoute = /fastify\.post\(\s*['"]\/admin\/temporary-password['"][\s\S]*?\n  \);/.exec(source);
    expect(issueRoute).toBeTruthy();
    const block = issueRoute![0];

    // Generated per issuance. A constant would make every reset account share one
    // published password again, which is the defect this route exists to avoid.
    expect(block).toContain('const temporaryPassword = generateTemporaryPassword();');
    expect(block).not.toMatch(/smile2026/);
    expect(source).toMatch(
      /import \{ generateTemporaryPassword \} from '\.\.\/lib\/temporary-credential\.js';/,
    );
    const hashAt = block.indexOf('await hashPassword(temporaryPassword, BCRYPT_ROUNDS)');
    const txAt = block.indexOf('await db.transaction(');
    expect(hashAt).toBeGreaterThan(-1);
    expect(txAt).toBeGreaterThan(hashAt);
    expect(block).toContain('passwordHash: temporaryPasswordHash');
    expect(block).toContain('mustChangePassword: true');
    expect(block).toContain('sessionVersion: sql`${users.sessionVersion} + 1`');
    expect(block).toContain('closeUserWebSockets(user.id)');
    expect(block).toContain('temporaryPassword,');
  });

  it('rejects keeping the one-time credential as the new password', () => {
    const source = readFileSync(new URL('./auth.ts', import.meta.url), 'utf8');
    const passwordRoute = /fastify\.post\(\s*['"]\/password['"][\s\S]*?\n  \}\);/.exec(source);
    expect(passwordRoute).toBeTruthy();
    const block = passwordRoute![0];

    // Both branches must refuse a "change" that keeps the current hash: the client
    // checks this too, but a crafted request bypasses the UI, and whoever issued the
    // one-time credential would otherwise keep knowing an active password.
    const mustChangeBranch = /if \(user\.mustChangePassword\) \{([\s\S]*?)\n    \} else \{/.exec(block);
    expect(mustChangeBranch).toBeTruthy();
    expect(mustChangeBranch![1]).toContain('verifyPassword(newPassword, user.passwordHash)');
    expect(mustChangeBranch![1]).toContain('muss sich vom bisherigen unterscheiden');
  });

  it('offloads all password hashing in auth.ts to the worker pool and never hashes inside db.transaction', () => {
    const source = readFileSync(new URL('./auth.ts', import.meta.url), 'utf8');

    // auth.ts must not import bcryptjs directly; all hash/compare work goes through password-hash.ts.
    expect(source).not.toMatch(/from\s+['"]bcryptjs['"]/);
    expect(source).toMatch(
      /import \{ hashPassword, verifyPassword \} from '\.\.\/lib\/password-hash\.js';/,
    );

    const passwordRoute = /fastify\.post\(\s*['"]\/password['"][\s\S]*?\n  \}\);/.exec(source);
    expect(passwordRoute).toBeTruthy();
    const passwordBlock = passwordRoute![0];
    const passwordHashAt = passwordBlock.indexOf('await hashPassword(newPassword, BCRYPT_ROUNDS)');
    const passwordTxAt = passwordBlock.indexOf('await db.transaction(');
    expect(passwordHashAt).toBeGreaterThan(-1);
    expect(passwordTxAt).toBeGreaterThan(passwordHashAt);

    // Every db.transaction callback in auth.ts must contain zero password hashing/comparison calls.
    const txBlocks = source.matchAll(
      /(?:^|\n)( +)(?:const \[[^\]]+\] = )?await db\.transaction\(async \(tx\) => \{([\s\S]*?)\n\1\}\);/g,
    );
    let txCount = 0;
    for (const match of txBlocks) {
      txCount += 1;
      expect(match[2]).not.toMatch(/\b(hashPassword|verifyPassword|bcrypt\.(hash|compare))\b/);
    }
    expect(txCount).toBe(6);
  });

  it('never logs the issued credential', () => {
    const source = readFileSync(new URL('./auth.ts', import.meta.url), 'utf8');
    const issueRoute = /fastify\.post\(\s*['"]\/admin\/temporary-password['"][\s\S]*?\n  \);/.exec(source);
    expect(issueRoute).toBeTruthy();
    const block = issueRoute![0];
    // The plaintext must reach exactly one destination: the response body.
    expect(block).toMatch(/temporaryPassword/);
    const logCalls = block.match(/request\.log\.[a-z]+\(([\s\S]*?)\);/g) ?? [];
    for (const call of logCalls) {
      expect(call).not.toMatch(/temporaryPassword|smile2026/);
    }
  });

  it('verifies auth.ts does not return session token in login or password responses', () => {
    const authSource = readFileSync(new URL('./auth.ts', import.meta.url), 'utf8');

    // /login response must not include token property
    const loginHandlerMatch = authSource.match(/fastify\.post\(\s*['"]\/login['"][\s\S]*?return reply\.send\((\{[\s\S]*?\})\);/);
    expect(loginHandlerMatch).toBeTruthy();
    const loginPayload = loginHandlerMatch![1];
    expect(loginPayload).not.toMatch(/\btoken\b/);

    // /password response must not include token property
    const passwordHandlerMatch = authSource.match(/fastify\.post\(\s*['"]\/password['"][\s\S]*?return reply\.send\((\{[\s\S]*?\})\);/);
    expect(passwordHandlerMatch).toBeTruthy();
    const passwordPayload = passwordHandlerMatch![1];
    expect(passwordPayload).not.toMatch(/\btoken\b/);

    // Ensure HttpOnly cookies are used instead
    expect(authSource).toContain('setSessionCookie(reply, token)');
  });
});

describe('POST /api/auth/logout sessionVersion check', () => {
  const TEST_ENV: Record<string, string> = {
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
    DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
    SMILE_ENV_FILE: 'no-such-env-file-for-tests',
  };

  let app: FastifyInstance;
  let savedEnvironment: NodeJS.ProcessEnv;
  const tokenPayloads = new Map<string, Record<string, unknown>>();

  beforeAll(async () => {
    savedEnvironment = { ...process.env };
    Object.assign(process.env, TEST_ENV);

    const Fastify = (await import('fastify')).default;
    const fastifyCookie = (await import('@fastify/cookie')).default;
    const { authRoutes } = await import('./auth.js');

    app = Fastify({ logger: false });
    await app.register(fastifyCookie);
    app.decorate('jwt', {
      sign: () => 'signed-token',
      verify: (token: string) => {
        const payload = tokenPayloads.get(token);
        if (!payload) throw new Error('invalid token');
        return payload;
      },
    } as any);
    app.decorate('authenticate', async () => {});
    app.decorate('requireAccountAdministrator', async () => {});
    app.decorate('rateLimitLoginMax', 1000);
    app.decorate('rateLimitLoginWindowSeconds', 60);
    await app.register(authRoutes, { prefix: '/api/auth' });
    await app.ready();
  }, 30_000);

  afterAll(async () => {
    logoutMockState.active = false;
    await app?.close();
    process.env = savedEnvironment;
  });

  beforeEach(() => {
    logoutMockState.active = true;
    logoutMockState.users.clear();
    logoutMockState.updateCalls = 0;
    tokenPayloads.clear();
    closeUserWebSocketsMock.mockClear();
    invalidateSessionStateCacheSpy.mockClear();
  });

  afterEach(() => {
    logoutMockState.active = false;
  });

  it('increments session_version and closes WebSockets for an active JWT', async () => {
    const uid = '11111111-2222-3333-4444-555555555555';
    logoutMockState.users.set(uid, { id: uid, sessionVersion: 1 });
    tokenPayloads.set('token-v1', { id: uid, sessionVersion: 1 });

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: 'Bearer token-v1' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true });
    expect(logoutMockState.users.get(uid)?.sessionVersion).toBe(2);
    expect(invalidateSessionStateCacheSpy).toHaveBeenCalledWith(uid);
    expect(closeUserWebSocketsMock).toHaveBeenCalledWith(uid, {
      reason: 'logged out',
      notify: false,
      closeCode: 1000,
    });
    const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    expect(setCookie.some((c) => c.startsWith('smile_session=;'))).toBe(true);
    expect(setCookie.some((c) => c.startsWith('smile_view_as_backup=;'))).toBe(true);
  });

  it('supports revoking initial sessionVersion 0', async () => {
    const uid = '11111111-2222-3333-4444-555555555555';
    logoutMockState.users.set(uid, { id: uid, sessionVersion: 0 });
    tokenPayloads.set('token-v0', { id: uid, sessionVersion: 0 });

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: 'Bearer token-v0' },
    });

    expect(res.statusCode).toBe(200);
    expect(logoutMockState.users.get(uid)?.sessionVersion).toBe(1);
    expect(closeUserWebSocketsMock).toHaveBeenCalledTimes(1);
  });

  it('leaves session_version unchanged when a revoked JWT is replayed', async () => {
    const uid = '11111111-2222-3333-4444-555555555555';
    logoutMockState.users.set(uid, { id: uid, sessionVersion: 1 });
    tokenPayloads.set('token-v1', { id: uid, sessionVersion: 1 });

    // First logout advances session_version from 1 to 2.
    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: 'Bearer token-v1' },
    });
    expect(first.statusCode).toBe(200);
    expect(logoutMockState.users.get(uid)?.sessionVersion).toBe(2);

    invalidateSessionStateCacheSpy.mockClear();
    closeUserWebSocketsMock.mockClear();

    // Replay revoked token-v1 after user has a newer session (session_version = 2).
    const replay = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: 'Bearer token-v1' },
    });

    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ success: true });
    expect(logoutMockState.users.get(uid)?.sessionVersion).toBe(2);
    expect(invalidateSessionStateCacheSpy).not.toHaveBeenCalled();
    expect(closeUserWebSocketsMock).not.toHaveBeenCalled();
    const setCookie = ([] as string[]).concat(replay.headers['set-cookie'] ?? []);
    expect(setCookie.some((c) => c.startsWith('smile_session=;'))).toBe(true);
  });

  it('skips database revocation when sessionVersion is missing or non-integer', async () => {
    const uid = '11111111-2222-3333-4444-555555555555';
    logoutMockState.users.set(uid, { id: uid, sessionVersion: 1 });
    tokenPayloads.set('token-missing', { id: uid });
    tokenPayloads.set('token-string', { id: uid, sessionVersion: '1' });
    tokenPayloads.set('token-float', { id: uid, sessionVersion: 1.5 });
    tokenPayloads.set('token-nan', { id: uid, sessionVersion: Number.NaN });

    for (const token of ['token-missing', 'token-string', 'token-float', 'token-nan']) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true });
    }

    expect(logoutMockState.updateCalls).toBe(0);
    expect(logoutMockState.users.get(uid)?.sessionVersion).toBe(1);
    expect(invalidateSessionStateCacheSpy).not.toHaveBeenCalled();
    expect(closeUserWebSocketsMock).not.toHaveBeenCalled();
  });

  it('revokes viewAs backup cookie only when current and never revokes the observed teacher', async () => {
    const targetId = '22222222-2222-3333-4444-555555555555';
    const leaderId = '33333333-2222-3333-4444-555555555555';
    logoutMockState.users.set(targetId, { id: targetId, sessionVersion: 5 });
    logoutMockState.users.set(leaderId, { id: leaderId, sessionVersion: 2 });

    tokenPayloads.set('view-as-token', { id: targetId, viewAs: true, sessionVersion: 5 });
    tokenPayloads.set('leader-stale', { id: leaderId, sessionVersion: 1 });
    tokenPayloads.set('leader-current', { id: leaderId, sessionVersion: 2 });

    // Stale backup cookie must not revoke leader or target.
    const staleRes = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: {
        smile_session: 'view-as-token',
        smile_view_as_backup: 'leader-stale',
      },
    });
    expect(staleRes.statusCode).toBe(200);
    expect(logoutMockState.users.get(targetId)?.sessionVersion).toBe(5);
    expect(logoutMockState.users.get(leaderId)?.sessionVersion).toBe(2);
    expect(closeUserWebSocketsMock).not.toHaveBeenCalled();

    // Current backup cookie revokes leader only (target stays at 5).
    const currentRes = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: {
        smile_session: 'view-as-token',
        smile_view_as_backup: 'leader-current',
      },
    });
    expect(currentRes.statusCode).toBe(200);
    expect(logoutMockState.users.get(targetId)?.sessionVersion).toBe(5);
    expect(logoutMockState.users.get(leaderId)?.sessionVersion).toBe(3);
    expect(invalidateSessionStateCacheSpy).toHaveBeenCalledWith(leaderId);
    expect(closeUserWebSocketsMock).toHaveBeenCalledWith(leaderId, {
      reason: 'logged out',
      notify: false,
      closeCode: 1000,
    });
  });
});

describe('Self-service SMTP password reset flow', () => {
  const TEST_ENV: Record<string, string> = {
    NODE_ENV: 'test',
    PORT: '3000',
    JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
    DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
    SMILE_ENV_FILE: 'no-such-env-file-for-tests',
  };

  let app: FastifyInstance;
  let savedEnv: NodeJS.ProcessEnv;
  let hashPasswordResetToken: (token: string) => string;
  let FORGOT_PASSWORD_GENERIC_NOTICE: string;
  let PASSWORD_RESET_TOKEN_TTL_MS: number;
  let dateNowSpy: ReturnType<typeof vi.spyOn> | null = null;

  beforeAll(async () => {
    savedEnv = { ...process.env };
    Object.assign(process.env, TEST_ENV);

    const Fastify = (await import('fastify')).default;
    const rateLimit = (await import('@fastify/rate-limit')).default;
    const authMod = await import('./auth.js');
    hashPasswordResetToken = authMod.hashPasswordResetToken;
    FORGOT_PASSWORD_GENERIC_NOTICE = authMod.FORGOT_PASSWORD_GENERIC_NOTICE;
    PASSWORD_RESET_TOKEN_TTL_MS = authMod.PASSWORD_RESET_TOKEN_TTL_MS;

    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: false });
    app.decorate('jwt', { sign: () => 'signed-test-token' } as any);
    app.decorate('authenticate', async () => {});
    app.decorate('requireAccountAdministrator', async () => {});
    app.decorate('rateLimitLoginMax', 1000);
    app.decorate('rateLimitLoginWindowSeconds', 60);
    app.decorateReply('setCookie', function (this: any) {
      return this;
    });
    app.decorateReply('clearCookie', function (this: any) {
      return this;
    });
    await app.register(authMod.authRoutes, { prefix: '/api/auth' });
    await app.ready();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    process.env = savedEnv;
  });

  beforeEach(() => {
    logoutMockState.active = false;
    mockState.users = [];
    mockState.teachers = [];
    mockState.notification_preferences = [];
    mockState.password_resets = [];
    mockState.audit_logs = [];
    emailMocks.smtpConfigured = true;
    emailMocks.sentMails = [];
    wsMocks.closeUserWebSockets.mockClear();
  });

  afterEach(() => {
    dateNowSpy?.mockRestore();
    dateNowSpy = null;
  });

  function extractTokenFromMail(mail: { text: string }): string {
    const match = /#resetToken=([^\s&]+)/.exec(mail.text);
    expect(match).toBeTruthy();
    return decodeURIComponent(match![1]);
  }

  it('reports password reset availability via GET /api/auth/password-reset-status', async () => {
    emailMocks.smtpConfigured = true;
    const enabledRes = await app.inject({ method: 'GET', url: '/api/auth/password-reset-status' });
    expect(enabledRes.statusCode).toBe(200);
    expect(enabledRes.json()).toEqual({ enabled: true });

    emailMocks.smtpConfigured = false;
    const disabledRes = await app.inject({ method: 'GET', url: '/api/auth/password-reset-status' });
    expect(disabledRes.statusCode).toBe(200);
    expect(disabledRes.json()).toEqual({ enabled: false });
  });

  it('returns the generic HTTP 200 notice without sending mail for unknown users, admins, deactivated teachers, and accounts without email', async () => {
    mockState.users = [
      {
        id: 'u-admin',
        username: 'admin',
        email: 'admin@schule.at',
        role: 'admin',
        teacherId: 1,
        sessionVersion: 0,
      },
      {
        id: 'u-inactive',
        username: 'inactive',
        email: 'inactive@schule.at',
        role: 'teacher',
        teacherId: 2,
        sessionVersion: 0,
      },
      {
        id: 'u-no-email',
        username: 'nomail',
        email: null,
        role: 'teacher',
        teacherId: 3,
        sessionVersion: 0,
      },
    ];
    mockState.teachers = [
      { id: 1, shortName: 'ADM', fullName: 'Admin', active: false },
      { id: 2, shortName: 'INA', fullName: 'Inaktive Lehrkraft', active: false },
      { id: 3, shortName: 'NOM', fullName: 'Ohne Mail', active: true },
    ];

    const ips = ['10.0.1.1', '10.0.1.2', '10.0.1.3', '10.0.1.4'];
    const identifiers = ['nonexistent', 'admin', 'inactive', 'nomail'];

    for (let i = 0; i < identifiers.length; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/forgot-password',
        remoteAddress: ips[i],
        payload: { identifier: identifiers[i] },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true, notice: FORGOT_PASSWORD_GENERIC_NOTICE });
    }

    expect(emailMocks.sentMails).toHaveLength(0);
    expect(mockState.password_resets).toHaveLength(0);
  });

  it('resolves email from users.email or notificationPreferences.email, stores SHA-256 hash with 30-minute expiry, and closes prior open resets', async () => {
    const fixedNow = new Date('2026-12-12T10:00:00.000Z').getTime();
    dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(fixedNow);

    mockState.users = [
      {
        id: 'u-teacher-1',
        username: 'ofj',
        email: 'ofj@schule.at',
        role: 'teacher',
        teacherId: 10,
        sessionVersion: 1,
      },
      {
        id: 'u-teacher-2',
        username: 'zia',
        email: null,
        role: 'teacher',
        teacherId: 11,
        sessionVersion: 1,
      },
    ];
    mockState.teachers = [
      { id: 10, shortName: 'OFJ', fullName: 'Johannes Ofer', active: true },
      { id: 11, shortName: 'ZIA', fullName: 'Alfred Zimmermann', active: true },
    ];
    mockState.notification_preferences = [
      { userId: 'u-teacher-2', email: 'zia.notify@schule.at' },
    ];
    mockState.password_resets = [
      {
        id: 'old-reset',
        userId: 'u-teacher-1',
        tokenHash: 'old-hash',
        completedAt: null,
        expiresAt: new Date(fixedNow + 60_000),
      },
    ];

    // 1. Lookup by username -> uses users.email
    const res1 = await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      remoteAddress: '10.0.2.1',
      payload: { identifier: 'OFJ' },
    });
    expect(res1.statusCode).toBe(200);
    expect(emailMocks.sentMails).toHaveLength(1);
    expect(emailMocks.sentMails[0].to).toEqual(['ofj@schule.at']);

    // Prior open reset closed
    expect(mockState.password_resets[0].completedAt).toBeInstanceOf(Date);

    // New reset stores SHA-256 hash (not plaintext) and 30-minute expiry
    const rawToken1 = extractTokenFromMail(emailMocks.sentMails[0]);
    const newReset1 = mockState.password_resets[1];
    expect(newReset1.tokenHash).toBe(hashPasswordResetToken(rawToken1));
    expect(newReset1.tokenHash).not.toBe(rawToken1);
    expect(newReset1.expiresAt.getTime()).toBe(fixedNow + PASSWORD_RESET_TOKEN_TTL_MS);

    // 2. Lookup by notificationPreferences.email
    const res2 = await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      remoteAddress: '10.0.2.2',
      payload: { identifier: 'ZIA.NOTIFY@SCHULE.AT' },
    });
    expect(res2.statusCode).toBe(200);
    expect(emailMocks.sentMails).toHaveLength(2);
    expect(emailMocks.sentMails[1].to).toEqual(['zia.notify@schule.at']);
  });

  it('completes reset with valid token, increments sessionVersion, closes WebSockets, logs audit, and rejects replay & expired tokens', async () => {
    const fixedNow = new Date('2026-12-12T10:00:00.000Z').getTime();
    dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(fixedNow);

    const oldHash = await bcrypt.hash('OldPassword1234', 4);
    mockState.users = [
      {
        id: 'u-reset',
        username: 'ofj',
        email: 'ofj@schule.at',
        passwordHash: oldHash,
        role: 'teacher',
        teacherId: 10,
        mustChangePassword: true,
        sessionVersion: 2,
      },
    ];
    mockState.teachers = [
      { id: 10, shortName: 'OFJ', fullName: 'Johannes Ofer', active: true },
    ];

    // Request a reset token
    await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      remoteAddress: '10.0.3.1',
      payload: { identifier: 'ofj' },
    });
    const rawToken = extractTokenFromMail(emailMocks.sentMails[0]);

    // Weak password rejected by validateNewPassword without consuming token
    const weakRes = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      remoteAddress: '10.0.3.1',
      payload: { token: rawToken, newPassword: 'weak' },
    });
    expect(weakRes.statusCode).toBe(400);
    expect(mockState.password_resets[0].completedAt).toBeNull();

    // Valid reset succeeds
    markUserMustChangePassword('u-reset');
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      remoteAddress: '10.0.3.1',
      payload: { token: rawToken, newPassword: 'NeuesPasswort2026' },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().success).toBe(true);
    expect(mockState.users[0].sessionVersion).toBe(3);
    expect(mockState.users[0].mustChangePassword).toBe(false);
    expect(await bcrypt.compare('NeuesPasswort2026', mockState.users[0].passwordHash)).toBe(true);
    expect(isUserForcedToChangePassword('u-reset')).toBe(false);
    expect(wsMocks.closeUserWebSockets).toHaveBeenCalledWith('u-reset');
    expect(mockState.audit_logs.some((a) => a.action === 'PASSWORD_RESET_COMPLETED')).toBe(true);

    // Single-use replay rejected
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      remoteAddress: '10.0.3.1',
      payload: { token: rawToken, newPassword: 'NochEinPasswort2026' },
    });
    expect(replayRes.statusCode).toBe(400);
    expect(replayRes.json().code).toBe('INVALID_RESET_TOKEN');

    // Expired token (> 30 minutes) rejected
    await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      remoteAddress: '10.0.3.2',
      payload: { identifier: 'ofj' },
    });
    const rawToken2 = extractTokenFromMail(emailMocks.sentMails[1]);
    dateNowSpy.mockReturnValue(fixedNow + PASSWORD_RESET_TOKEN_TTL_MS + 1);

    const expiredRes = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      remoteAddress: '10.0.3.2',
      payload: { token: rawToken2, newPassword: 'SpaetesPasswort2026' },
    });
    expect(expiredRes.statusCode).toBe(400);
    expect(expiredRes.json().code).toBe('INVALID_RESET_TOKEN');
  });

  it('enforces rate limiting on /forgot-password and /reset-password', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/forgot-password',
        remoteAddress: '10.0.9.1',
        payload: { identifier: 'nobody' },
      });
      expect(res.statusCode).toBe(200);
    }
    const blockedForgot = await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      remoteAddress: '10.0.9.1',
      payload: { identifier: 'nobody' },
    });
    expect(blockedForgot.statusCode).toBe(429);

    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/reset-password',
        remoteAddress: '10.0.9.2',
        payload: { token: 'invalid-token-value-123456', newPassword: 'SicheresPasswort2026' },
      });
      expect(res.statusCode).toBe(400);
    }
    const blockedReset = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      remoteAddress: '10.0.9.2',
      payload: { token: 'invalid-token-value-123456', newPassword: 'SicheresPasswort2026' },
    });
    expect(blockedReset.statusCode).toBe(429);
  });
});

describe('Dedicated recovery email management endpoints', () => {
  let app: FastifyInstance;
  let activeAuthUser: AuthUser | null = null;

  beforeAll(async () => {
    const Fastify = (await import('fastify')).default;
    const cookie = (await import('@fastify/cookie')).default;
    const jwt = (await import('@fastify/jwt')).default;
    const rateLimit = (await import('@fastify/rate-limit')).default;
    const { authRoutes } = await import('./auth.js');

    app = Fastify();
    await app.register(cookie);
    await app.register(jwt, { secret: 'recovery-email-test-secret-0123456789' });
    await app.register(rateLimit, { global: false });
    app.decorate('rateLimitLoginMax', 50);
    app.decorate('rateLimitLoginWindowSeconds', 60);
    app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
      if (!activeAuthUser) return reply.status(401).send({ error: 'Nicht angemeldet' });
      (request as FastifyRequest & { authUser?: AuthUser }).authUser = activeAuthUser;
    });
    app.decorate('requireRole', () => async () => {});
    app.decorate('requireAccountAdministrator', async (request: FastifyRequest, reply: FastifyReply) => {
      if (!activeAuthUser) return reply.status(401).send({ error: 'Nicht angemeldet' });
      const isLeadership =
        activeAuthUser.role === 'admin' ||
        activeAuthUser.username === 'slc' ||
        activeAuthUser.username === 'med';
      if (!isLeadership) return reply.status(403).send({ error: 'Keine Berechtigung' });
      (request as FastifyRequest & { authUser?: AuthUser }).authUser = activeAuthUser;
    });
    await app.register(authRoutes, { prefix: '/api/auth' });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    activeAuthUser = null;
    mockState.users = [
      {
        id: 'u-admin',
        username: 'admin',
        email: 'admin@schule.at',
        role: 'admin',
        teacherId: 1,
        pupilId: null,
        mustChangePassword: false,
        sessionVersion: 0,
        passwordHash: '$2a$04$dummyhash0000000000000000000000000000000000000000000',
      },
      {
        id: 'u-slc',
        username: 'slc',
        email: null,
        role: 'head_teacher',
        teacherId: 2,
        pupilId: null,
        mustChangePassword: false,
        sessionVersion: 0,
        passwordHash: '$2a$04$dummyhash0000000000000000000000000000000000000000000',
      },
      {
        id: 'u-ofj',
        username: 'ofj',
        email: null,
        role: 'teacher',
        teacherId: 10,
        pupilId: null,
        mustChangePassword: false,
        sessionVersion: 0,
        passwordHash: '$2a$04$dummyhash0000000000000000000000000000000000000000000',
      },
      {
        id: 'u-mho',
        username: 'mho',
        email: null,
        role: 'teacher',
        teacherId: 11,
        pupilId: null,
        mustChangePassword: true,
        sessionVersion: 0,
        passwordHash: '$2a$04$dummyhash0000000000000000000000000000000000000000000',
      },
      {
        id: 'u-pupil',
        username: 'schueler1',
        email: null,
        role: 'pupil',
        teacherId: null,
        pupilId: 500,
        mustChangePassword: false,
        sessionVersion: 0,
        passwordHash: '$2a$04$dummyhash0000000000000000000000000000000000000000000',
      },
    ];
    mockState.teachers = [
      { id: 1, shortName: 'ADM', fullName: 'Administrator', active: false },
      { id: 2, shortName: 'SLC', fullName: 'Schulleitung', active: true },
      { id: 10, shortName: 'OFJ', fullName: 'Otto Fischer', active: true },
      { id: 11, shortName: 'MHO', fullName: 'Maria Hofer', active: true },
    ];
    mockState.notification_preferences = [{ userId: 'u-slc', email: 'slc-notif@schule.at' }];
    mockState.password_resets = [];
    mockState.audit_logs = [];
    emailMocks.smtpConfigured = true;
    emailMocks.sentMails = [];
  });

  it('returns email and hasRecoveryEmail in GET /api/auth/users and email in GET /api/auth/me', async () => {
    activeAuthUser = {
      id: 'u-admin',
      username: 'admin',
      role: 'admin',
      teacherId: 1,
      mustChangePassword: false,
      sessionVersion: 0,
    };

    const usersRes = await app.inject({ method: 'GET', url: '/api/auth/users' });
    expect(usersRes.statusCode).toBe(200);
    const list = usersRes.json().users as Array<Record<string, unknown>>;
    const adminRow = list.find((u) => u.username === 'admin');
    const slcRow = list.find((u) => u.username === 'slc');
    const ofjRow = list.find((u) => u.username === 'ofj');
    expect(adminRow).toMatchObject({ email: 'admin@schule.at', hasRecoveryEmail: true });
    expect(slcRow).toMatchObject({ email: null, hasRecoveryEmail: true });
    expect(ofjRow).toMatchObject({ email: null, hasRecoveryEmail: false });

    const meRes = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().email).toBe('admin@schule.at');
  });

  it('lets school leadership set/clear teacher email, writes audit log, and blocks non-admin leadership from editing admin email (403)', async () => {
    activeAuthUser = {
      id: 'u-slc',
      username: 'slc',
      role: 'head_teacher',
      teacherId: 2,
      mustChangePassword: false,
      sessionVersion: 0,
    };

    // Set teacher email (trimmed + lowercased)
    const setRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/users/ofj/email',
      payload: { email: '  O.Fischer@Schule.AT  ' },
    });
    expect(setRes.statusCode).toBe(200);
    expect(setRes.json()).toMatchObject({
      success: true,
      username: 'ofj',
      email: 'o.fischer@schule.at',
      hasRecoveryEmail: true,
    });
    expect(mockState.users.find((u) => u.username === 'ofj')?.email).toBe('o.fischer@schule.at');
    expect(mockState.audit_logs.some((a) => a.action === 'ACCOUNT_EMAIL_UPDATED')).toBe(true);

    // Duplicate email rejected with 409
    const dupRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/users/mho/email',
      payload: { email: 'o.fischer@schule.at' },
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json().error).toContain('bereits von einem anderen Konto');

    // Malformed email rejected with 400
    const badRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/users/mho/email',
      payload: { email: 'nicht-gueltig' },
    });
    expect(badRes.statusCode).toBe(400);

    // Non-admin leadership receives 403 when attempting to modify an admin account email
    const forbidAdminRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/users/admin/email',
      payload: { email: 'other@schule.at' },
    });
    expect(forbidAdminRes.statusCode).toBe(403);

    // Clearing teacher email sets null
    const clearRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/users/ofj/email',
      payload: { email: '' },
    });
    expect(clearRes.statusCode).toBe(200);
    expect(clearRes.json().email).toBeNull();
    expect(mockState.users.find((u) => u.username === 'ofj')?.email).toBeNull();
  });

  it('lets teachers manage their own recovery email via PATCH /api/auth/me/email and immediately use forgot-password without notification subscriptions', async () => {
    activeAuthUser = {
      id: 'u-ofj',
      username: 'ofj',
      role: 'teacher',
      teacherId: 10,
      mustChangePassword: false,
      sessionVersion: 0,
    };

    const saveRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me/email',
      payload: { email: '  O.Fischer@Schule.AT ' },
    });
    expect(saveRes.statusCode).toBe(200);
    expect(saveRes.json()).toEqual({ success: true, email: 'o.fischer@schule.at' });
    expect(mockState.audit_logs.some((a) => a.action === 'SELF_EMAIL_UPDATED')).toBe(true);

    // Trigger forgot-password with no notificationPreferences row
    const forgotRes = await app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      remoteAddress: '10.0.8.1',
      payload: { identifier: 'ofj' },
    });
    expect(forgotRes.statusCode).toBe(200);
    expect(emailMocks.sentMails).toHaveLength(1);
    expect(emailMocks.sentMails[0].to).toEqual(['o.fischer@schule.at']);

    // Duplicate against admin email returns 409
    const dupRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me/email',
      payload: { email: 'ADMIN@schule.at' },
    });
    expect(dupRes.statusCode).toBe(409);

    // Pupils are forbidden (403)
    activeAuthUser = {
      id: 'u-pupil',
      username: 'schueler1',
      role: 'pupil',
      pupilId: 500,
      mustChangePassword: false,
      sessionVersion: 0,
    };
    const pupilRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me/email',
      payload: { email: 'pupil@schule.at' },
    });
    expect(pupilRes.statusCode).toBe(403);

    // Accounts with mustChangePassword cannot call standalone /me/email
    activeAuthUser = {
      id: 'u-mho',
      username: 'mho',
      role: 'teacher',
      teacherId: 11,
      mustChangePassword: true,
      sessionVersion: 0,
    };
    const mustChangeRes = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me/email',
      payload: { email: 'm.hofer@schule.at' },
    });
    expect(mustChangeRes.statusCode).toBe(403);
    expect(mustChangeRes.json().code).toBe('PASSWORD_CHANGE_REQUIRED');
  });
});
