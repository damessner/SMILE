import { beforeEach, describe, expect, it, vi } from 'vitest';

const { smtpState, restoreState, sendMailMock, poolQueryMock, insertValuesMock } = vi.hoisted(
  () => ({
    smtpState: { configured: false },
    restoreState: { active: false },
    sendMailMock: vi.fn(
      async (_mail: { to: string[]; subject: string; text: string; html: string }) => true,
    ),
    poolQueryMock: vi.fn(),
    insertValuesMock: vi.fn(),
  }),
);

vi.mock('../db/index.js', () => ({
  getPool: () => ({
    query: poolQueryMock,
  }),
  db: {
    insert: vi.fn(() => ({
      values: (vals: unknown) => {
        insertValuesMock(vals);
        return {
          onConflictDoNothing: vi.fn(async () => undefined),
        };
      },
    })),
  },
}));

vi.mock('./email.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./email.js')>();
  return {
    ...actual,
    isSmtpConfigured: () => smtpState.configured,
    sendMail: sendMailMock,
  };
});

vi.mock('./restore-lock.js', () => ({
  isRestoreInProgress: () => restoreState.active,
}));

import { sendDueWeeklyDigests } from './notification-digest.js';

// Monday 2026-11-30 08:00 local time (after 07:00)
const MONDAY_MORNING = new Date(2026, 10, 30, 8, 0, 0);

