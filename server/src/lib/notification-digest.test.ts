import { beforeEach, describe, expect, it, vi } from 'vitest';

const { smtpState, sendMailMock, poolQueryMock, insertValuesMock } = vi.hoisted(() => ({
  smtpState: { configured: false },
  sendMailMock: vi.fn(
    async (_mail: { to: string[]; subject: string; text: string; html: string }) => true,
  ),
  poolQueryMock: vi.fn(),
  insertValuesMock: vi.fn(),
}));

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

import { sendDueWeeklyDigests } from './notification-digest.js';

describe('sendDueWeeklyDigests', () => {
  beforeEach(() => {
    smtpState.configured = false;
    sendMailMock.mockClear();
    poolQueryMock.mockReset();
    insertValuesMock.mockClear();
  });

  it('does nothing when SMTP is not configured', async () => {
    await expect(sendDueWeeklyDigests(new Date('2026-11-03T12:00:00'))).resolves.toBe(0);
  });

  it('joins users and teachers and filters out pupils and deactivated non-admin teachers', async () => {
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
      .mockResolvedValueOnce({ rows: [] }) // loadDigest cards for u-active
      .mockResolvedValueOnce({ rows: [] }) // loadDigest timeouts for u-active
      .mockResolvedValueOnce({ rows: [] }) // loadDigest cards for u-admin
      .mockResolvedValueOnce({ rows: [] }); // loadDigest timeouts for u-admin

    // Monday 2026-11-30 08:00 local time (after 07:00)
    const sent = await sendDueWeeklyDigests(new Date(2026, 10, 30, 8, 0, 0));

    expect(sent).toBe(2);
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
    expect(insertValuesMock).toHaveBeenCalledTimes(2);
    expect(insertValuesMock.mock.calls.map(([vals]) => vals.userId)).toEqual([
      'u-active',
      'u-admin',
    ]);
  });
});
