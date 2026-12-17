import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';

const dbMocks = vi.hoisted(() => ({
  latestRound: null as { id: string; startsOn: Date; endsOn: Date } | null,
  tables: {
    pupils: [] as Array<{ id: number; fullName: string }>,
    school_classes: [] as Array<{ id: number; name: string }>,
    teachers: [] as Array<{ id: number; fullName: string }>,
    behavior_cards: [] as Array<{ id: string; pupilId: number; cardType: string; createdAt: Date }>,
    final_ranks: [] as Array<{
      roundId: string;
      pupilId: number;
      classId: number;
      rank: string;
      confirmedAt: Date | null;
    }>,
  },
  poolEvals: [] as Array<{
    pupil_id: number;
    class_id: number;
    teacher_id: number | null;
    subject_code: string;
    proposed_status: string | null;
    is_submitted: boolean;
  }>,
  poolHours: [] as Array<{
    class_id: number;
    teacher_id: number;
    subject_code: string;
    hours: number;
  }>,
  selectTables: [] as string[],
  poolQueries: [] as string[],
  roundLookups: 0,
  sendRedCardEmailMock: vi.fn(async (_message: unknown) => true),
}));

vi.mock('./rounds.js', () => ({
  getLatestRound: vi.fn(async () => {
    dbMocks.roundLookups += 1;
    return dbMocks.latestRound;
  }),
}));

vi.mock('./email.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./email.js')>();
  return {
    ...actual,
    isEmailConfigured: () => true,
    sendRedCardEmail: dbMocks.sendRedCardEmailMock,
  };
});

vi.mock('../db/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/index.js')>();

  function makeSelect() {
    let tableName = 'unknown';
    const resolveRows = () => (dbMocks.tables as Record<string, unknown[]>)[tableName] ?? [];

    const chain: any = {
      from: (table: unknown) => {
        try {
          tableName = getTableName(table as never);
        } catch {
          tableName = 'unknown';
        }
        dbMocks.selectTables.push(tableName);
        return chain;
      },
      where: () => chain,
      orderBy: () => chain,
      limit: async (n: number) => resolveRows().slice(0, n),
      // biome-ignore lint/suspicious/noThenProperty: Intentional thenable mock for Drizzle query builder.
      then: <T>(onFulfilled: (value: unknown[]) => T) =>
        Promise.resolve(resolveRows()).then(onFulfilled),
    };
    return chain;
  }

  return {
    ...actual,
    db: {
      select: () => makeSelect(),
    },
    getPool: () => ({
      query: async (sqlText: string) => {
        dbMocks.poolQueries.push(sqlText);
        if (sqlText.includes('FROM evaluations')) {
          return { rows: dbMocks.poolEvals };
        }
        if (sqlText.includes('FROM timetable_lessons')) {
          return { rows: dbMocks.poolHours };
        }
        return { rows: [] };
      },
    }),
  };
});

import {
  buildBeforeAndAfterCards,
  buildRedCardCard,
  postTeamsCard,
  queueRedCardRankChange,
  queueRedCardRankChanges,
  rankChangeFromSuggestion,
  type RedCardMessage,
} from './teams.js';
import { effectiveCardDemotionSteps } from './rank-demotion.js';

