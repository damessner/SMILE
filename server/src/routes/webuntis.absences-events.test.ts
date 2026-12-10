import { describe, expect, it, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { WebUntisClient } from '../lib/webuntis/client.js';

const routeTestState = vi.hoisted(() => ({
  client: null as WebUntisClient | null,
  scopeClassIds: [101, 102, 103] as number[] | null,
}));

vi.mock('../lib/webuntis/client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/webuntis/client.js')>();
  return {
    ...actual,
    getWebUntisClientForUser: vi.fn(async () =>
      routeTestState.client
        ? { client: routeTestState.client, account: 'personal' as const }
        : null,
    ),
  };
});

vi.mock('../lib/webuntis/scope.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/webuntis/scope.js')>();
  return {
    ...actual,
    buildWebUntisScope: vi.fn(async () => ({
      unrestricted: routeTestState.scopeClassIds === null,
      classIds: routeTestState.scopeClassIds,
      teacherId: 242,
    })),
  };
});

const TEST_ENV = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
  SUBMISSION_DEADLINE: '2099-01-01T00:00:00.000Z',
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function createWebUntisFetchMock(handlers: {
  absencesRest?: () => Response;
  absencesRpc?: () => Response;
  classregEventsRpc?: () => Response;
}) {
  const counts = {
    authenticate: 0,
    absencesRest: 0,
    absencesRpc: 0,
    classregEventsRpc: 0,
  };

  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('/api/token/new')) {
      return new Response('test-bearer-token', { status: 200 });
    }

    if (url.includes('/api/rest/view/v1/fls/attendance/students/absences')) {
      counts.absencesRest += 1;
      return handlers.absencesRest ? handlers.absencesRest() : jsonResponse({ data: [] });
    }

    if (url.includes('/jsonrpc.do')) {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
      if (payload.method === 'authenticate') {
        counts.authenticate += 1;
        return jsonResponse(
          { result: { sessionId: 'sess-1', personType: 2, personId: 242 } },
          200,
          { 'set-cookie': 'JSESSIONID=sess-1; Path=/' },
        );
      }
      if (payload.method === 'getTimetableWithAbsences') {
        counts.absencesRpc += 1;
        return handlers.absencesRpc
          ? handlers.absencesRpc()
          : jsonResponse({ result: { periodsWithAbsences: [] } });
      }
      if (payload.method === 'getClassregEvents') {
        counts.classregEventsRpc += 1;
        return handlers.classregEventsRpc
          ? handlers.classregEventsRpc()
          : jsonResponse({ result: [] });
      }
    }

    throw new Error(`Unexpected fetch URL in test: ${url}`);
  });

  return { fetchMock, counts };
}

describe('WebUntis Absences & Events Routes (single upstream fetch per request)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    Object.assign(process.env, TEST_ENV);
    const { buildServer } = await import('../index.js');
    app = await buildServer(async () => ({
      sessionVersion: 0,
      mustChangePassword: false,
      teacherActive: true,
    }));
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    routeTestState.scopeClassIds = [101, 102, 103];
    routeTestState.client = new WebUntisClient({
      server: 'ms-telfs.webuntis.com',
      school: 'ms-telfs',
      user: 'OFJ',
      password: 'secret',
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('GET /api/webuntis/absences makes 1 upstream call for a 3-class teacher, filters strictly, and deduplicates by id', async () => {
    const { fetchMock, counts } = createWebUntisFetchMock({
      absencesRest: () =>
        jsonResponse({
          data: [
            {
              id: 1,
              studentId: 11,
              classId: 101,
              startTime: '0800',
              endTime: '0850',
              reason: 'Krank',
            },
            {
              id: 2,
              studentId: 12,
              classId: 103,
              startTime: '0800',
              endTime: '0850',
              reason: 'Arzt',
            },
            {
              id: 1,
              studentId: 11,
              classId: 101,
              startTime: '0800',
              endTime: '0850',
              reason: 'Duplicate',
            },
            {
              id: 3,
              studentId: 13,
              classId: 999,
              startTime: '0800',
              endTime: '0850',
              reason: 'Other class',
            },
            { id: 4, studentId: 14, startTime: '0800', endTime: '0850', reason: 'Missing classId' },
          ],
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = app.jwt.sign({
      id: '00000000-0000-0000-0000-000000000001',
      role: 'teacher',
      username: 'OFJ',
      teacherId: 242,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/webuntis/absences?date=2026-11-05',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      absences: Array<{ id: number; classId?: number; reason?: string }>;
    };
    expect(body.absences.map((a) => a.id)).toEqual([1, 2]);
    expect(body.absences[0]!.reason).toBe('Krank');
    expect(counts.absencesRest).toBe(1);
    expect(counts.absencesRpc).toBe(0);
  });

  it('GET /api/webuntis/absences makes 0 upstream calls when teacher has empty class scope', async () => {
    routeTestState.scopeClassIds = [];
    const { fetchMock, counts } = createWebUntisFetchMock({});
    vi.stubGlobal('fetch', fetchMock);

    const token = app.jwt.sign({
      id: '00000000-0000-0000-0000-000000000001',
      role: 'teacher',
      username: 'OFJ',
      teacherId: 242,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/webuntis/absences?date=2026-11-05',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ absences: [] });
    expect(counts.authenticate).toBe(0);
    expect(counts.absencesRest).toBe(0);
    expect(counts.absencesRpc).toBe(0);
  });

  it('GET /api/webuntis/events makes 1 upstream RPC call for a 3-class teacher, filters strictly, and deduplicates by id', async () => {
    const { fetchMock, counts } = createWebUntisFetchMock({
      classregEventsRpc: () =>
        jsonResponse({
          result: [
            {
              id: 10,
              date: 20261105,
              time: 930,
              studentId: 11,
              classId: 101,
              categoryId: 2,
              text: 'First',
            },
            {
              id: 11,
              date: 20261105,
              time: 945,
              studentId: 12,
              classId: 102,
              categoryId: 2,
              text: 'Second',
            },
            {
              id: 10,
              date: 20261105,
              time: 930,
              studentId: 11,
              classId: 101,
              categoryId: 2,
              text: 'Duplicate',
            },
            {
              id: 12,
              date: 20261105,
              time: 950,
              studentId: 13,
              classId: 103,
              categoryId: 5,
              text: 'Wrong category',
            },
            {
              id: 13,
              date: 20261105,
              time: 955,
              studentId: 14,
              classId: 999,
              categoryId: 2,
              text: 'Other class',
            },
            {
              id: 14,
              date: 20261105,
              time: 1000,
              studentId: 15,
              categoryId: 2,
              text: 'Missing classId',
            },
          ],
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = app.jwt.sign({
      id: '00000000-0000-0000-0000-000000000001',
      role: 'teacher',
      username: 'OFJ',
      teacherId: 242,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/webuntis/events?categoryId=2',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { events: Array<{ id: number; text: string }> };
    expect(body.events.map((e) => e.id)).toEqual([10, 11]);
    expect(body.events[0]!.text).toBe('First');
    expect(counts.classregEventsRpc).toBe(1);
  });

  it('GET /api/webuntis/events returns empty list when WebUntis denies permission', async () => {
    const { fetchMock, counts } = createWebUntisFetchMock({
      classregEventsRpc: () =>
        jsonResponse({
          error: { code: -8509, message: 'no right for getClassregEvents' },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = app.jwt.sign({
      id: '00000000-0000-0000-0000-000000000001',
      role: 'teacher',
      username: 'OFJ',
      teacherId: 242,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/webuntis/events',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ events: [] });
    expect(counts.classregEventsRpc).toBe(1);
  });
});
