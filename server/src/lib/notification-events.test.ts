import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMailMock, selectMock, selectResults, capturedWheres, configState } = vi.hoisted(() => ({
  sendMailMock: vi.fn(async (_mail: { to: string[]; subject: string; text: string; html: string }) => true),
  selectMock: vi.fn(),
  selectResults: { queue: [] as unknown[][] },
  capturedWheres: [] as unknown[],
  configState: {
    leadershipTo: ['slc@ms-telfs.at', 'med@ms-telfs.at'],
  },
}));

function nextSelectResult() {
  return selectResults.queue.shift() ?? [];
}

function makeSelectChain() {
  const result = nextSelectResult();
  const chain: any = Promise.resolve(result);
  chain.from = () => chain;
  chain.innerJoin = () => chain;
  chain.leftJoin = () => chain;
  chain.where = (cond: unknown) => {
    capturedWheres.push(cond);
    return chain;
  };
  chain.orderBy = () => chain;
  chain.limit = () => chain;
  return chain;
}

vi.mock('../config.js', () => ({
  config: {
    teams: { appUrl: 'https://smile.example.test' },
    email: {
      get leadershipTo() {
        return configState.leadershipTo;
      },
    },
  },
}));

vi.mock('../db/index.js', () => ({
  db: {
    select: selectMock.mockImplementation(() => makeSelectChain()),
  },
}));

vi.mock('./email.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./email.js')>();
  return {
    ...actual,
    isSmtpConfigured: () => true,
    sendMail: sendMailMock,
  };
});

import {
  buildEventEmail,
  buildTimeoutEscalationEmail,
  buildTimeoutEscalationUpdateEmail,
  queueClassEventNotification,
  queueClassEventNotifications,
  queueTimeoutEscalationNotification,
  queueTimeoutEscalationUpdateNotification,
} from './notification-events.js';

const base = {
  classId: 3,
  pupilName: 'Anna Muster',
  teacherId: 42,
  note: 'Störte den Unterricht trotz Ermahnung.',
  occurredAt: new Date('2026-11-03T10:00:00Z'),
};

const sampleHistory = [
  {
    sentAt: new Date('2026-11-24T09:15:00Z'),
    teacherName: 'Max Mustermann',
    taskAssignment: 'Aufgabe fertigstellen',
    retroactive: false,
  },
  {
    sentAt: new Date('2026-11-10T08:05:00Z'),
    teacherName: 'Anna Beispiel',
    taskAssignment: 'Nachtrag: Störung',
    retroactive: true,
  },
  {
    sentAt: new Date('2026-10-15T10:30:00Z'),
    teacherName: 'Peter Huber',
    taskAssignment: 'Wiederholtes Stören',
    retroactive: false,
  },
];

describe('buildEventEmail', () => {
  it.each([
    ['green', 'Grüne Karte'],
    ['yellow', 'Gelbe Karte'],
    ['red', 'Rote Karte'],
    ['timeout', 'Time-Out'],
    ['cooldown', 'Cool-Down'],
  ] as const)('labels a %s event as %s', (type, label) => {
    const mail = buildEventEmail({ ...base, type }, '3a', 'Lehrerin Beispiel (LBE)');

    expect(mail.subject).toContain(label);
    expect(mail.subject).toContain('Anna Muster');
    expect(mail.subject).toContain('3a');
    expect(mail.text).toContain(
      `Anna Muster (3a) · ${label} · Lehrerin Beispiel (LBE)`,
    );
    expect(mail.text).toContain('Störte den Unterricht trotz Ermahnung.');
    expect(mail.html).not.toContain('<table');
  });

  it('escapes HTML in names and notes', () => {
    const mail = buildEventEmail(
      { ...base, type: 'red', pupilName: '<script>x</script>', note: '<b>fett</b>' },
      '3a',
      'LBE',
    );

    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).not.toContain('<b>fett</b>');
    expect(mail.html).toContain('&lt;b&gt;fett&lt;/b&gt;');
  });

  it('falls back when there is no note', () => {
    const mail = buildEventEmail({ ...base, type: 'green', note: null }, '3a', 'LBE');
    expect(mail.text).toContain('Keine Notiz hinterlegt.');
  });

  it('includes total count and chronological entries when timeout history is passed', () => {
    const mail = buildEventEmail(
      { ...base, type: 'timeout', pupilId: 99 },
      '3a',
      'Max Mustermann',
      sampleHistory,
    );

    expect(mail.text).toContain('Time-Outs insgesamt: 3');
    expect(mail.text).toContain('Time-Out-Verlauf:');
    expect(mail.text).toContain('#3 · ');
    expect(mail.text).toContain('Max Mustermann — Aufgabe fertigstellen');
    expect(mail.text).toContain('#2 · ');
    expect(mail.text).toContain('(Nachtrag) · Anna Beispiel — Nachtrag: Störung');
    expect(mail.text).toContain('#1 · ');
    expect(mail.text).toContain('Peter Huber — Wiederholtes Stören');
    expect(mail.html).toContain('Time-Outs insgesamt: 3');
    expect(mail.html).toContain('<strong>#3</strong>');
    expect(mail.html).not.toContain('<table');
  });

  it('does not attach timeout history to cooldown event mails', () => {
    const mail = buildEventEmail(
      { ...base, type: 'cooldown', pupilId: 99 },
      '3a',
      'Max Mustermann',
      sampleHistory,
    );

    expect(mail.text).not.toContain('Time-Outs insgesamt:');
    expect(mail.html).not.toContain('Time-Out-Verlauf:');
  });
});