describe('rankChangeFromSuggestion', () => {
  it('demotes a Geselle to Lehrling and a Meister to Geselle', () => {
    expect(rankChangeFromSuggestion('Geselle', 0, 1)).toEqual({
      from: 'Geselle',
      to: 'Lehrling',
    });
    expect(rankChangeFromSuggestion('Meister', 0, 1)).toEqual({
      from: 'Meister',
      to: 'Geselle',
    });
  });

  it('restores the rank when the last red card is revoked', () => {
    expect(rankChangeFromSuggestion('Geselle', 1, 0)).toEqual({
      from: 'Lehrling',
      to: 'Geselle',
    });
  });

  it('sends nothing for a Lehrling or an unchanged red-card state', () => {
    expect(rankChangeFromSuggestion('Lehrling', 0, 1)).toBeNull();
    expect(rankChangeFromSuggestion('Geselle', 1, 1)).toBeNull();
    expect(rankChangeFromSuggestion(null, 0, 1)).toBeNull();
  });

  it('reconstructs before/after card states for 3rd yellow card and revoke', () => {
    const round = {
      startsOn: new Date('2026-09-14T00:00:00Z'),
      endsOn: new Date('2027-02-15T00:00:00Z'),
    };
    const confirmedAt = new Date('2026-11-03T13:25:35Z');
    const activeCards = [
      { id: 'y3', cardType: 'yellow', createdAt: new Date('2026-11-17T06:51:59Z') },
      { id: 'y2', cardType: 'yellow', createdAt: new Date('2026-11-06T09:41:27Z') },
      { id: 'y1', cardType: 'yellow', createdAt: new Date('2026-11-04T07:55:10Z') },
    ];
    const issued = buildBeforeAndAfterCards(activeCards, {
      direction: 'issued',
      cardType: 'yellow',
      cardId: 'y3',
    });
    expect(effectiveCardDemotionSteps(issued.before, round, confirmedAt, 3)).toBe(0);
    expect(effectiveCardDemotionSteps(issued.after, round, confirmedAt, 3)).toBe(1);
    expect(rankChangeFromSuggestion('Meister', 0, 1)).toEqual({
      from: 'Meister',
      to: 'Geselle',
    });

    const revoked = buildBeforeAndAfterCards(activeCards.slice(1), {
      direction: 'revoked',
      cardType: 'yellow',
      cardId: 'y3',
      cardCreatedAt: new Date('2026-11-17T06:51:59Z'),
    });
    expect(effectiveCardDemotionSteps(revoked.before, round, confirmedAt, 3)).toBe(1);
    expect(effectiveCardDemotionSteps(revoked.after, round, confirmedAt, 3)).toBe(0);
    expect(rankChangeFromSuggestion('Meister', 1, 0)).toEqual({
      from: 'Geselle',
      to: 'Meister',
    });
  });
});

describe('buildRedCardCard', () => {
  const message: RedCardMessage = {
    direction: 'issued',
    pupilName: 'Anna Muster',
    className: '3a',
    actorName: 'Lehrerin Beispiel (LBE)',
    source: 'Rote Karte',
    rankChange: { from: 'Geselle', to: 'Lehrling' },
    retroactive: false,
    note: 'Störte den Unterricht trotz Ermahnung.',
    occurredAt: new Date('2026-11-03T10:00:00Z'),
  };

  it('carries the pupil-level rank change and the teacher note', () => {
    const payload = buildRedCardCard(message);
    const content = payload.attachments[0]!.content as any;

    expect(content.type).toBe('AdaptiveCard');
    expect(content.body[0].text).toBe('Rote Karte – Rangverlust');
    expect(content.body[0].color).toBe('Attention');

    const facts = content.body[1].facts as Array<{ title: string; value: string }>;
    expect(facts).toContainEqual({ title: 'Schüler*in', value: 'Anna Muster' });
    expect(facts).toContainEqual({ title: 'Klasse', value: '3a' });
    expect(facts).toContainEqual({ title: 'Quelle', value: 'Rote Karte' });
    expect(facts).toContainEqual({
      title: 'Ausgestellt von',
      value: 'Lehrerin Beispiel (LBE)',
    });
    expect(facts).toContainEqual({ title: 'Rang', value: 'Geselle → Lehrling' });

    expect(content.body[2].text).toBe('Notiz der Lehrkraft');
    expect(content.body[3].text).toBe('Störte den Unterricht trotz Ermahnung.');
  });

  it('never lists a subject code in the rank change', () => {
    const payload = JSON.stringify(buildRedCardCard(message));
    expect(payload).not.toContain('Deutsch');
    expect(payload).not.toContain('Mathematik');
    expect(payload).not.toContain('D (');
  });

  it('uses a positive title and colour when the rank is restored', () => {
    const payload = buildRedCardCard({ ...message, direction: 'revoked' });
    const content = payload.attachments[0]!.content as any;

    expect(content.body[0].text).toBe('Rote Karte zurückgezogen – Rang wiederhergestellt');
    expect(content.body[0].color).toBe('Good');
    expect(content.body[1].facts).toContainEqual({
      title: 'Zurückgezogen von',
      value: 'Lehrerin Beispiel (LBE)',
    });
  });

  it('falls back when no note was entered', () => {
    const payload = buildRedCardCard({ ...message, note: null });
    const content = payload.attachments[0]!.content as any;
    expect(content.body[3].text).toBe('Keine Notiz hinterlegt.');
  });
});