describe('sendDueWeeklyDigests', () => {
  beforeEach(() => {
    smtpState.configured = false;
    restoreState.active = false;
    sendMailMock.mockReset();
    sendMailMock.mockResolvedValue(true);
    poolQueryMock.mockReset();
    insertValuesMock.mockClear();
  });

  it('does nothing when SMTP is not configured', async () => {
    await expect(sendDueWeeklyDigests(new Date('2026-11-03T12:00:00'))).resolves.toBe(0);
  });

  it('deduplicates loadDigest per unique class_id and filters pupils and deactivated non-admin teachers', async () => {
    smtpState.configured = true;

    poolQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            user_id: 'u-active',
            class_id: 3,
            email: 'active-teacher@example.test',
            class_name: '3a',
          },
          { user_id: 'u-admin', class_id: 3, email: 'admin@example.test', class_name: '3a' },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // loadDigest cards for class 3 (once)
      .mockResolvedValueOnce({ rows: [] }); // loadDigest timeouts for class 3 (once)

    const sent = await sendDueWeeklyDigests(MONDAY_MORNING);

    expect(sent).toBe(2);
    // 1 subscription query + 2 digest queries for the 1 unique class_id
    expect(poolQueryMock).toHaveBeenCalledTimes(3);
    const subscriptionSql = String(poolQueryMock.mock.calls[0][0]);
    expect(subscriptionSql).toContain('JOIN users u ON u.id = ns.user_id');
    expect(subscriptionSql).toContain('LEFT JOIN teachers t ON t.id = u.teacher_id');
    expect(subscriptionSql).toContain("u.role <> 'pupil'");
    expect(subscriptionSql).toContain("(u.role = 'admin' OR t.active = true)");

    expect(sendMailMock).toHaveBeenCalledTimes(2);
    expect(sendMailMock.mock.calls.map(([mail]) => mail.to)).toEqual([
      ['active-teacher@example.test'],
      ['admin@example.test'],
    ]);
    expect(sendMailMock.mock.calls[0][0].subject).toBe(sendMailMock.mock.calls[1][0].subject);
    expect(sendMailMock.mock.calls[0][0].text).toBe(sendMailMock.mock.calls[1][0].text);
    expect(sendMailMock.mock.calls[0][0].html).toBe(sendMailMock.mock.calls[1][0].html);
    expect(insertValuesMock).toHaveBeenCalledTimes(2);
    expect(insertValuesMock.mock.calls.map(([vals]) => vals.userId)).toEqual([
      'u-active',
      'u-admin',
    ]);
  });

  it('loads each unique class once across multi-class subscriptions and preserves per-class content', async () => {
    smtpState.configured = true;

    poolQueryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM notification_subscriptions')) {
        return {
          rows: [
            { user_id: 'u-1', class_id: 10, email: 't1@example.test', class_name: '1a' },
            { user_id: 'u-2', class_id: 20, email: 't2@example.test', class_name: '2b' },
            { user_id: 'u-3', class_id: 10, email: 't3@example.test', class_name: '1a' },
            { user_id: 'u-4', class_id: 20, email: 't4@example.test', class_name: '2b' },
            { user_id: 'u-5', class_id: 10, email: 't5@example.test', class_name: '1a' },
          ],
        };
      }
      const classId = params?.[0];
      if (sql.includes('FROM behavior_cards')) {
        return {
          rows:
            classId === 10
              ? [{ pupil_name: 'Anna', type: 'green', count: 2 }]
              : [{ pupil_name: 'Ben', type: 'yellow', count: 1 }],
        };
      }
      if (sql.includes('FROM timeout_incidents')) {
        return {
          rows: classId === 20 ? [{ pupil_name: 'Ben', kind: 'timeout', count: 1 }] : [],
        };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const sent = await sendDueWeeklyDigests(MONDAY_MORNING);

    expect(sent).toBe(5);
    // 1 subscription query + 2 queries * 2 unique classes = 5 queries
    expect(poolQueryMock).toHaveBeenCalledTimes(5);
    expect(sendMailMock).toHaveBeenCalledTimes(5);
    expect(insertValuesMock).toHaveBeenCalledTimes(5);

    const byRecipient = new Map(sendMailMock.mock.calls.map(([mail]) => [mail.to[0], mail]));
    expect(byRecipient.get('t1@example.test')?.subject).toContain('Klasse 1a');
    expect(byRecipient.get('t1@example.test')?.text).toContain('Anna: Grün 2');
    expect(byRecipient.get('t3@example.test')?.html).toBe(byRecipient.get('t1@example.test')?.html);
    expect(byRecipient.get('t5@example.test')?.html).toBe(byRecipient.get('t1@example.test')?.html);

    expect(byRecipient.get('t2@example.test')?.subject).toContain('Klasse 2b');
    expect(byRecipient.get('t2@example.test')?.text).toContain(
      'Ben: Grün 0, Gelb 1, Rot 0, Time-Out 1, Cool-Down 0',
    );
    expect(byRecipient.get('t4@example.test')?.html).toBe(byRecipient.get('t2@example.test')?.html);
  });

  it('bounds parallel SMTP dispatch to 4 concurrent sendMail calls', async () => {
    smtpState.configured = true;

    const subscriptions = Array.from({ length: 10 }, (_, idx) => ({
      user_id: `u-${idx}`,
      class_id: 7,
      email: `teacher-${idx}@example.test`,
      class_name: '4a',
    }));

    poolQueryMock
      .mockResolvedValueOnce({ rows: subscriptions })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    let inFlight = 0;
    let peakInFlight = 0;
    const resolvers: Array<() => void> = [];

    sendMailMock.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          resolvers.push(() => {
            inFlight -= 1;
            resolve(true);
          });
        }),
    );

    const runPromise = sendDueWeeklyDigests(MONDAY_MORNING);

    // Wait for initial batch of workers to enter sendMail.
    await vi.waitFor(() => {
      expect(resolvers.length).toBe(4);
    });
    expect(peakInFlight).toBe(4);

    // Drain remaining calls one by one and verify concurrency never exceeds 4.
    while (resolvers.length > 0) {
      const next = resolvers.shift()!;
      next();
      await Promise.resolve();
      await Promise.resolve();
    }

    const sent = await runPromise;
    expect(sent).toBe(10);
    expect(peakInFlight).toBe(4);
    expect(insertValuesMock).toHaveBeenCalledTimes(10);
  });

  it('isolates per-subscription sendMail false results and thrown errors', async () => {
    smtpState.configured = true;

    poolQueryMock
      .mockResolvedValueOnce({
        rows: [
          { user_id: 'u-ok-1', class_id: 5, email: 'ok1@example.test', class_name: '2a' },
          { user_id: 'u-false', class_id: 5, email: 'false@example.test', class_name: '2a' },
          { user_id: 'u-throw', class_id: 5, email: 'throw@example.test', class_name: '2a' },
          { user_id: 'u-ok-2', class_id: 5, email: 'ok2@example.test', class_name: '2a' },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    sendMailMock.mockImplementation(async (mail) => {
      if (mail.to[0] === 'false@example.test') return false;
      if (mail.to[0] === 'throw@example.test') throw new Error('SMTP connection reset');
      return true;
    });

    const sent = await sendDueWeeklyDigests(MONDAY_MORNING);

    expect(sent).toBe(2);
    expect(sendMailMock).toHaveBeenCalledTimes(4);
    expect(insertValuesMock).toHaveBeenCalledTimes(2);
    expect(insertValuesMock.mock.calls.map(([vals]) => vals.userId).sort()).toEqual([
      'u-ok-1',
      'u-ok-2',
    ]);
  });

  it('stops new sends and skips log writes immediately when a restore starts mid-run', async () => {
    smtpState.configured = true;

    const subscriptions = Array.from({ length: 8 }, (_, idx) => ({
      user_id: `u-${idx}`,
      class_id: 9,
      email: `restore-${idx}@example.test`,
      class_name: '3b',
    }));

    poolQueryMock
      .mockResolvedValueOnce({ rows: subscriptions })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const resolvers: Array<() => void> = [];
    sendMailMock.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolvers.push(() => resolve(true));
        }),
    );

    const runPromise = sendDueWeeklyDigests(MONDAY_MORNING);

    await vi.waitFor(() => {
      expect(resolvers.length).toBe(4);
    });

    // Activate restore lock while the first 4 sends are in flight.
    restoreState.active = true;
    while (resolvers.length > 0) {
      resolvers.shift()!();
    }

    const sent = await runPromise;

    // No further sends beyond the initial 4, and zero notification_digest_log inserts.
    expect(sent).toBe(0);
    expect(sendMailMock).toHaveBeenCalledTimes(4);
    expect(insertValuesMock).not.toHaveBeenCalled();
  });
});
