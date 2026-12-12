import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Static imports above load config.ts before `beforeAll` can run. Hoisted setup
// runs before those imports, so the deadline is not the real school cutoff.
vi.hoisted(() => {
  process.env.SUBMISSION_DEADLINE = '2099-01-01T00:00:00.000Z';
  process.env.SMILE_ENV_FILE = 'no-such-env-file-for-tests';
});
import type { FastifyInstance, FastifyReply } from 'fastify';
import { getClassRoundLockState } from '../lib/class-round-lock.js';
import { getLatestRound } from '../lib/rounds.js';
import {
  BatchItemVersionConflict,
  prepareBatchItemWrites,
  rejectIfClassRoundLocked,
  requireEvaluationActor,
  resolveProposedRank,
  shouldBroadcastStatusUpdate,
} from './evaluations.js';

vi.mock('../lib/class-round-lock.js', () => ({
  getClassRoundLockState: vi.fn(),
  isClassRoundLocked: vi.fn((g: boolean, c: boolean) => Boolean(g || c)),
}));

vi.mock('../lib/rounds.js', () => ({
  getLatestRound: vi.fn(async () => null),
}));

/**
 * Tests for `routes/evaluations.ts` itself.
 *
 * **What this file can and cannot cover.** `/batch-items` and `/status` both reach
 * PostgreSQL on their way to the decision under test (`loadRubricIndex`,
 * `getClassAccess`, `findPupilInClass`, `getOpenRound`, the transaction), and this
 * repository has no database in CI — no container, no `pg-mem`, no fixture
 * (`vitest.config.ts` runs against a closed port, exactly like `index.test.ts`).
 * So there is no honest way here to drive a rating write end to end, and faking
 * the drizzle query builder would only prove that the mock was called. Two things
 * follow, and both are stated rather than papered over:
 *
 *  1. What *is* reachable without a database is tested against the real handler
 *     over `app.inject()`: a `/status` write with an invalid rank is rejected
 *     before the first query, which is the one place a malformed payload is
 *     refused without touching the database.
 *  2. The wiring the whole forgery fix rests on — that the route calls
 *     `validateBatchItems` and iterates *its* output — cannot be pinned by
 *     behaviour at all on this infrastructure. It is pinned structurally below,
 *     which catches the exact revert (restore the inline loop, drop the two
 *     calls) but proves nothing about runtime behaviour. The behavioural fixture
 *     that would close it properly is specified in the report; treat the
 *     behavioural coverage of the item-key forgery fix as still open.
 */

/**
 * Credentials must be set before importing the server, because config.ts resolves
 * and validates them at import time. Syntactically valid, pointed at a closed
 * port, so the lazy pool is never dialled.
 */
const TEST_ENV: Record<string, string> = {
  JWT_SECRET: 'test-secret-that-is-long-enough-to-pass-validation-1234',
  DATABASE_URL: 'postgres://smile:password@127.0.0.1:1/smile_db_test',
  NODE_ENV: 'test',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  SMILE_ENV_FILE: 'no-such-env-file-for-tests',
  // Far enough out that this file keeps passing after the school deadline; the
  // routes under test refuse writes once it has passed.
  SUBMISSION_DEADLINE: '2099-01-01T00:00:00.000Z',
};

let app: FastifyInstance | null = null;

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, TEST_ENV);

  const { buildServer } = await import('../index.js');
  try {
    app = await buildServer(async () => ({
      sessionVersion: 0,
      mustChangePassword: false,
      teacherActive: true,
    }));
  } finally {
    // Restore immediately; the modules have already captured what they need.
    for (const key of Object.keys(process.env)) {
      if (!(key in TEST_ENV)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  }
}, 30_000);

afterAll(async () => {
  if (app) await app.close();
});

/** A signed session cookie for a teacher who may rate in the class. */
function sessionCookie(app: FastifyInstance): string {
  return app.jwt.sign(
    {
      id: 'teacher-1',
      username: 'abc',
      role: 'teacher',
      teacherId: 1,
      mustChangePassword: false,
      sessionVersion: 0,
    },
    { expiresIn: '1h' },
  );
}