describe('postTeamsCard', () => {
  afterEach(() => vi.restoreAllMocks());

  const message: RedCardMessage = {
    direction: 'issued',
    pupilName: 'Anna Muster',
    className: '3a',
    actorName: 'LBE',
    source: 'Rote Karte',
    rankChange: { from: 'Geselle', to: 'Lehrling' },
    retroactive: false,
    note: 'Testnotiz',
    occurredAt: new Date('2026-11-03T10:00:00Z'),
  };

  it('posts the Adaptive Card envelope to the webhook', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 200 }));

    await expect(
      postTeamsCard(buildRedCardCard(message), 'https://example.test/webhook'),
    ).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://example.test/webhook');
    expect(init?.method).toBe('POST');
    const sent = JSON.parse(String(init?.body));
    expect(sent.type).toBe('message');
    expect(sent.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
  });

  it('returns false instead of throwing when Teams rejects the card', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 500 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      postTeamsCard(buildRedCardCard(message), 'https://example.test/webhook'),
    ).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith('[teams] webhook rejected the card with HTTP 500');
  });

  it('returns false instead of throwing when the network fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      postTeamsCard(buildRedCardCard(message), 'https://example.test/webhook'),
    ).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith('[teams] webhook delivery failed (TypeError)');
  });
});

