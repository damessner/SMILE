import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const execFileMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: execFileMock }));

type Row = Record<string, unknown>;

const mockState = vi.hoisted(() => ({
  auditEntries: [] as Array<Record<string, unknown>>,
  tableData: new Map<unknown, Row[]>(),
  cursorOffsets: new Map<unknown, number>(),
  inFlight: 0,
  maxInFlight: 0,
  totalSelectQueries: 0,
  queryDelayMs: 5,
  pauseAtQueryNumber: null as number | null,
  pauseEntered: null as (() => void) | null,
  pauseGate: null as Promise<void> | null,
  failOnTable: null as unknown,
  orderByCalls: 0,
  whereCalls: 0,
}));

vi.mock('../db/index.js', async (importOriginal) => {
  return {
    ...(await importOriginal<typeof import('../db/index.js')>()),
    db: {
      insert: () => ({
        values: async (data: Record<string, unknown>) => {
          mockState.auditEntries.push(data);
          return [data];
        },
      }),
      select: () => ({
        from: (table: unknown) => {
          let hasWhere = false;
          const runQuery = async (limitVal?: number): Promise<Row[]> => {
            mockState.totalSelectQueries += 1;
            const queryNum = mockState.totalSelectQueries;
            mockState.inFlight += 1;
            if (mockState.inFlight > mockState.maxInFlight) {
              mockState.maxInFlight = mockState.inFlight;
            }
            try {
              if (mockState.pauseAtQueryNumber === queryNum && mockState.pauseGate) {
                mockState.pauseEntered?.();
                await mockState.pauseGate;
              }
              if (mockState.queryDelayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, mockState.queryDelayMs));
              }
              if (mockState.failOnTable && mockState.failOnTable === table) {
                throw new Error('simulated mid-export database failure');
              }
              const rows = mockState.tableData.get(table) ?? [];
              if (typeof limitVal === 'number') {
                const start = hasWhere ? (mockState.cursorOffsets.get(table) ?? 0) : 0;
                const slice = rows.slice(start, start + limitVal);
                mockState.cursorOffsets.set(table, start + slice.length);
                return slice;
              }
              return rows;
            } finally {
              mockState.inFlight -= 1;
            }
          };

          const chain: {
            where: (cond: unknown) => typeof chain;
            orderBy: (...ords: unknown[]) => typeof chain;
            limit: (n: number) => Promise<Row[]>;
            then: PromiseLike<Row[]>['then'];
          } = {
            where(_cond: unknown) {
              hasWhere = true;
              mockState.whereCalls += 1;
              return chain;
            },
            orderBy(..._ords: unknown[]) {
              mockState.orderByCalls += 1;
              return chain;
            },
            limit(n: number) {
              return runQuery(n);
            },
            // biome-ignore lint/suspicious/noThenProperty: Drizzle query chain mock implements PromiseLike
            then(onfulfilled, onrejected) {
              return runQuery().then(onfulfilled, onrejected);
            },
          };

          return chain;
        },
      }),
    },
    getPool: () => ({
      query: async () => ({ rows: [] }),
    }),
    runMigrations: async () => undefined,
  };
});

import * as schema from '../db/schema.js';
import { resetRestoreGateForTests } from '../lib/restore-lock.js';
import {
  defaultRollbackRunner,
  resetJsonExportGuardForTests,
  setExportBatchSizeForTests,
  setRestoreRunnerForTests,
  setRollbackRunnerForTests,
} from './backup.js';

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
};

let app: FastifyInstance | null = null;
let testBackupDir = '';

function getApp(): FastifyInstance {
  if (!app) throw new Error('Fastify test instance not initialized');
  return app;
}

type ExecFileCallback = (err: Error | null, stdout: string, stderr: string) => void;

beforeAll(async () => {
  testBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smile-export-stream-test-'));
  process.env.BACKUP_DIR = testBackupDir;

  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const { buildServer } = await import('../index.js');
  try {
    app = await buildServer(async () => ({
      sessionVersion: 0,
      mustChangePassword: false,
      teacherActive: true,
    }));
    await app.ready();
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in TEST_ENV)) delete process.env[key];
    }
    Object.assign(process.env, saved, { BACKUP_DIR: testBackupDir });
  }
}, 30_000);

