import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
};

let app: FastifyInstance | null = null;
let tempClientDist: string | null = null;
const sessionStateReader = vi.fn(async (_userId: string) => ({
  sessionVersion: 0,
  mustChangePassword: false,
  teacherActive: true,
}));

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  // Provide a minimal client dist dir so the static fallback handler is also active
  // and we can prove unmatched /docs paths return 404 rather than SPA index.html.
  tempClientDist = fs.mkdtempSync(path.join(os.tmpdir(), 'smile-docs-test-dist-'));
  fs.writeFileSync(
    path.join(tempClientDist, 'index.html'),
    '<!DOCTYPE html><html><body>SPA</body></html>',
  );

  const { buildServer } = await import('../index.js');
  try {
    app = await buildServer(sessionStateReader, { clientDistPath: tempClientDist });
    await app.ready();
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in TEST_ENV)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  }
}, 30_000);

afterAll(async () => {
  if (app) await app.close();
  if (tempClientDist) fs.rmSync(tempClientDist, { recursive: true, force: true });
});

describe('GET /docs/:filename', () => {
  it('serves all four allowlisted documentation files without authentication', async () => {
    const cases: Array<{ filename: string; contentType: string; expectedPrefix: string }> = [
      {
        filename: 'SMILE_Benutzerhandbuch.pdf',
        contentType: 'application/pdf',
        expectedPrefix: '%PDF',
      },
      {
        filename: 'SMILE_Bewertungs_Guide.pdf',
        contentType: 'application/pdf',
        expectedPrefix: '%PDF',
      },
      {
        filename: 'support.html',
        contentType: 'text/html; charset=utf-8',
        expectedPrefix: '<!DOCTYPE html>',
      },
      {
        filename: 'privacy.html',
        contentType: 'text/html; charset=utf-8',
        expectedPrefix: '<!DOCTYPE html>',
      },
    ];

    for (const { filename, contentType, expectedPrefix } of cases) {
      const res = await app!.inject({ method: 'GET', url: `/docs/${filename}` });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe(contentType);
      expect(res.rawPayload.subarray(0, expectedPrefix.length).toString('utf8')).toBe(
        expectedPrefix,
      );
      if (contentType === 'application/pdf') {
        expect(res.headers['content-disposition']).toBe(`inline; filename="${filename}"`);
      }
    }
  });

  it('returns 404 for internal docs, unknown files, and path traversal attempts', async () => {
    const blockedUrls = [
      '/docs/SECURITY.md',
      '/docs/BACKUP.md',
      '/docs/smile-internal-ca.crt',
      '/docs/nonexistent.pdf',
      '/docs/constructor',
      '/docs/toString',
      '/docs/..%2Fpackage.json',
      '/docs/%2e%2e%2fpackage.json',
      '/docs/..%2F..%2Fetc%2Fpasswd',
      '/docs/archive/anything.md',
      '/docs',
      '/docs/',
    ];

    for (const url of blockedUrls) {
      const res = await app!.inject({ method: 'GET', url });
      expect(res.statusCode, `expected 404 for ${url}`).toBe(404);
      expect(res.body).not.toContain('<body>SPA</body>');
    }
  });
});