describe('rank-change query deduplication and batching', () => {
  const round = {
    id: 'round-1',
    startsOn: new Date('2026-09-14T00:00:00Z'),
    endsOn: new Date('2027-02-15T00:00:00Z'),
  };

  beforeEach(() => {
    dbMocks.latestRound = round;
    dbMocks.tables.pupils = [];
    dbMocks.tables.school_classes = [];
    dbMocks.tables.teachers = [];
    dbMocks.tables.behavior_cards = [];
    dbMocks.tables.final_ranks = [];
    dbMocks.poolEvals = [];
    dbMocks.poolHours = [];
    dbMocks.selectTables = [];
    dbMocks.poolQueries = [];
    dbMocks.roundLookups = 0;
    dbMocks.sendRedCardEmailMock.mockReset();
    dbMocks.sendRedCardEmailMock.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not repeat getLatestRound or final_ranks queries in single-card queueRedCardRankChange', async () => {
    dbMocks.tables.pupils = [{ id: 1, fullName: 'Anna Muster' }];
    dbMocks.tables.school_classes = [{ id: 3, name: '3a' }];
    dbMocks.tables.teachers = [{ id: 42, fullName: 'Max Mustermann' }];
    dbMocks.tables.behavior_cards = [
      { id: 'c1', pupilId: 1, cardType: 'red', createdAt: new Date('2026-11-10T09:00:00Z') },
    ];
    dbMocks.tables.final_ranks = [
      {
        roundId: round.id,
        pupilId: 1,
        classId: 3,
        rank: 'Meister',
        confirmedAt: new Date('2026-11-01T09:00:00Z'),
      },
    ];

    queueRedCardRankChange({
      pupilId: 1,
      classId: 3,
      actorTeacherId: 42,
      direction: 'issued',
      cardType: 'red',
      cardId: 'c1',
      source: 'Rote Karte',
      note: 'Vorfall',
    });

    await vi.waitFor(() => expect(dbMocks.sendRedCardEmailMock).toHaveBeenCalledTimes(1));
    expect(dbMocks.roundLookups).toBe(1);
    expect(dbMocks.selectTables.filter((t) => t === 'final_ranks')).toHaveLength(1);
    expect(dbMocks.poolQueries).toHaveLength(0);
    expect(dbMocks.sendRedCardEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pupilName: 'Anna Muster',
        className: '3a',
        actorName: 'Max Mustermann',
        rankChange: { from: 'Meister', to: 'Geselle' },
      }),
    );
  });

  it('executes only 3 total queries for 60 yellow cards when no pupil crosses a demotion threshold', async () => {
    dbMocks.tables.behavior_cards = Array.from({ length: 60 }, (_, idx) => ({
      id: `y-${idx + 1}`,
      pupilId: idx + 1,
      cardType: 'yellow',
      createdAt: new Date('2026-11-10T09:00:00Z'),
    }));

    const events = Array.from({ length: 60 }, (_, idx) => ({
      pupilId: idx + 1,
      classId: 3,
      actorTeacherId: 42,
      direction: 'issued' as const,
      cardType: 'yellow' as const,
      cardId: `y-${idx + 1}`,
      source: '3 Gelbe Karten',
      note: 'Sammelvergabe',
    }));

    queueRedCardRankChanges(events);

    await vi.waitFor(() => expect(dbMocks.selectTables).toContain('final_ranks'));
    await new Promise((resolve) => setTimeout(resolve, 10));

    const totalQueries =
      dbMocks.roundLookups + dbMocks.selectTables.length + dbMocks.poolQueries.length;
    expect(dbMocks.roundLookups).toBe(1);
    expect(dbMocks.selectTables).toEqual(['behavior_cards', 'final_ranks']);
    expect(dbMocks.poolQueries).toHaveLength(0);
    expect(totalQueries).toBe(3);
    expect(dbMocks.sendRedCardEmailMock).not.toHaveBeenCalled();
  });

  it('batches confirmed and unconfirmed rank changes across 60 cards in <= 8 queries with bounded concurrency', async () => {
    const t1 = new Date('2026-11-05T09:00:00Z');
    const t2 = new Date('2026-11-06T09:00:00Z');
    const t3 = new Date('2026-11-07T09:00:00Z');

    // Pupils 1..6 cross the 3-yellow-card threshold (1..3 confirmed, 4..6 unconfirmed).
    // Pupils 7..60 have only 1 yellow card (no step change -> skipped).
    for (let pid = 1; pid <= 6; pid += 1) {
      dbMocks.tables.behavior_cards.push(
        { id: `y-${pid}-3`, pupilId: pid, cardType: 'yellow', createdAt: t3 },
        { id: `y-${pid}-2`, pupilId: pid, cardType: 'yellow', createdAt: t2 },
        { id: `y-${pid}-1`, pupilId: pid, cardType: 'yellow', createdAt: t1 },
      );
      dbMocks.tables.pupils.push({ id: pid, fullName: `Pupil ${pid}` });
    }
    for (let pid = 7; pid <= 60; pid += 1) {
      dbMocks.tables.behavior_cards.push({
        id: `y-${pid}-1`,
        pupilId: pid,
        cardType: 'yellow',
        createdAt: t3,
      });
    }
    dbMocks.tables.school_classes = [{ id: 3, name: '3a' }];
    dbMocks.tables.teachers = [{ id: 42, fullName: 'Max Mustermann' }];
    dbMocks.tables.final_ranks = [1, 2, 3].map((pid) => ({
      roundId: round.id,
      pupilId: pid,
      classId: 3,
      rank: 'Meister',
      confirmedAt: new Date('2026-11-01T09:00:00Z'),
    }));
    dbMocks.poolEvals = [4, 5, 6].map((pid) => ({
      pupil_id: pid,
      class_id: 3,
      teacher_id: 42,
      subject_code: 'D',
      proposed_status: 'Geselle',
      is_submitted: true,
    }));
    dbMocks.poolHours = [{ class_id: 3, teacher_id: 42, subject_code: 'D', hours: 4 }];

    let inFlight = 0;
    let maxInFlight = 0;
    dbMocks.sendRedCardEmailMock.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return true;
    });

    const events = Array.from({ length: 60 }, (_, idx) => {
      const pid = idx + 1;
      return {
        pupilId: pid,
        classId: 3,
        actorTeacherId: 42,
        direction: 'issued' as const,
        cardType: 'yellow' as const,
        cardId: pid <= 6 ? `y-${pid}-3` : `y-${pid}-1`,
        source: '3 Gelbe Karten',
        note: 'Sammelvergabe',
      };
    });

    queueRedCardRankChanges(events);

    await vi.waitFor(() => expect(dbMocks.sendRedCardEmailMock).toHaveBeenCalledTimes(6), {
      timeout: 5000,
    });

    const totalQueries =
      dbMocks.roundLookups + dbMocks.selectTables.length + dbMocks.poolQueries.length;
    expect(dbMocks.roundLookups).toBe(1);
    expect(dbMocks.selectTables.filter((t) => t === 'final_ranks')).toHaveLength(1);
    expect(dbMocks.poolQueries).toHaveLength(2); // 1 evaluations + 1 timetable_lessons
    expect(totalQueries).toBeLessThanOrEqual(8);
    expect(maxInFlight).toBeLessThanOrEqual(5);
  });
});