afterAll(async () => {
  if (app) await app.close();
  setRestoreRunnerForTests(null);
  setRollbackRunnerForTests(null);
  setExportBatchSizeForTests(null);
  resetJsonExportGuardForTests();
  try {
    fs.rmSync(testBackupDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup
  }
});

function createAdminToken(): string {
  return getApp().jwt.sign(
    {
      id: 'user-admin',
      username: 'admin_user',
      role: 'admin',
      teacherId: 1,
      mustChangePassword: false,
      sessionVersion: 0,
    },
    { expiresIn: '1h' },
  );
}

describe('Backup streaming export & async filesystem regressions', () => {
  beforeEach(() => {
    mockState.auditEntries.length = 0;
    mockState.tableData.clear();
    mockState.cursorOffsets.clear();
    mockState.inFlight = 0;
    mockState.maxInFlight = 0;
    mockState.totalSelectQueries = 0;
    mockState.queryDelayMs = 5;
    mockState.pauseAtQueryNumber = null;
    mockState.pauseEntered = null;
    mockState.pauseGate = null;
    mockState.failOnTable = null;
    mockState.orderByCalls = 0;
    mockState.whereCalls = 0;
    execFileMock.mockReset();
    setExportBatchSizeForTests(null);
    setRestoreRunnerForTests(null);
    setRollbackRunnerForTests(null);
    resetJsonExportGuardForTests();
    resetRestoreGateForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.BACKUP_ENCRYPTION_PASSPHRASE;
  });

  it('never exceeds 1 in-flight database query during GET /api/backup/export-json', async () => {
    mockState.queryDelayMs = 8;

    const res = await getApp().inject({
      method: 'GET',
      url: '/api/backup/export-json',
      cookies: { smile_session: createAdminToken() },
    });

    expect(res.statusCode).toBe(200);
    // Regression guard: fails immediately if Promise.all (22 concurrent queries) is restored.
    expect(mockState.maxInFlight).toBe(1);
    expect(mockState.totalSelectQueries).toBeGreaterThanOrEqual(22);
    expect(mockState.inFlight).toBe(0);
  });

  it('streams paginated cursor batches across all 22 tables, preserves headers/schema, and audits counts after reads', async () => {
    setExportBatchSizeForTests(2);
    mockState.queryDelayMs = 0;

    mockState.tableData.set(schema.teachers, [
      { id: 1, shortName: 'A', fullName: 'Teacher A', active: true },
      { id: 2, shortName: 'B', fullName: 'Teacher B', active: true },
      { id: 3, shortName: 'C', fullName: 'Teacher C', active: true },
    ]);
    mockState.tableData.set(schema.pupils, [
      { id: 10, classId: 1, fullName: 'Pupil 10', isArchived: false },
      { id: 11, classId: 1, fullName: 'Pupil 11', isArchived: false },
      { id: 12, classId: 1, fullName: 'Pupil 12', isArchived: false },
      { id: 13, classId: 1, fullName: 'Pupil 13', isArchived: false },
      { id: 14, classId: 1, fullName: 'Pupil 14', isArchived: false },
    ]);
    mockState.tableData.set(schema.notificationSubscriptions, [
      { userId: '00000000-0000-0000-0000-000000000001', classId: 1, green: true },
      { userId: '00000000-0000-0000-0000-000000000001', classId: 2, green: false },
      { userId: '00000000-0000-0000-0000-000000000002', classId: 1, green: true },
    ]);
    mockState.tableData.set(schema.auditLogs, [
      { id: 100, action: 'A1' },
      { id: 101, action: 'A2' },
      { id: 102, action: 'A3' },
      { id: 103, action: 'A4' },
    ]);

    const res = await getApp().inject({
      method: 'GET',
      url: '/api/backup/export-json',
      cookies: { smile_session: createAdminToken() },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="smile-backup-.*\.json"$/,
    );

    const body = res.json();
    expect(body.version).toBe('2.0.0');
    expect(body.exportedBy).toBe('admin_user');
    expect(body.school).toBe('MS Telfs Weissenbach');
    expect(body.note).toBe('Enthaelt keine Passwort-Hashes. Zeitstempel sind UTC.');
    expect(body.data.teachers).toHaveLength(3);
    expect(body.data.pupils).toHaveLength(5);
    expect(body.data.notificationSubscriptions).toHaveLength(3);
    expect(body.data.auditLogs).toHaveLength(4);
    expect(mockState.orderByCalls).toBeGreaterThanOrEqual(22);
    expect(mockState.whereCalls).toBeGreaterThanOrEqual(5);
    expect(mockState.maxInFlight).toBe(1);

    // Audit row is inserted after all table reads with exact streamed row counts.
    expect(mockState.auditEntries).toHaveLength(1);
    expect(mockState.auditEntries[0]).toMatchObject({
      action: 'FULL_DATA_EXPORTED',
      entity: 'system',
      entityId: 'backup',
      payload: {
        pupils: 5,
        teachers: 3,
        evaluations: 0,
        behaviorCards: 0,
        auditRowsIncluded: 4,
      },
    });
  });

  it('rejects an overlapping GET /api/backup/export-json request with HTTP 409 and releases the guard after completion', async () => {
    let releaseFirstExport!: () => void;
    let enteredPause!: () => void;
    const pausedPromise = new Promise<void>((resolve) => {
      enteredPause = resolve;
    });

    mockState.queryDelayMs = 0;
    mockState.pauseAtQueryNumber = 2;
    mockState.pauseEntered = enteredPause;
    mockState.pauseGate = new Promise<void>((resolve) => {
      releaseFirstExport = resolve;
    });

    const token = createAdminToken();
    const firstPromise = getApp().inject({
      method: 'GET',
      url: '/api/backup/export-json',
      cookies: { smile_session: token },
    });

    await pausedPromise;

    const secondRes = await getApp().inject({
      method: 'GET',
      url: '/api/backup/export-json',
      cookies: { smile_session: token },
    });

    expect(secondRes.statusCode).toBe(409);
    expect(secondRes.json().error).toContain('Datenexport läuft bereits');

    releaseFirstExport();
    const firstRes = await firstPromise;
    expect(firstRes.statusCode).toBe(200);

    // Guard must be released so a subsequent export succeeds.
    mockState.pauseAtQueryNumber = null;
    mockState.pauseGate = null;
    const thirdRes = await getApp().inject({
      method: 'GET',
      url: '/api/backup/export-json',
      cookies: { smile_session: token },
    });
    expect(thirdRes.statusCode).toBe(200);
  });

  it('skips FULL_DATA_EXPORTED audit insert and releases the export guard when a table read fails mid-export', async () => {
    mockState.queryDelayMs = 0;
    mockState.failOnTable = schema.evaluations;

    const token = createAdminToken();
    try {
      const failedRes = await getApp().inject({
        method: 'GET',
        url: '/api/backup/export-json',
        cookies: { smile_session: token },
      });
      // If light-my-request resolves with a truncated stream, it must not be valid complete JSON.
      expect(() => JSON.parse(failedRes.body)).toThrow();
    } catch {
      // Stream destruction may reject app.inject() directly, which is also expected.
    }

    expect(mockState.auditEntries).toHaveLength(0);

    // Export guard must have been released on error so the next export succeeds.
    mockState.failOnTable = null;
    const recoveryRes = await getApp().inject({
      method: 'GET',
      url: '/api/backup/export-json',
      cookies: { smile_session: token },
    });
    expect(recoveryRes.statusCode).toBe(200);
    expect(mockState.auditEntries).toHaveLength(1);
    expect(mockState.auditEntries[0].action).toBe('FULL_DATA_EXPORTED');
  });

  it('performs zero synchronous fs.*Sync calls in listBackupsHandler, POST /api/backup/restore, and defaultRollbackRunner', async () => {
    const dumpFile = path.join(testBackupDir, 'async_check_2026-10-12.dump');
    const encFile = path.join(testBackupDir, 'async_check_2026-10-12.dump.enc');
    const safetyFile = path.join(testBackupDir, 'safety_check.dump');
    await fsPromises.writeFile(dumpFile, 'dummy dump');
    await fsPromises.writeFile(encFile, 'dummy ciphertext');
    await fsPromises.writeFile(safetyFile, 'dummy safety');

    // Spy on every synchronous fs method after test fixtures are created.
    const existsSpy = vi.spyOn(fs, 'existsSync');
    const readdirSpy = vi.spyOn(fs, 'readdirSync');
    const statSpy = vi.spyOn(fs, 'statSync');
    const mkdirSpy = vi.spyOn(fs, 'mkdirSync');
    const writeFileSpy = vi.spyOn(fs, 'writeFileSync');
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync');

    const token = createAdminToken();

    // 1. listBackupsHandler (populated dir)
    const listRes = await getApp().inject({
      method: 'GET',
      url: '/api/backup/list',
      cookies: { smile_session: token },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().backups.length).toBeGreaterThanOrEqual(2);

    // 2. listBackupsHandler (missing dir -> ENOENT handled asynchronously)
    const originalBackupDir = process.env.BACKUP_DIR;
    process.env.BACKUP_DIR = path.join(testBackupDir, 'does-not-exist');
    const missingListRes = await getApp().inject({
      method: 'GET',
      url: '/api/backup/list',
      cookies: { smile_session: token },
    });
    expect(missingListRes.statusCode).toBe(200);
    expect(missingListRes.json().backups).toEqual([]);
    process.env.BACKUP_DIR = originalBackupDir;

    // 3. POST /api/backup/restore (unencrypted)
    setRestoreRunnerForTests(async () => ({ safetyCreated: true }));
    const restoreRes = await getApp().inject({
      method: 'POST',
      url: '/api/backup/restore',
      cookies: { smile_session: token },
      payload: { backupId: path.basename(dumpFile) },
    });
    expect(restoreRes.statusCode).toBe(200);

    // 4. POST /api/backup/restore (encrypted: exercises tempDecryptedPath 0o600 writeFile + finally unlink)
    process.env.BACKUP_ENCRYPTION_PASSPHRASE = 'test-passphrase-for-async-check';
    let observedTempMode: number | null = null;
    execFileMock.mockImplementation(
      (_cmd: string, args: string[], _opts: unknown, cb: ExecFileCallback) => {
        const outIdx = args.indexOf('-out');
        if (outIdx !== -1 && args[outIdx + 1]) {
          fsPromises
            .stat(args[outIdx + 1])
            .then((st) => {
              observedTempMode = st.mode & 0o777;
              cb(null, '', '');
            })
            .catch((err: Error) => cb(err, '', ''));
          return {};
        }
        cb(null, '', '');
        return {};
      },
    );

    const encRestoreRes = await getApp().inject({
      method: 'POST',
      url: '/api/backup/restore',
      cookies: { smile_session: token },
      payload: { backupId: path.basename(encFile) },
    });
    expect(encRestoreRes.statusCode).toBe(200);
    // NTFS does not enforce POSIX permission bits (returns 0o666 for newly written files).
    expect(observedTempMode).toBe(process.platform === 'win32' ? 0o666 : 0o600);

    // 5. defaultRollbackRunner (existing safety file & missing safety file)
    execFileMock.mockImplementation(
      (_cmd: string, _args: string[], _opts: unknown, cb: ExecFileCallback) => {
        cb(null, '', '');
        return {};
      },
    );
    await expect(
      defaultRollbackRunner('postgres://smile:password@127.0.0.1:1/smile_db_test', safetyFile),
    ).resolves.toBeUndefined();
    await expect(
      defaultRollbackRunner(
        'postgres://smile:password@127.0.0.1:1/smile_db_test',
        path.join(testBackupDir, 'missing-safety.dump'),
      ),
    ).rejects.toThrow('Sicherheitskopie');

    // Assert zero synchronous fs calls across all three paths.
    expect(existsSpy).not.toHaveBeenCalled();
    expect(readdirSpy).not.toHaveBeenCalled();
    expect(statSpy).not.toHaveBeenCalled();
    expect(mkdirSpy).not.toHaveBeenCalled();
    expect(writeFileSpy).not.toHaveBeenCalled();
    expect(unlinkSpy).not.toHaveBeenCalled();
  });
});