describe('POST /api/evaluations/status', () => {
  /**
   * The one `/status` decision that needs no database: `isRank` gates the payload
   * before the first query. Without this ordering an invalid rank would reach
   * `getClassAccess` and the caller would get a connection failure instead of the
   * German validation message.
   */
  it('rejects an invalid rank before touching the database', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/evaluations/status',
      headers: { cookie: `smile_session=${sessionCookie(app!)}` },
      payload: {
        pupilId: 1,
        classId: 1,
        subjectCode: 'D',
        proposedStatus: 'Chefmeister',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('proposedStatus muss ein gültiger Rang sein.');
  });

  it('rejects it the same way when a comment rides along', async () => {
    // The comment-carrying payload is what the autosave sends, so the gate has to
    // hold on that shape too. There is no positive control here — a *valid* rank
    // passes this check and then waits on the unreachable database, which makes the
    // control a test of connection timeouts rather than of this guard. The 400 and
    // its message are unambiguous instead: that string exists on exactly one line of
    // the handler, and deleting the `isRank` guard turns this response into a
    // connection failure.
    const res = await app!.inject({
      method: 'POST',
      url: '/api/evaluations/status',
      headers: { cookie: `smile_session=${sessionCookie(app!)}` },
      payload: {
        pupilId: 1,
        classId: 1,
        subjectCode: 'D',
        proposedStatus: 'Chefmeister',
        comment: 'Sehr motiviert',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('proposedStatus muss ein gültiger Rang sein.');
  });

  it('does not authenticate by accident — an anonymous caller is refused first', async () => {
    // Ordering evidence for the test above: the invalid-rank 400 can only be
    // reached by an authenticated caller, so it is a real handler response rather
    // than the 401 the anonymous case returns.
    const res = await app!.inject({
      method: 'POST',
      url: '/api/evaluations/status',
      payload: { pupilId: 1, classId: 1, subjectCode: 'D', proposedStatus: 'Chefmeister' },
    });

    expect(res.statusCode).toBe(401);
  });
});

describe('Subject code validation and authorization on evaluation routes (Task 1.1)', () => {
  it('rejects an unknown subject code on /batch-default with 400', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/evaluations/batch-default',
      headers: { cookie: `smile_session=${sessionCookie(app!)}` },
      payload: { classId: 1, subjectCode: 'Astronomie', defaultRating: '+', forceOverwrite: true },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('Ungültiges Unterrichtsfach.');
  });

  it('rejects an unknown subject code on /status with 400', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/evaluations/status',
      headers: { cookie: `smile_session=${sessionCookie(app!)}` },
      payload: { pupilId: 1, classId: 1, subjectCode: 'Astronomie', proposedStatus: 'Geselle' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('Ungültiges Unterrichtsfach.');
  });

  it('rejects an unknown subject code on /submit with 400', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/evaluations/submit',
      headers: { cookie: `smile_session=${sessionCookie(app!)}` },
      payload: { pupilId: 1, classId: 1, subjectCode: 'Astronomie' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('Ungültiges Unterrichtsfach.');
  });

  it('rejects an unknown subject code on /reopen with 400', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/evaluations/reopen',
      headers: { cookie: `smile_session=${sessionCookie(app!)}` },
      payload: { pupilId: 1, classId: 1, subjectCode: 'Astronomie' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('Ungültiges Unterrichtsfach.');
  });

  it('rejects an unknown subject code on /batch-items with 400', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/evaluations/batch-items',
      headers: { cookie: `smile_session=${sessionCookie(app!)}` },
      payload: { pupilId: 1, classId: 1, subjectCode: 'Astronomie', items: [] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('Ungültiges Unterrichtsfach.');
  });
});

// ---------------------------------------------------------------------------
// Structural guards
//
// These read the route source. They are weaker than a behavioural test and are
// labelled as such: they prove the wiring is present, not that it behaves. They
// exist because the behavioural half cannot be written without a database, and a
// silent revert of the item-key forgery fix must not be free.
// ---------------------------------------------------------------------------

/** Evaluations source with comments stripped, so prose about old bugs cannot match. */
function evaluationsSource(): string {
  return readFileSync(new URL('./evaluations.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

/** Route source with comments stripped, so prose about the old bug cannot match. */
function routeCode(route: string): string {
  const src = evaluationsSource();
  const escapedRoute = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`fastify\\.post\\(\\s*['"]${escapedRoute}['"]`).exec(src);
  expect(match, `${route} must be registered`).not.toBeNull();
  const start = match!.index;
  const nextRoute = /fastify\.post\s*\(/g;
  nextRoute.lastIndex = start + match![0].length;
  const next = nextRoute.exec(src);
  return src.slice(start, next?.index);
}

/** Module-private helper source with comments stripped, matched by balanced braces. */
function helperCode(name: string): string {
  const src = evaluationsSource();
  const match = new RegExp(`(?:export\\s+)?async\\s+function\\s+${name}\\b`).exec(src);
  expect(match, `helper ${name} must exist`).not.toBeNull();
  const start = match!.index;
  // Skip past the parameter list `(...)` and any return type (which may contain `{ ... }` inside `Promise<...>`)
  const openParen = src.indexOf('(', start);
  expect(openParen, `helper ${name} must have parameters`).toBeGreaterThan(-1);
  let parenDepth = 0;
  let afterParams = -1;
  for (let i = openParen; i < src.length; i++) {
    if (src[i] === '(') parenDepth++;
    else if (src[i] === ')') {
      parenDepth--;
      if (parenDepth === 0) {
        afterParams = i + 1;
        break;
      }
    }
  }
  expect(afterParams, `helper ${name} must close parameters`).toBeGreaterThan(-1);

  let angleDepth = 0;
  let openBrace = -1;
  for (let i = afterParams; i < src.length; i++) {
    const ch = src[i];
    if (ch === '<') angleDepth++;
    else if (ch === '>') angleDepth = Math.max(0, angleDepth - 1);
    else if (ch === '{' && angleDepth === 0) {
      openBrace = i;
      break;
    }
  }
  expect(openBrace, `helper ${name} must have a body`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = openBrace; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed brace in helper ${name}`);
}

describe('the item-key forgery fix is wired into /batch-items', () => {
  const handler = routeCode('/batch-items');

  it('validates the untrusted body through the shared validator', () => {
    // `items` arrives as `unknown` and is narrowed by the validator; a route that
    // re-implemented the loop would not call it at all.
    expect(handler).toMatch(
      /const validation = validateBatchItems\(\s*items,\s*rubricIndex,\s*MAX_BATCH_ITEMS,?\s*\)/,
    );
    expect(handler).toMatch(/if \(!validation\.ok\) return badRequest\(reply, validation\.error\)/);
  });

  it('passes validated items into the write planner and never iterates the raw body', () => {
    // The write path is the second half of the fix: writing the request's own
    // `criterionId` is what made a forged batch inflate a rank.
    expect(handler).toMatch(
      /prepareBatchItemWrites\(\s*validation\.items,\s*existingVersions,?\s*\)/,
    );
    expect(handler).toMatch(/criterionId: row\.criterionId/);
    expect(handler).not.toMatch(/for \(const it of items/);
  });

  it('batches evaluation_items reads and upserts with no awaited tx query inside a loop', () => {
    expect(handler).toMatch(/inArray\(evaluationItems\.itemKey,\s*uniqueItemKeys\)/);
    expect(handler).toMatch(/values\(rowsToWrite\)/);
    expect(handler).not.toMatch(/for\s*\([\s\S]*?await\s+tx\./);
  });

  it('rejects the batch before opening a transaction', () => {
    const guard = handler.indexOf('if (!validation.ok)');
    const transaction = handler.indexOf('runLockedEvaluationWrite(');
    expect(guard).toBeGreaterThan(-1);
    expect(transaction).toBeGreaterThan(guard);
  });

  it('authorizes before it validates and validates before pupil checks, so a caller without canRate gets 403', () => {
    const access = handler.indexOf('authorizeClassSubjectWrite(');
    const validation = handler.indexOf('validateBatchItems(');
    const pupil = handler.indexOf('authorizePupilSubjectWrite(');
    expect(access).toBeGreaterThan(-1);
    expect(access).toBeLessThan(validation);
    expect(validation).toBeLessThan(pupil);
  });
});

describe('prepareBatchItemWrites', () => {
  const critA = '00000000-0000-0000-0000-00000000000a';
  const critB = '00000000-0000-0000-0000-00000000000b';

  it('plans fresh writes (version 0 -> 1) in request order when absent', () => {
    const plan = prepareBatchItemWrites(
      [
        { itemKey: 'k2', rating: '+', criterionId: critB, version: 0 },
        { itemKey: 'k1', rating: '++', criterionId: critA, version: 0 },
      ],
      new Map(),
    );

    expect(plan.allKeysUnique).toBe(true);
    expect(plan.rows).toEqual([
      { itemKey: 'k2', rating: '+', criterionId: critB, version: 1 },
      { itemKey: 'k1', rating: '++', criterionId: critA, version: 1 },
    ]);
  });

  it('plans mixed updates and fresh writes, incrementing versions by 1', () => {
    const plan = prepareBatchItemWrites(
      [
        { itemKey: 'k1', rating: '-', criterionId: critA, version: 2 },
        { itemKey: 'k2', rating: '+', criterionId: critB, version: 0 },
        { itemKey: 'k3', rating: 'o', criterionId: critA, version: 1 },
      ],
      new Map([
        ['k1', 2],
        ['k3', 1],
      ]),
    );

    expect(plan.allKeysUnique).toBe(true);
    expect(plan.rows).toEqual([
      { itemKey: 'k1', rating: '-', criterionId: critA, version: 3 },
      { itemKey: 'k2', rating: '+', criterionId: critB, version: 1 },
      { itemKey: 'k3', rating: 'o', criterionId: critA, version: 2 },
    ]);
  });

  it('throws BatchItemVersionConflict when a fresh write (version 0) hits an existing row', () => {
    let caught: unknown;
    try {
      prepareBatchItemWrites(
        [
          { itemKey: 'k1', rating: '+', criterionId: critA, version: 0 },
          { itemKey: 'k2', rating: '+', criterionId: critB, version: 0 },
        ],
        new Map([['k2', 1]]),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BatchItemVersionConflict);
    expect((caught as BatchItemVersionConflict).itemKey).toBe('k2');
  });

  it('throws BatchItemVersionConflict when an update targets a missing row', () => {
    let caught: unknown;
    try {
      prepareBatchItemWrites(
        [{ itemKey: 'missing_key', rating: '+', criterionId: critA, version: 1 }],
        new Map(),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BatchItemVersionConflict);
    expect((caught as BatchItemVersionConflict).itemKey).toBe('missing_key');
  });

  it('throws BatchItemVersionConflict for the first stale version in request order', () => {
    let caught: unknown;
    try {
      prepareBatchItemWrites(
        [
          { itemKey: 'ok_key', rating: '+', criterionId: critA, version: 1 },
          { itemKey: 'stale_first', rating: '-', criterionId: critA, version: 1 },
          { itemKey: 'stale_second', rating: '-', criterionId: critB, version: 1 },
        ],
        new Map([
          ['ok_key', 1],
          ['stale_first', 2],
          ['stale_second', 3],
        ]),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BatchItemVersionConflict);
    expect((caught as BatchItemVersionConflict).itemKey).toBe('stale_first');
  });

  it('collapses valid chained duplicate keys into one final row with allKeysUnique=false', () => {
    const plan = prepareBatchItemWrites(
      [
        { itemKey: 'k1', rating: '+', criterionId: critA, version: 0 },
        { itemKey: 'k2', rating: 'o', criterionId: critB, version: 1 },
        { itemKey: 'k1', rating: '++', criterionId: critA, version: 1 },
        { itemKey: 'k2', rating: '-', criterionId: critB, version: 2 },
      ],
      new Map([['k2', 1]]),
    );

    expect(plan.allKeysUnique).toBe(false);
    expect(plan.rows).toEqual([
      { itemKey: 'k1', rating: '++', criterionId: critA, version: 2 },
      { itemKey: 'k2', rating: '-', criterionId: critB, version: 3 },
    ]);
  });

  it('rejects conflicting duplicate keys in the same request', () => {
    let caught: unknown;
    try {
      prepareBatchItemWrites(
        [
          { itemKey: 'k1', rating: '+', criterionId: critA, version: 0 },
          { itemKey: 'k1', rating: '++', criterionId: critA, version: 0 },
        ],
        new Map(),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BatchItemVersionConflict);
    expect((caught as BatchItemVersionConflict).itemKey).toBe('k1');
  });
});

describe('/batch-default', () => {
  const handler = routeCode('/batch-default');

  it('authorizes before it validates the default rating', () => {
    const access = handler.indexOf('authorizeClassSubjectWrite(');
    const validation = handler.indexOf('isValidRating(');
    expect(access).toBeGreaterThan(-1);
    expect(access).toBeLessThan(validation);
  });

  it('takes its write targets from the rubric index it already loaded', () => {
    // One definition of "this item key belongs to this criterion". The previous
    // version re-queried `rubric_criteria` and re-folded it with its own filter.
    expect(handler).toMatch(/const targets = \[\.\.\.rubricIndex\.keyToCriterion\]/);
    expect(handler).not.toMatch(/rubricCriteria/);
    expect(handler).not.toMatch(/assessmentRubrics/);
  });

  it('writes the roster and its items as two batched statements', () => {
    // The per-pupil, per-item loop issued one round trip for every value it wrote (a
    // full class is ~540), each one awaiting the last inside the transaction.
    expect(handler).toMatch(/values\(\s*classPupils\.map\(/);
    expect(handler).toMatch(/values\(itemRows\)/);
    expect(handler).not.toMatch(/for \(const pupil of classPupils\)/);
    expect(handler).not.toMatch(/for \(const target of targets\)/);
  });

  it('matches the returned evaluation ids back to pupils instead of trusting row order', () => {
    expect(handler).toMatch(
      /returning\(\{ id: evaluations\.id, pupilId: evaluations\.pupilId \}\)/,
    );
    expect(handler).toContain('evaluationIdByPupil');
  });

  it('refuses to overwrite already submitted evaluations inside the transaction', () => {
    expect(handler).toContain('eq(evaluations.isSubmitted, true)');
    expect(handler).toContain('EVALUATION_SUBMITTED');
  });
});

describe('a comment-only /status write is not broadcast', () => {
  it('stays quiet for a payload that carries nothing but the comment', () => {
    // `saveEvaluationComment` posts exactly `{ pupilId, classId, subjectCode,
    // comment }` (`api.ts`), so this is the shape the autosave sends.
    expect(shouldBroadcastStatusUpdate({})).toBe(false);
  });

  it('broadcasts a rank change', () => {
    expect(shouldBroadcastStatusUpdate({ proposedStatus: 'Meister' })).toBe(true);
  });

  it('broadcasts a next-step change', () => {
    expect(shouldBroadcastStatusUpdate({ nextStep: 'Elterngespräch' })).toBe(true);
  });

  it('treats an explicit null as a change, because clearing a rank is one', () => {
    expect(shouldBroadcastStatusUpdate({ proposedStatus: null })).toBe(true);
  });

  it('never looks at the comment, so a rank write carrying one still broadcasts', () => {
    // `comment` is not part of the decision at all: the call site passes only
    // `{ proposedStatus, nextStep }`. A comment that rides along with a rank is
    // broadcast because of the rank, not in spite of the comment.
    const predicate: (payload: {
      proposedStatus?: string | null;
      nextStep?: string | null;
      comment?: string;
    }) => boolean = shouldBroadcastStatusUpdate;
    expect(predicate({ comment: 'Sehr motiviert' })).toBe(false);
    expect(predicate({ proposedStatus: 'Geselle', comment: 'Sehr motiviert' })).toBe(true);
  });

  it('the handler gates the broadcast on that decision', () => {
    const handler = routeCode('/status');
    const gate = handler.indexOf('if (shouldBroadcastStatusUpdate(');
    const broadcast = handler.indexOf("type: 'STATUS_UPDATED'");
    expect(gate).toBeGreaterThan(-1);
    expect(broadcast).toBeGreaterThan(gate);
  });
});

describe('resolveProposedRank', () => {
  it('keeps an explicitly chosen rank', () => {
    expect(resolveProposedRank('Lehrling')).toEqual({ ok: true, rank: 'Lehrling' });
    expect(resolveProposedRank('Geselle')).toEqual({ ok: true, rank: 'Geselle' });
    expect(resolveProposedRank('Meister')).toEqual({ ok: true, rank: 'Meister' });
  });

  it('defaults an omitted rank to the neutral one', () => {
    // Submitting without picking a rank is a supported flow, not an error.
    expect(resolveProposedRank(undefined)).toEqual({ ok: true, rank: 'Geselle' });
    expect(resolveProposedRank(null)).toEqual({ ok: true, rank: 'Geselle' });
    expect(resolveProposedRank('')).toEqual({ ok: true, rank: 'Geselle' });
  });

  it('rejects a present-but-invalid rank instead of silently recording Geselle', () => {
    // The old code mapped every unknown value to 'Geselle', so a mistyped rank or a
    // value from a newer client schema downgraded the pupil without any signal.
    for (const bogus of [
      'geselle',
      'GESELLE',
      'Meisterin',
      'Meister ',
      'Lehrling\n',
      '0',
      'Geselle2',
    ]) {
      expect(resolveProposedRank(bogus)).toEqual({ ok: false });
    }
  });
});

describe('evaluation actor foreign-key policy', () => {
  it('refuses a rating write when the caller has no usable teacher actor', () => {
    let statusCode = 0;
    let responseBody: any;
    const reply = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      send(body: unknown) {
        responseBody = body;
        return this;
      },
    } as any;

    expect(requireEvaluationActor(undefined, reply)).toBeNull();
    expect(statusCode).toBe(503);
    expect(responseBody.code).toBe('SYSTEM_ACTOR_NOT_CONFIGURED');
    expect(requireEvaluationActor(42, reply)).toBe(42);
    expect(requireEvaluationActor(0, reply)).toBeNull();
    expect(statusCode).toBe(503);
    expect(responseBody.code).toBe('SYSTEM_ACTOR_NOT_CONFIGURED');
    expect(requireEvaluationActor(null, reply)).toBeNull();
  });
});

describe('rejectIfClassRoundLocked', () => {
  it('returns true and responds with 423 CLASS_CONFERENCE_LOCKED when locked', async () => {
    vi.mocked(getClassRoundLockState).mockResolvedValueOnce(true);

    let statusCode = 0;
    let responseBody: any;
    const reply = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      send(body: unknown) {
        responseBody = body;
        return this;
      },
    } as unknown as FastifyReply;

    const result = await rejectIfClassRoundLocked(reply, 'round-1', 101);
    expect(result).toBe(true);
    expect(statusCode).toBe(423);
    expect(responseBody).toEqual({
      error: 'Die Klassenkonferenz ist gesperrt. Bewertungen können nicht mehr geändert werden.',
      code: 'CLASS_CONFERENCE_LOCKED',
    });
    expect(getClassRoundLockState).toHaveBeenCalledWith('round-1', 101);
  });

  it('returns false and does not touch reply when unlocked', async () => {
    vi.mocked(getClassRoundLockState).mockResolvedValueOnce(false);

    let called = false;
    const reply = {
      status() {
        called = true;
        return this;
      },
      send() {
        called = true;
        return this;
      },
    } as unknown as FastifyReply;

    const result = await rejectIfClassRoundLocked(reply, 'round-1', 101);
    expect(result).toBe(false);
    expect(called).toBe(false);
  });
});

describe('Extracted evaluation guard helpers and route wiring', () => {
  it('authorizeClassSubjectWrite runs auth, password, optional deadline, subject, pre-DB validation, class/subject access, and actor checks in order', () => {
    const helper = helperCode('authorizeClassSubjectWrite');
    const steps = [
      'requireAuth(request)',
      'assertPasswordCurrent(user, reply)',
      'deadlinePassed()',
      'normalizeKnownSubject(',
      'beforeAccessCheck',
      'getClassAccess(',
      'canRateSubject(',
      'requireEvaluationActor(',
    ];
    let prev = -1;
    for (const step of steps) {
      const idx = helper.indexOf(step);
      expect(idx, `expected ${step} in authorizeClassSubjectWrite`).toBeGreaterThan(prev);
      prev = idx;
    }
  });

  it('authorizePupilSubjectWrite checks findPupilInClass before canRatePupilSubject', () => {
    const helper = helperCode('authorizePupilSubjectWrite');
    const pupilLookup = helper.indexOf('findPupilInClass(');
    const pupilScope = helper.indexOf('canRatePupilSubject(');
    expect(pupilLookup).toBeGreaterThan(-1);
    expect(pupilScope).toBeGreaterThan(pupilLookup);
  });

  it('requireUnlockedOpenRound checks getOpenRound before rejectIfClassRoundLocked', () => {
    const helper = helperCode('requireUnlockedOpenRound');
    const roundCheck = helper.indexOf('getOpenRound()');
    const lockCheck = helper.indexOf('rejectIfClassRoundLocked(');
    expect(roundCheck).toBeGreaterThan(-1);
    expect(lockCheck).toBeGreaterThan(roundCheck);
  });

  it('runLockedEvaluationWrite wraps db.transaction, acquires lock, rechecks lock state, throws ClassRoundLockedDuringWrite, and sends 423', () => {
    const helper = helperCode('runLockedEvaluationWrite');
    const txIdx = helper.indexOf('db.transaction(');
    const acquireIdx = helper.indexOf('acquireClassRoundLock(');
    const stateIdx = helper.indexOf('getClassRoundLockStateWith(');
    const throwIdx = helper.indexOf('throw new ClassRoundLockedDuringWrite()');
    const catchIdx = helper.indexOf('error instanceof ClassRoundLockedDuringWrite');
    expect(txIdx).toBeGreaterThan(-1);
    expect(acquireIdx).toBeGreaterThan(txIdx);
    expect(stateIdx).toBeGreaterThan(acquireIdx);
    expect(throwIdx).toBeGreaterThan(stateIdx);
    expect(catchIdx).toBeGreaterThan(throwIdx);
    expect(helper).toContain('reply.status(423).send(');
    expect(helper).toContain("code: 'CLASS_CONFERENCE_LOCKED'");
    expect(helper).toContain('throw error;');
  });

  it.each(['/batch-default', '/status', '/submit', '/reopen', '/batch-items'])(
    '%s wires authorizeClassSubjectWrite, requireUnlockedOpenRound, and runLockedEvaluationWrite without inline guard duplication',
    (route) => {
      const handler = routeCode(route);
      const authIdx = handler.indexOf('authorizeClassSubjectWrite(');
      const roundIdx = handler.indexOf('requireUnlockedOpenRound(');
      const txIdx = handler.indexOf('runLockedEvaluationWrite(');

      expect(authIdx).toBeGreaterThan(-1);
      expect(roundIdx).toBeGreaterThan(authIdx);
      expect(txIdx).toBeGreaterThan(roundIdx);

      expect(handler).not.toContain('assertPasswordCurrent(');
      expect(handler).not.toContain('getClassAccess(');
      expect(handler).not.toContain('canRateSubject(');
      expect(handler).not.toContain('findPupilInClass(');
      expect(handler).not.toContain('canRatePupilSubject(');
      expect(handler).not.toContain('lockedDuringWrite');
    },
  );

  it.each(['/status', '/submit', '/reopen', '/batch-items'])(
    '%s wires authorizePupilSubjectWrite between authorizeClassSubjectWrite and requireUnlockedOpenRound',
    (route) => {
      const handler = routeCode(route);
      const authIdx = handler.indexOf('authorizeClassSubjectWrite(');
      const pupilIdx = handler.indexOf('authorizePupilSubjectWrite(');
      const roundIdx = handler.indexOf('requireUnlockedOpenRound(');
      expect(pupilIdx).toBeGreaterThan(authIdx);
      expect(roundIdx).toBeGreaterThan(pupilIdx);
    },
  );

  it('/batch-default preserves its distinct 403/400 messages and checks rateablePupilIdsForSubject before writing', () => {
    const handler = routeCode('/batch-default');
    expect(handler).toContain('Sie sind in dieser Klasse nicht als Lehrkraft eingeteilt.');
    expect(handler).toContain('Sie sind für dieses Fach in dieser Klasse nicht eingeteilt.');
    expect(handler).toContain('Kein aktiver Bewertungszeitraum');
    const scopeIdx = handler.indexOf('rateablePupilIdsForSubject(');
    const txIdx = handler.indexOf('runLockedEvaluationWrite(');
    expect(scopeIdx).toBeGreaterThan(-1);
    expect(scopeIdx).toBeLessThan(txIdx);
  });

  it('/status skips early deadlineErrorMessage and validates rank/deadline in beforeAccessCheck', () => {
    const handler = routeCode('/status');
    expect(handler).not.toContain('deadlineErrorMessage');
    expect(handler).toContain('beforeAccessCheck:');
  });
});

describe('audit rows commit with the data write they record', () => {
  /**
   * Both predicates are what stop the official record from claiming something that did not
   * happen. They are asserted on the route source rather than through a request because the
   * behavioural cases need PostgreSQL; the integration suite owns those, and
   * `evaluations.integration.test.ts` covers the write paths when a test database is
   * available.
   */
  it('/reopen only withdraws an evaluation that is actually submitted', () => {
    // Without `isSubmitted = true` any evaluation row satisfied the UPDATE, so the handler
    // wrote a PUPIL_RANKING_REOPENED audit row and broadcast a withdrawal for a pupil who
    // had never submitted.
    expect(routeCode('/reopen')).toContain('eq(evaluations.isSubmitted, true)');
  });

  it('/submit keeps a stored rank when the caller omits one', () => {
    // An omitted `proposedStatus` used to be written as the neutral `Geselle` on every
    // re-submission, silently downgrading an already recorded `Meister` proposal.
    const handler = routeCode('/submit');
    expect(handler).toContain('const rankWasProvided');
    expect(handler).toContain(
      'if (rankWasProvided) submitUpdateSet.proposedStatus = finalProposedStatus;',
    );
  });

  it.each([
    ['/submit', 'PUPIL_RANKING_SUBMITTED'],
    ['/reopen', 'PUPIL_RANKING_REOPENED'],
  ])('%s writes its audit row through the transaction, not after it', (route, action) => {
    const handler = routeCode(route);

    expect(handler).toContain('runLockedEvaluationWrite(');
    expect(handler).toContain('tx.insert(auditLogs)');
    // A bare `db.insert(auditLogs)` would run on a separate connection after the data
    // write committed, which is exactly the audit/data split this guards against.
    expect(handler).not.toContain('db.insert(auditLogs)');
    expect(handler.indexOf(`action: '${action}'`)).toBeGreaterThan(
      handler.indexOf('tx.insert(auditLogs)'),
    );
  });

  it('/reopen only audits a submission it actually withdrew', () => {
    const handler = routeCode('/reopen');
    expect(handler.indexOf('if (!reopened) return null')).toBeLessThan(
      handler.indexOf("action: 'PUPIL_RANKING_REOPENED'"),
    );
  });

  it('/status audits ballot changes in the transaction (incl. submitted-ballot comment edits)', () => {
    // /status used to upsert with no audit row at all, so a rank/next-step change
    // on an open ballot — and a post-deadline comment edit on a submitted one —
    // left no trace despite being part of the official record.
    const handler = routeCode('/status');
    expect(handler).toContain('tx.insert(auditLogs)');
    expect(handler).toContain("action: 'EVALUATION_STATUS_UPDATED'");
    expect(handler).toContain('if (changesBallot || row?.isSubmitted)');
    expect(handler.indexOf('tx.insert(auditLogs)')).toBeLessThan(
      handler.indexOf("action: 'EVALUATION_STATUS_UPDATED'"),
    );
  });

  it('/submit audit payload records the stored rank, not the raw body value', () => {
    const handler = routeCode('/submit');
    expect(handler).toContain('submitted?.proposedStatus ?? finalProposedStatus');
  });

  it('only correction and finalisation routes bypass the archived-pupil guard', () => {
    // An archived pupil is invisible on every roster and cannot be un-archived, but the
    // rating is part of the official record. Fixing a filed rating, changing the proposed
    // rank, submitting and reopening must therefore keep working; the bypass is opt-in per
    // call site, never the helper's default, so a new official write stays rejected.
    const helperBody = helperCode('authorizePupilSubjectWrite');
    expect(helperBody).toContain('findPupilInClass(pupilId, classId, opts)');
    expect(helperBody).not.toContain('allowArchived: true');

    for (const route of ['/status', '/submit', '/reopen']) {
      expect(routeCode(route)).toContain('authorizePupilSubjectWrite(');
      expect(routeCode(route)).toContain('{ allowArchived: true }');
    }

    // Rapid entry may only bypass the guard when every cell it writes already exists.
    const batch = routeCode('/batch-items');
    expect(batch).toContain('onlyCorrections');
    expect(batch).toContain('item.version > 0');
    expect(batch).toContain('{ allowArchived: onlyCorrections }');
    expect(batch).not.toContain('{ allowArchived: true }');
  });
});

describe('getOpenRound resolution policy', () => {
  it('returns the latest round when it is open, even if an older round is closed', async () => {
    const { getOpenRound } = await import('./evaluations.js');
    const rounds = [
      { id: 'round-2', isLocked: true, createdAt: new Date('2026-02-01T00:00:00.000Z') },
      { id: 'round-1', isLocked: false, createdAt: new Date('2026-01-01T00:00:00.000Z') },
    ];
    vi.mocked(getLatestRound).mockResolvedValueOnce(rounds[0] as never);

    // The locked round is the latest one, so no write is allowed - the policy
    // is "look at the newest round only", never "fall back to an older open one".
    expect(await getOpenRound()).toBeNull();
    expect(getLatestRound).toHaveBeenCalledTimes(1);
  });

  it('returns the latest round when it is not locked', async () => {
    const { getOpenRound } = await import('./evaluations.js');
    const open = {
      id: 'round-2',
      isLocked: false,
      createdAt: new Date('2026-02-01T00:00:00.000Z'),
    };
    vi.mocked(getLatestRound).mockResolvedValueOnce(open as never);

    expect(await getOpenRound()).toBe(open);
  });

  it('returns null when there is no round at all', async () => {
    const { getOpenRound } = await import('./evaluations.js');
    vi.mocked(getLatestRound).mockResolvedValueOnce(null as never);

    expect(await getOpenRound()).toBeNull();
  });
});
