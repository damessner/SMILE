import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const TAG_A = '11111111-1111-4111-8111-111111111111';
const TAG_B = '22222222-2222-4222-8222-222222222222';
const TAG_ARCHIVED = '33333333-3333-4333-8333-333333333333';

interface TagRow {
  id: string;
  targetType: string;
  label: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const state = vi.hoisted(() => ({
  tags: [] as TagRow[],
  auditWrites: [] as Array<Record<string, unknown>>,
}));

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();
  const { getTableName } = await import('drizzle-orm');

  const tableName = (table: unknown): string | null => {
    try {
      return getTableName(table as never);
    } catch {
      return null;
    }
  };

  const api = {
    select: (cols?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const name = tableName(table);
        const makeResult = (rows: TagRow[]) => {
          if (cols && 'maxSort' in cols) {
            const max = rows.reduce((acc, r) => Math.max(acc, r.sortOrder), 0);
            return [{ maxSort: max }];
          }
          return rows;
        };
        return {
          where: () => ({
            orderBy: async () => (name === 'behavior_tags' ? [...state.tags] : []),
            limit: async () => (name === 'behavior_tags' ? state.tags.slice(0, 1) : []),
            // biome-ignore lint/suspicious/noThenProperty: Drizzle query builder mock implements a thenable so callers can await it directly.
            then: (resolve: (v: unknown) => void) => resolve(makeResult(state.tags)),
          }),
          orderBy: async () => (name === 'behavior_tags' ? [...state.tags] : []),
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>) => {
        const name = tableName(table);
        if (name === 'audit_logs') {
          state.auditWrites.push(values);
          return Promise.resolve(undefined);
        }
        const created: TagRow = {
          id: '44444444-4444-4444-8444-444444444444',
          targetType: String(values.targetType),
          label: String(values.label),
          isActive: values.isActive !== false,
          sortOrder: Number(values.sortOrder ?? 10),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.tags.push(created);
        return {
          returning: async () => [created],
        };
      },
    }),
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: () => {
          const name = tableName(table);
          const updated =
            name === 'behavior_tags' && state.tags[0] ? Object.assign(state.tags[0], values) : null;
          return {
            returning: async () => (updated ? [updated] : []),
            // biome-ignore lint/suspicious/noThenProperty: Drizzle query builder mock implements a thenable so callers can await it directly.
            then: (resolve: (v: unknown) => void) => resolve(undefined),
          };
        },
      }),
    }),
  };

  return {
    ...actual,
    db: {
      ...api,
      transaction: async (fn: (tx: typeof api) => Promise<unknown>) => fn(api),
    },
  };
});

vi.mock('../ws/live-sync.js', () => ({
  broadcastToClass: vi.fn(),
  closeUserWebSockets: vi.fn(),
  resetLiveSyncForTests: vi.fn(),
}));

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://test:test@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  SMILE_ENV_FILE: 'no-such-env-file-for-behavior-tags-tests',
  CORS_ALLOWED_ORIGINS: '',
};

let app: FastifyInstance;
let savedEnv: NodeJS.ProcessEnv;

function cookieFor(role: 'admin' | 'head_teacher' | 'teacher') {
  return `smile_session=${app.jwt.sign({
    id: `${role}-1`,
    username: role,
    role,
    teacherId: role === 'admin' ? undefined : 10,
    mustChangePassword: false,
    sessionVersion: 0,
  })}`;
}

beforeAll(async () => {
  savedEnv = { ...process.env };
  Object.assign(process.env, TEST_ENV);
  const { buildServer } = await import('../index.js');
  app = await buildServer(async (userId) => ({
    sessionVersion: 0,
    mustChangePassword: false,
    teacherActive: true,
    role: userId.startsWith('admin')
      ? 'admin'
      : userId.startsWith('head_teacher')
        ? 'head_teacher'
        : 'teacher',
  }));
  await app.ready();
}, 30_000);

afterAll(async () => {
  await app?.close();
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
});

beforeEach(() => {
  state.auditWrites = [];
  state.tags = [
    {
      id: TAG_A,
      targetType: 'green',
      label: 'Vorbildliches Engagement',
      isActive: true,
      sortOrder: 10,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: TAG_B,
      targetType: 'green',
      label: 'Herausragende Mitarbeit',
      isActive: true,
      sortOrder: 20,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: TAG_ARCHIVED,
      targetType: 'green',
      label: 'Alter Tag',
      isActive: false,
      sortOrder: 30,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
});

describe('behavior-tags routes', () => {
  it('lists behavior tags for authenticated teachers', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/behavior-tags?targetType=green',
      headers: { cookie: cookieFor('teacher') },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.tags)).toBe(true);
    expect(body.tags.length).toBeGreaterThan(0);
  });

  it('forbids regular teachers from creating, editing, reordering, or archiving tags', async () => {
    const cookie = cookieFor('teacher');

    const postRes = await app.inject({
      method: 'POST',
      url: '/api/behavior-tags',
      headers: { cookie },
      payload: { targetType: 'green', label: 'Unbefugt' },
    });
    expect(postRes.statusCode).toBe(403);

    const putRes = await app.inject({
      method: 'PUT',
      url: `/api/behavior-tags/${TAG_A}`,
      headers: { cookie },
      payload: { label: 'Umbenannt' },
    });
    expect(putRes.statusCode).toBe(403);

    const reorderRes = await app.inject({
      method: 'POST',
      url: '/api/behavior-tags/reorder',
      headers: { cookie },
      payload: { targetType: 'green', orderedIds: [TAG_B, TAG_A] },
    });
    expect(reorderRes.statusCode).toBe(403);

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/behavior-tags/${TAG_A}`,
      headers: { cookie },
    });
    expect(delRes.statusCode).toBe(403);
  });

  it('allows head_teacher and admin to create a new tag and rejects unknown body fields', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/behavior-tags',
      headers: { cookie: cookieFor('head_teacher') },
      payload: { targetType: 'green', label: 'Konstruktive Gruppenarbeit' },
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json().tag.label).toBe('Konstruktive Gruppenarbeit');
    expect(state.auditWrites.length).toBe(1);

    const badRes = await app.inject({
      method: 'POST',
      url: '/api/behavior-tags',
      headers: { cookie: cookieFor('admin') },
      payload: { targetType: 'green', label: 'Test', extraField: true },
    });
    expect(badRes.statusCode).toBe(400);
  });

  it('soft-archives tags on DELETE (sets isActive = false instead of deleting)', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/behavior-tags/${TAG_A}`,
      headers: { cookie: cookieFor('admin') },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().tag.isActive).toBe(false);
    expect(state.tags.find((t) => t.id === TAG_A)?.isActive).toBe(false);
  });

  it('reorders tags within a targetType category', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/behavior-tags/reorder',
      headers: { cookie: cookieFor('admin') },
      payload: { targetType: 'green', orderedIds: [TAG_B, TAG_A] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
  });
});