describe('buildTimeoutEscalationEmail', () => {
  it('includes total count, dates, teachers, and escaped history notes', () => {
    const mail = buildTimeoutEscalationEmail(
      {
        classId: 3,
        pupilId: 99,
        pupilName: 'Anna Muster',
        teacherId: 42,
        totalTimeouts: 3,
        note: 'Aufgabe fertigstellen',
        occurredAt: new Date('2026-11-24T09:15:00Z'),
      },
      '3a',
      'Max Mustermann',
      [
        ...sampleHistory.slice(0, 2),
        {
          sentAt: new Date('2026-10-15T10:30:00Z'),
          teacherName: 'Peter <Huber>',
          taskAssignment: '<b>Störung</b>',
          retroactive: false,
        },
      ],
    );

    expect(mail.subject).toContain('Time-Out-Eskalation (3)');
    expect(mail.text).toContain('Time-Outs insgesamt: 3');
    expect(mail.text).toContain('#3 · ');
    expect(mail.text).toContain('#2 · ');
    expect(mail.text).toContain('#1 · ');
    expect(mail.html).toContain('Peter &lt;Huber&gt;');
    expect(mail.html).toContain('&lt;b&gt;Störung&lt;/b&gt;');
    expect(mail.html).not.toContain('<b>Störung</b>');
  });
});

describe('queue notification delivery with timeout history', () => {
  beforeEach(() => {
    sendMailMock.mockClear();
    selectMock.mockClear();
    selectResults.queue = [];
    capturedWheres.length = 0;
    configState.leadershipTo = ['slc@ms-telfs.at', 'med@ms-telfs.at'];
  });

  it('sends timeout history to SLC/MED escalation recipients', async () => {
    selectResults.queue = [
      [{ name: '3a' }], // 1. resolveNames: schoolClasses
      sampleHistory.map((h) => ({
        sentAt: h.sentAt,
        teacherFullName: h.teacherName,
        taskAssignment: h.taskAssignment,
        retroactive: h.retroactive,
      })), // 2. loadTimeoutHistory (starts synchronously inside Promise.all)
      [{ fullName: 'Max Mustermann' }], // 3. resolveNames: teachers (after await schoolClasses)
    ];

    queueTimeoutEscalationNotification({
      classId: 3,
      pupilId: 99,
      pupilName: 'Anna Muster',
      teacherId: 42,
      totalTimeouts: 3,
      note: 'Aufgabe fertigstellen',
      occurredAt: new Date('2026-11-24T09:15:00Z'),
    });

    await vi.waitFor(() => expect(sendMailMock).toHaveBeenCalledTimes(1));
    const sent = sendMailMock.mock.calls[0][0];
    expect(sent.to).toEqual(['slc@ms-telfs.at', 'med@ms-telfs.at']);
    expect(sent.text).toContain('Time-Outs insgesamt: 3');
    expect(sent.text).toContain('#2 · ');
  });

  it('attaches timeout history for SLC/MED subscribers but omits it for regular teachers', async () => {
    selectResults.queue = [
      [
        {
          classId: 3,
          email: 'slc@ms-telfs.at',
          userRole: 'head_teacher',
          teacherShortName: 'SLC',
          teacherActive: true,
          timeout: true,
        },
        {
          classId: 3,
          email: 'lehrer@ms-telfs.at',
          userRole: 'teacher',
          teacherShortName: 'LBE',
          teacherActive: true,
          timeout: true,
        },
      ], // 1. subscription query
      [{ id: 3, name: '3a' }], // 2. school_classes
      [{ id: 42, fullName: 'Max Mustermann' }], // 3. teachers
      sampleHistory.map((h) => ({
        pupilId: 99,
        sentAt: h.sentAt,
        teacherFullName: h.teacherName,
        taskAssignment: h.taskAssignment,
        retroactive: h.retroactive,
      })), // 4. timeout_incidents
    ];

    queueClassEventNotification({
      type: 'timeout',
      classId: 3,
      pupilId: 99,
      pupilName: 'Anna Muster',
      teacherId: 42,
      note: 'Aufgabe fertigstellen',
      occurredAt: new Date('2026-11-24T09:15:00Z'),
    });

    await vi.waitFor(() => expect(sendMailMock).toHaveBeenCalledTimes(2));
    const calls = sendMailMock.mock.calls.map(([arg]) => arg);
    const slcMail = calls.find((c) => c.to[0] === 'slc@ms-telfs.at');
    const teacherMail = calls.find((c) => c.to[0] === 'lehrer@ms-telfs.at');

    expect(slcMail?.text).toContain('Time-Outs insgesamt: 3');
    expect(slcMail?.text).toContain('Time-Out-Verlauf:');
    expect(teacherMail?.text).not.toContain('Time-Outs insgesamt:');
  });

  it('filters out pupils and inactive non-admin teachers in the subscription SQL query', async () => {
    selectResults.queue = [
      [
        {
          classId: 3,
          email: 'active-teacher@example.test',
          userRole: 'teacher',
          teacherShortName: 'LBE',
          teacherActive: true,
          timeout: true,
        },
      ],
      [{ id: 3, name: '3a' }],
      [{ id: 42, fullName: 'Max Mustermann' }],
    ];

    queueClassEventNotification({
      type: 'timeout',
      classId: 3,
      pupilId: 99,
      pupilName: 'Anna Muster',
      teacherId: 42,
      note: 'Aufgabe fertigstellen',
      occurredAt: new Date('2026-11-24T09:15:00Z'),
    });

    await vi.waitFor(() => expect(sendMailMock).toHaveBeenCalledTimes(1));

    const dialect = new PgDialect();
    const compiled = dialect.sqlToQuery(capturedWheres[0] as SQL);
    expect(compiled.sql).toContain('"users"."role" <> $');
    expect(compiled.sql).toContain('"users"."role" = $');
    expect(compiled.sql).toContain('"teachers"."active" = $');
    expect(compiled.params).toContain('pupil');
    expect(compiled.params).toContain('admin');
    expect(compiled.params).toContain(true);
  });

  it('excludes deactivated teachers, deactivated SLC/MED, null-teacher staff, and pupils without loading timeout history', async () => {
    selectResults.queue = [
      [
        {
          classId: 3,
          email: 'active-teacher@example.test',
          userRole: 'teacher',
          teacherShortName: 'LBE',
          teacherActive: true,
          timeout: true,
        },
        {
          classId: 3,
          email: 'deactivated-teacher@example.test',
          userRole: 'teacher',
          teacherShortName: 'OLD',
          teacherActive: false,
          timeout: true,
        },
        {
          classId: 3,
          email: 'deactivated-slc@example.test',
          userRole: 'head_teacher',
          teacherShortName: 'SLC',
          teacherActive: false,
          timeout: true,
        },
        {
          classId: 3,
          email: 'deactivated-med@example.test',
          userRole: 'head_teacher',
          teacherShortName: 'MED',
          teacherActive: false,
          timeout: true,
        },
        {
          classId: 3,
          email: 'unlinked-staff@example.test',
          userRole: 'teacher',
          teacherShortName: null,
          teacherActive: null,
          timeout: true,
        },
        {
          classId: 3,
          email: 'pupil@example.test',
          userRole: 'pupil',
          teacherShortName: null,
          teacherActive: null,
          timeout: true,
        },
      ], // 1. subscription query
      [{ id: 3, name: '3a' }], // 2. school_classes
      [{ id: 42, fullName: 'Max Mustermann' }], // 3. teachers (no timeout_incidents query)
    ];

    queueClassEventNotification({
      type: 'timeout',
      classId: 3,
      pupilId: 99,
      pupilName: 'Anna Muster',
      teacherId: 42,
      note: 'Aufgabe fertigstellen',
      occurredAt: new Date('2026-11-24T09:15:00Z'),
    });

    await vi.waitFor(() => expect(sendMailMock).toHaveBeenCalledTimes(1));
    expect(sendMailMock.mock.calls[0][0].to).toEqual(['active-teacher@example.test']);
    expect(sendMailMock.mock.calls[0][0].text).not.toContain('Time-Outs insgesamt:');
    expect(selectMock).toHaveBeenCalledTimes(3);
  });

  it('delivers subscribed notifications and timeout history to admin accounts with inactive placeholder teacher rows', async () => {
    selectResults.queue = [
      [
        {
          classId: 3,
          email: 'admin@example.test',
          userRole: 'admin',
          teacherShortName: 'ADM-9000000',
          teacherActive: false,
          timeout: true,
        },
        {
          classId: 3,
          email: 'deactivated-slc@example.test',
          userRole: 'head_teacher',
          teacherShortName: 'SLC',
          teacherActive: false,
          timeout: true,
        },
      ], // 1. subscription query
      [{ id: 3, name: '3a' }], // 2. school_classes
      [{ id: 42, fullName: 'Max Mustermann' }], // 3. teachers
      sampleHistory.map((h) => ({
        pupilId: 99,
        sentAt: h.sentAt,
        teacherFullName: h.teacherName,
        taskAssignment: h.taskAssignment,
        retroactive: h.retroactive,
      })), // 4. timeout_incidents
    ];

    queueClassEventNotification({
      type: 'timeout',
      classId: 3,
      pupilId: 99,
      pupilName: 'Anna Muster',
      teacherId: 42,
      note: 'Aufgabe fertigstellen',
      occurredAt: new Date('2026-11-24T09:15:00Z'),
    });

    await vi.waitFor(() => expect(sendMailMock).toHaveBeenCalledTimes(1));
    const sent = sendMailMock.mock.calls[0][0];
    expect(sent.to).toEqual(['admin@example.test']);
    expect(sent.text).toContain('Time-Outs insgesamt: 3');
  });
});

describe('queueClassEventNotifications batching and bounded concurrency', () => {
  beforeEach(() => {
    sendMailMock.mockReset();
    sendMailMock.mockResolvedValue(true);
    selectMock.mockClear();
    selectResults.queue = [];
    capturedWheres.length = 0;
    configState.leadershipTo = ['slc@ms-telfs.at', 'med@ms-telfs.at'];
  });

  it('resolves subscribers, classes, and teacher once for 60 cards and bounds SMTP concurrency', async () => {
    selectResults.queue = [
      [
        {
          classId: 3,
          email: 'kv3@ms-telfs.at',
          userRole: 'teacher',
          teacherShortName: 'KV3',
          teacherActive: true,
          green: false,
          yellow: true,
          red: true,
          timeout: false,
          cooldown: false,
        },
        {
          classId: 4,
          email: 'kv4@ms-telfs.at',
          userRole: 'teacher',
          teacherShortName: 'KV4',
          teacherActive: true,
          green: false,
          yellow: true,
          red: true,
          timeout: false,
          cooldown: false,
        },
      ], // 1. subscriptions
      [
        { id: 3, name: '3a' },
        { id: 4, name: '4b' },
      ], // 2. school_classes
      [{ id: 42, fullName: 'Max Mustermann' }], // 3. teachers
    ];

    let inFlight = 0;
    let maxInFlight = 0;
    sendMailMock.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;
      return true;
    });

    const events = Array.from({ length: 60 }, (_, idx) => ({
      type: 'yellow' as const,
      classId: idx < 30 ? 3 : 4,
      pupilName: `Pupil ${idx + 1}`,
      teacherId: 42,
      note: 'Sammelvergabe',
      occurredAt: new Date('2026-11-03T10:00:00Z'),
    }));

    queueClassEventNotifications(events);

    await vi.waitFor(() => expect(sendMailMock).toHaveBeenCalledTimes(60), { timeout: 5000 });
    expect(selectMock).toHaveBeenCalledTimes(3);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(5);

    const firstMail = sendMailMock.mock.calls[0]![0];
    expect(firstMail.to).toEqual(['kv3@ms-telfs.at']);
    expect(firstMail.subject).toContain('Gelbe Karte');
    expect(firstMail.subject).toContain('Pupil 1 (3a)');
    expect(firstMail.text).toContain('Max Mustermann');
  });

  it('short-circuits after 1 query when no subscribers match a 60-card batch', async () => {
    selectResults.queue = [[]];

    const events = Array.from({ length: 60 }, (_, idx) => ({
      type: 'yellow' as const,
      classId: 3,
      pupilName: `Pupil ${idx + 1}`,
      teacherId: 42,
    }));

    queueClassEventNotifications(events);
    await vi.waitFor(() => expect(selectMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(selectMock).toHaveBeenCalledTimes(1);
    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it('isolates per-mail send failures so remaining recipients still receive notifications', async () => {
    selectResults.queue = [
      [
        {
          classId: 3,
          email: 'first@ms-telfs.at',
          userRole: 'teacher',
          teacherShortName: 'T1',
          teacherActive: true,
          yellow: true,
        },
        {
          classId: 3,
          email: 'second@ms-telfs.at',
          userRole: 'teacher',
          teacherShortName: 'T2',
          teacherActive: true,
          yellow: true,
        },
        {
          classId: 3,
          email: 'third@ms-telfs.at',
          userRole: 'teacher',
          teacherShortName: 'T3',
          teacherActive: true,
          yellow: true,
        },
      ],
      [{ id: 3, name: '3a' }],
      [{ id: 42, fullName: 'Max Mustermann' }],
    ];

    sendMailMock.mockImplementation(async (mail) => {
      if (mail.to[0] === 'first@ms-telfs.at') {
        throw new Error('SMTP transient failure');
      }
      return true;
    });

    queueClassEventNotification({
      type: 'yellow',
      classId: 3,
      pupilName: 'Anna Muster',
      teacherId: 42,
      note: 'Störung',
      occurredAt: new Date('2026-11-03T10:00:00Z'),
    });

    await vi.waitFor(() => expect(sendMailMock).toHaveBeenCalledTimes(3));
    const recipients = sendMailMock.mock.calls.map(([arg]) => arg.to[0]).sort();
    expect(recipients).toEqual(['first@ms-telfs.at', 'second@ms-telfs.at', 'third@ms-telfs.at']);
  });
});

describe('timeout escalation update notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectResults.queue = [];
  });

  it('builds localized emails for scheduled, completed, and reopened escalation updates', () => {
    const scheduled = buildTimeoutEscalationUpdateEmail(
      {
        action: 'scheduled',
        classId: 3,
        pupilId: 5,
        pupilName: 'Lukas Berger',
        milestoneCount: 3,
        teacherId: 42,
        contactChannel: 'phone',
        scheduledFor: new Date('2026-12-15T13:00:00Z'),
        notes: 'Mutter erreicht',
        occurredAt: new Date('2026-12-10T09:00:00Z'),
      },
      '2A',
      'Dir. Gruber',
    );
    expect(scheduled.subject).toContain('Nachholtermin vereinbart');
    expect(scheduled.subject).toContain('3. Time-Out');
    expect(scheduled.text).toContain('Kontaktkanal: Telefon');
    expect(scheduled.text).toContain('Nachholtermin:');

    const reopened = buildTimeoutEscalationUpdateEmail(
      {
        action: 'reopened',
        classId: 3,
        pupilId: 5,
        pupilName: 'Lukas Berger',
        milestoneCount: 3,
        teacherId: 42,
        reopenReason: 'Termin versäumt',
        notes: 'Neuer Termin nötig',
        occurredAt: new Date('2026-12-16T09:00:00Z'),
      },
      '2A',
      'Dir. Gruber',
    );
    expect(reopened.subject).toContain('Eskalation wieder geöffnet');
    expect(reopened.text).toContain('Grund für Wiederöffnung: Termin versäumt');
  });

  it('queues homeroom notifications for active subscribed teachers and swallows SMTP failures', async () => {
    selectResults.queue = [
      [
        { email: 'kv-2a@example.test', userRole: 'head_teacher', teacherActive: true },
        { email: 'pupil@example.test', userRole: 'pupil', teacherActive: null },
      ],
      [{ name: '2A' }],
      [{ fullName: 'Dir. Gruber' }],
    ];
    sendMailMock.mockRejectedValueOnce(new Error('SMTP offline'));

    expect(() =>
      queueTimeoutEscalationUpdateNotification({
        action: 'completed',
        classId: 3,
        pupilId: 5,
        pupilName: 'Lukas Berger',
        milestoneCount: 3,
        teacherId: 42,
        notes: 'Erledigt',
      }),
    ).not.toThrow();

    await vi.waitFor(() => expect(sendMailMock).toHaveBeenCalledTimes(1));
    expect(sendMailMock.mock.calls[0][0].to).toEqual(['kv-2a@example.test']);
    expect(sendMailMock.mock.calls[0][0].subject).toContain('Nachholtermin abgeschlossen');
  });
});
