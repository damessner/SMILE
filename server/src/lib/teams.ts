import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { config } from '../config.js';
import { db, getPool } from '../db/index.js';
import {
  behaviorCards,
  finalRanks,
  pupils,
  schoolClasses,
  teachers,
} from '../db/schema.js';
import { demoteBy, isRank, type Rank } from './ranking.js';
import { getLatestRound } from './rounds.js';
import { formatViennaTime } from './notification-format.js';
import { isEmailConfigured, sendRedCardEmail } from './email.js';
import {
  summarizeSubmittedTeacherVotes,
  type ConferenceTeacherVote,
} from './conference-rank.js';
import {
  effectiveCardDemotionSteps,
  type CardDemotionInput,
} from './rank-demotion.js';
import { normalizeSubject } from '../utils/subject.js';

/**
 * Staff notifications for red-card rank changes.
 *
 * Two transports are supported:
 * - Teams Workflow incoming webhook (no Entra app registration, no Graph),
 * - SMTP e-mail (for schools where Workflows is blocked, or to post into a
 *   Teams channel through its channel e-mail address).
 *
 * Microsoft Graph is deliberately not used for Teams chat messages: normal
 * chat/channel messages require delegated Graph permissions, while app-only
 * Graph messaging is migration-only.
 *
 * Notifications are best-effort and must never affect the card write. The caller
 * queues them after commit; delivery failures are logged without secrets.
 */

export type RedCardDirection = 'issued' | 'revoked';

export interface RedCardRankChangeEvent {
  pupilId: number;
  classId: number;
  /** Teacher who issued or revoked the card; null for a non-teacher admin action. */
  actorTeacherId: number | null;
  direction: RedCardDirection;
  /** Card kind that triggered the check (defaults to 'red'). */
  cardType?: 'red' | 'yellow';
  /** Persisted card ID when available, so pre/post state excludes/includes the exact row. */
  cardId?: string;
  /** Original creation timestamp of a revoked card, relative to confirmedAt. */
  cardCreatedAt?: Date;
  /** Human-readable cause, e.g. "Rote Karte" or "3 Gelbe Karten". */
  source: string;
  /** The note / incident description the teacher entered on the card. */
  note?: string | null;
  /** Original lesson time for a retroactive entry; defaults to now. */
  occurredAt?: Date;
  /** True when the entry was recorded after the lesson. */
  retroactive?: boolean;
}

/** A pupil-level rank change, never a per-subject change. */
export interface PupilRankChange {
  from: Rank;
  to: Rank;
}

export interface RedCardMessage {
  direction: RedCardDirection;
  pupilName: string;
  className: string;
  actorName: string;
  source: string;
  rankChange: PupilRankChange;
  note: string | null;
  retroactive: boolean;
  occurredAt: Date;
}

export interface TeamsWebhookPayload {
  type: 'message';
  attachments: Array<{
    contentType: 'application/vnd.microsoft.card.adaptive';
    contentUrl: null;
    content: Record<string, unknown>;
  }>;
}

/** Build the Adaptive Card exactly as the Teams Workflow webhook expects it. */
export function buildRedCardCard(event: RedCardMessage): TeamsWebhookPayload {
  const isIssued = event.direction === 'issued';
  const sourceLabel = event.source || 'Rote Karte';
  const title = `${isIssued
    ? `${sourceLabel} – Rangverlust`
    : `${sourceLabel} zurückgezogen – Rang wiederhergestellt`}${event.retroactive ? ' (Nachtrag)' : ''}`;

  const body: Record<string, unknown>[] = [
    {
      type: 'TextBlock',
      text: title,
      weight: 'Bolder',
      size: 'Medium',
      color: isIssued ? 'Attention' : 'Good',
      wrap: true,
    },
    {
      type: 'FactSet',
      facts: [
        { title: 'Schüler*in', value: event.pupilName },
        { title: 'Klasse', value: event.className },
        { title: 'Quelle', value: event.source },
        {
          title: isIssued ? 'Ausgestellt von' : 'Zurückgezogen von',
          value: event.actorName,
        },
        { title: 'Zeit', value: formatViennaTime(event.occurredAt) },
        {
          title: 'Rang',
          value: `${event.rankChange.from} → ${event.rankChange.to}`,
        },
      ],
    },
    {
      type: 'TextBlock',
      text: 'Notiz der Lehrkraft',
      weight: 'Bolder',
      spacing: 'Medium',
      wrap: true,
    },
    {
      type: 'TextBlock',
      text: event.note?.trim() || 'Keine Notiz hinterlegt.',
      wrap: true,
    },
  ];

  const actions = config.teams.appUrl
    ? [
        {
          type: 'Action.OpenUrl',
          title: 'In SMILE öffnen',
          url: config.teams.appUrl,
        },
      ]
    : undefined;

  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body,
          ...(actions ? { actions } : {}),
        },
      },
    ],
  };
}

/**
 * POST a card to a Teams Workflow webhook.
 *
 * Returns false rather than throwing: a Teams outage must never make a card write
 * look failed. The URL is never included in logs.
 */
export async function postTeamsCard(
  payload: TeamsWebhookPayload,
  webhookUrl: string = config.teams.webhookUrl,
): Promise<boolean> {
  if (!config.teams.notificationsEnabled || !webhookUrl.trim()) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(`[teams] webhook rejected the card with HTTP ${response.status}`);
      return false;
    }
    return true;
  } catch (error) {
    const name = error instanceof Error ? error.name : 'UnknownError';
    console.warn(`[teams] webhook delivery failed (${name})`);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Apply card demotion steps to one pupil-level suggestion. A Lehrling stays
 * Lehrling, so no notification is emitted for a no-op.
 */
export function rankChangeFromSuggestion(
  suggestion: Rank | null,
  beforeDemotionSteps: number,
  afterDemotionSteps: number,
): PupilRankChange | null {
  if (!suggestion || beforeDemotionSteps === afterDemotionSteps) return null;
  const from = demoteBy(suggestion, beforeDemotionSteps);
  const to = demoteBy(suggestion, afterDemotionSteps);
  return from === to ? null : { from, to };
}

export function buildBeforeAndAfterCards(
  activeCards: ReadonlyArray<CardDemotionInput & { id?: string }>,
  event: Pick<RedCardRankChangeEvent, 'direction' | 'cardType' | 'cardId' | 'cardCreatedAt' | 'occurredAt'>,
): { before: CardDemotionInput[]; after: CardDemotionInput[] } {
  const cardType = event.cardType ?? 'red';
  if (event.direction === 'issued') {
    const after = [...activeCards];
    let removed = false;
    const before: CardDemotionInput[] = [];
    for (const card of activeCards) {
      if (!removed && ((event.cardId && card.id === event.cardId) || (!event.cardId && card.cardType === cardType))) {
        removed = true;
        continue;
      }
      before.push(card);
    }
    return { before, after };
  }

  const after = [...activeCards];
  const before: CardDemotionInput[] = [
    ...activeCards,
    {
      cardType,
      createdAt: event.cardCreatedAt ?? event.occurredAt ?? new Date(),
    },
  ];
  return { before, after };
}

const MAX_RANK_NOTIFICATION_CONCURRENCY = 5;

interface PreloadedRankContext {
  round?: Awaited<ReturnType<typeof getLatestRound>>;
  hasConfirmedRank?: boolean;
  confirmedRank?: string | null;
}

interface EvaluationRow {
  pupil_id?: number;
  class_id?: number;
  teacher_id: number | null;
  subject_code: string;
  proposed_status: string | null;
  is_submitted: boolean;
}

function rankChangeFromEvaluationRows(
  evalRows: ReadonlyArray<EvaluationRow>,
  hoursMap: ReadonlyMap<string, number>,
  totalHoursMap: ReadonlyMap<number, number>,
  beforeDemotionSteps: number,
  afterDemotionSteps: number,
): PupilRankChange | null {
  if (evalRows.length === 0) return null;

  const votes: ConferenceTeacherVote[] = evalRows.map((row) => {
    const normalized = normalizeSubject(row.subject_code);
    const upperSubject = row.subject_code.trim().toUpperCase();
    const hours =
      (row.teacher_id !== null
        ? hoursMap.get(`${row.teacher_id}_${upperSubject}`)
        : undefined) ??
      (row.teacher_id !== null
        ? hoursMap.get(`${row.teacher_id}_${normalized.code}`)
        : undefined) ??
      (row.teacher_id !== null ? totalHoursMap.get(row.teacher_id) : undefined) ??
      (normalized.isCoreSmile ? 4 : 2);

    return {
      teacherId: row.teacher_id,
      teacherShort: '',
      teacherName: '',
      subjectCode: row.subject_code,
      proposedStatus: row.proposed_status,
      isSubmitted: row.is_submitted,
      submittedAt: null,
      positiveCount: 0,
      totalRated: 0,
      hours,
      weight: hours,
      isTeamTeaching: normalized.isCoreSmile,
    };
  });

  const suggestion = summarizeSubmittedTeacherVotes(votes).suggestedRankByHours;
  return rankChangeFromSuggestion(suggestion, beforeDemotionSteps, afterDemotionSteps);
}

/**
 * Compute the pupil-level rank change for a card event.
 *
 * Ranks are a pupil property, not a per-subject value. When the conference has
 * already confirmed a `final_ranks` decision for this round, only cards whose
 * consequence threshold is crossed *after* `confirmedAt` change the rank (preventing
 * double-demotion for pre-conference cards while ensuring post-conference red cards
 * and 3-yellow-card thresholds downgrade and notify properly). Before conference
 * confirmation, the base is the hours-weighted suggestion from submitted votes.
 */
export async function computePupilRankChange(
  pupilId: number,
  classId: number,
  beforeDemotionSteps: number,
  afterDemotionSteps: number,
  preloaded?: PreloadedRankContext,
): Promise<PupilRankChange | null> {
  if (beforeDemotionSteps === afterDemotionSteps) return null;

  const round = preloaded && 'round' in preloaded ? preloaded.round : await getLatestRound();
  if (!round) return null;

  if (preloaded?.hasConfirmedRank !== undefined) {
    if (preloaded.hasConfirmedRank && preloaded.confirmedRank && isRank(preloaded.confirmedRank)) {
      return rankChangeFromSuggestion(
        preloaded.confirmedRank,
        beforeDemotionSteps,
        afterDemotionSteps,
      );
    }
  } else {
    const confirmed = await db
      .select({ rank: finalRanks.rank })
      .from(finalRanks)
      .where(
        and(
          eq(finalRanks.roundId, round.id),
          eq(finalRanks.pupilId, pupilId),
          eq(finalRanks.classId, classId),
        ),
      )
      .limit(1);
    if (confirmed.length > 0 && isRank(confirmed[0]!.rank)) {
      return rankChangeFromSuggestion(
        confirmed[0]!.rank,
        beforeDemotionSteps,
        afterDemotionSteps,
      );
    }
  }

  const evals = await getPool().query<EvaluationRow>(
    `SELECT teacher_id, subject_code, proposed_status, is_submitted
       FROM evaluations
      WHERE pupil_id = $1 AND class_id = $2 AND round_id = $3`,
    [pupilId, classId, round.id],
  );
  if (evals.rows.length === 0) return null;

  const hoursRes = await getPool().query<{
    teacher_id: number;
    subject_code: string;
    hours: number;
  }>(
    `SELECT teacher_id, UPPER(TRIM(subject_code)) AS subject_code, COUNT(*)::int AS hours
       FROM timetable_lessons
      WHERE class_id = $1
      GROUP BY teacher_id, UPPER(TRIM(subject_code))`,
    [classId],
  );
  const hoursMap = new Map<string, number>();
  const totalHoursMap = new Map<number, number>();
  for (const row of hoursRes.rows) {
    hoursMap.set(`${row.teacher_id}_${row.subject_code}`, row.hours);
    totalHoursMap.set(row.teacher_id, (totalHoursMap.get(row.teacher_id) ?? 0) + row.hours);
  }

  return rankChangeFromEvaluationRows(
    evals.rows,
    hoursMap,
    totalHoursMap,
    beforeDemotionSteps,
    afterDemotionSteps,
  );
}

function cleanTeacherNote(note: string | null | undefined): string | null {
  return (
    note
      ?.replace(/^\[TIME-OUT LW\]\s*(Arbeitsauftrag:\s*)?/i, '')
      .trim() || null
  );
}

async function loadRedCardMessage(
  event: RedCardRankChangeEvent,
): Promise<RedCardMessage | null> {
  const [pupil] = await db
    .select({ fullName: pupils.fullName })
    .from(pupils)
    .where(eq(pupils.id, event.pupilId))
    .limit(1);
  if (!pupil) return null;

  const [schoolClass] = await db
    .select({ name: schoolClasses.name })
    .from(schoolClasses)
    .where(eq(schoolClasses.id, event.classId))
    .limit(1);

  let actorName = 'Schulleitung';
  if (event.actorTeacherId !== null) {
    const [teacher] = await db
      .select({ fullName: teachers.fullName })
      .from(teachers)
      .where(eq(teachers.id, event.actorTeacherId))
      .limit(1);
    actorName = teacher?.fullName ?? 'Unbekannt';
  }

  const round = await getLatestRound();
  if (!round) return null;

  const activeCards = await db
    .select({
      id: behaviorCards.id,
      cardType: behaviorCards.cardType,
      createdAt: behaviorCards.createdAt,
    })
    .from(behaviorCards)
    .where(
      and(
        eq(behaviorCards.pupilId, event.pupilId),
        inArray(behaviorCards.cardType, ['red', 'yellow']),
        isNull(behaviorCards.revokedAt),
      ),
    )
    .orderBy(desc(behaviorCards.createdAt));

  const confirmedRows = await db
    .select({ rank: finalRanks.rank, confirmedAt: finalRanks.confirmedAt })
    .from(finalRanks)
    .where(
      and(
        eq(finalRanks.roundId, round.id),
        eq(finalRanks.pupilId, event.pupilId),
        eq(finalRanks.classId, event.classId),
      ),
    )
    .limit(1);
  const confirmedRow = confirmedRows[0];
  const confirmedAt = confirmedRow?.confirmedAt ?? null;

  const { before, after } = buildBeforeAndAfterCards(activeCards, event);
  const beforeSteps = effectiveCardDemotionSteps(before, round, confirmedAt);
  const afterSteps = effectiveCardDemotionSteps(after, round, confirmedAt);
  if (beforeSteps === afterSteps) return null;

  const rankChange = await computePupilRankChange(
    event.pupilId,
    event.classId,
    beforeSteps,
    afterSteps,
    {
      round,
      hasConfirmedRank: confirmedRows.length > 0,
      confirmedRank: confirmedRow?.rank ?? null,
    },
  );
  if (!rankChange) return null;

  return {
    direction: event.direction,
    pupilName: pupil.fullName,
    className: schoolClass?.name ?? '—',
    actorName,
    source: event.source,
    rankChange,
    note: cleanTeacherNote(event.note),
    retroactive: event.retroactive === true,
    occurredAt: event.occurredAt ?? new Date(),
  };
}

async function runWithBoundedConcurrency<T>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const item = items[nextIndex];
        nextIndex += 1;
        if (item === undefined) continue;
        await worker(item);
      }
    }),
  );
}

async function loadRedCardMessages(
  events: ReadonlyArray<RedCardRankChangeEvent>,
): Promise<RedCardMessage[]> {
  if (events.length === 0) return [];

  const round = await getLatestRound();
  if (!round) return [];

  const uniquePupilIds = Array.from(new Set(events.map((event) => event.pupilId)));
  const uniqueClassIds = Array.from(new Set(events.map((event) => event.classId)));

  const [activeCardRows, confirmedRows] = await Promise.all([
    db
      .select({
        id: behaviorCards.id,
        pupilId: behaviorCards.pupilId,
        cardType: behaviorCards.cardType,
        createdAt: behaviorCards.createdAt,
      })
      .from(behaviorCards)
      .where(
        and(
          inArray(behaviorCards.pupilId, uniquePupilIds),
          inArray(behaviorCards.cardType, ['red', 'yellow']),
          isNull(behaviorCards.revokedAt),
        ),
      )
      .orderBy(desc(behaviorCards.createdAt)),
    db
      .select({
        pupilId: finalRanks.pupilId,
        classId: finalRanks.classId,
        rank: finalRanks.rank,
        confirmedAt: finalRanks.confirmedAt,
      })
      .from(finalRanks)
      .where(
        and(
          eq(finalRanks.roundId, round.id),
          inArray(finalRanks.pupilId, uniquePupilIds),
          inArray(finalRanks.classId, uniqueClassIds),
        ),
      ),
  ]);

  const activeCardsByPupil = new Map<
    number,
    Array<{ id: string; cardType: string; createdAt: Date }>
  >();
  for (const card of activeCardRows) {
    const list = activeCardsByPupil.get(card.pupilId);
    if (list) {
      list.push(card);
    } else {
      activeCardsByPupil.set(card.pupilId, [card]);
    }
  }

  const confirmedByKey = new Map<string, { rank: string; confirmedAt: Date | null }>();
  for (const row of confirmedRows) {
    confirmedByKey.set(`${row.pupilId}:${row.classId}`, {
      rank: row.rank,
      confirmedAt: row.confirmedAt ?? null,
    });
  }

  interface ChangedEventEntry {
    event: RedCardRankChangeEvent;
    beforeSteps: number;
    afterSteps: number;
    confirmedRank: Rank | null;
    rankChange: PupilRankChange | null;
  }

  const changedEntries: ChangedEventEntry[] = [];
  for (const event of events) {
    const confirmed = confirmedByKey.get(`${event.pupilId}:${event.classId}`);
    const confirmedAt = confirmed?.confirmedAt ?? null;
    const { before, after } = buildBeforeAndAfterCards(
      activeCardsByPupil.get(event.pupilId) ?? [],
      event,
    );
    const beforeSteps = effectiveCardDemotionSteps(before, round, confirmedAt);
    const afterSteps = effectiveCardDemotionSteps(after, round, confirmedAt);
    if (beforeSteps === afterSteps) continue;

    const confirmedRank = confirmed && isRank(confirmed.rank) ? confirmed.rank : null;
    changedEntries.push({
      event,
      beforeSteps,
      afterSteps,
      confirmedRank,
      rankChange: confirmedRank
        ? rankChangeFromSuggestion(confirmedRank, beforeSteps, afterSteps)
        : null,
    });
  }

  if (changedEntries.length === 0) return [];

  const unconfirmedEntries = changedEntries.filter((entry) => entry.confirmedRank === null);
  if (unconfirmedEntries.length > 0) {
    const unconfirmedPupilIds = Array.from(
      new Set(unconfirmedEntries.map((entry) => entry.event.pupilId)),
    );
    const unconfirmedClassIds = Array.from(
      new Set(unconfirmedEntries.map((entry) => entry.event.classId)),
    );

    const evalsRes = await getPool().query<EvaluationRow & { pupil_id: number; class_id: number }>(
      `SELECT pupil_id, class_id, teacher_id, subject_code, proposed_status, is_submitted
         FROM evaluations
        WHERE round_id = $1
          AND pupil_id = ANY($2::int[])
          AND class_id = ANY($3::int[])`,
      [round.id, unconfirmedPupilIds, unconfirmedClassIds],
    );

    const evalsByKey = new Map<string, EvaluationRow[]>();
    for (const row of evalsRes.rows) {
      const key = `${row.pupil_id}:${row.class_id}`;
      const list = evalsByKey.get(key);
      if (list) {
        list.push(row);
      } else {
        evalsByKey.set(key, [row]);
      }
    }

    const classIdsNeedingHours = Array.from(
      new Set(
        unconfirmedEntries
          .filter((entry) => evalsByKey.has(`${entry.event.pupilId}:${entry.event.classId}`))
          .map((entry) => entry.event.classId),
      ),
    );

    if (classIdsNeedingHours.length > 0) {
      const hoursRes = await getPool().query<{
        class_id: number;
        teacher_id: number;
        subject_code: string;
        hours: number;
      }>(
        `SELECT class_id, teacher_id, UPPER(TRIM(subject_code)) AS subject_code, COUNT(*)::int AS hours
           FROM timetable_lessons
          WHERE class_id = ANY($1::int[])
          GROUP BY class_id, teacher_id, UPPER(TRIM(subject_code))`,
        [classIdsNeedingHours],
      );

      const hoursMapByClass = new Map<number, Map<string, number>>();
      const totalHoursMapByClass = new Map<number, Map<number, number>>();
      for (const row of hoursRes.rows) {
        let classHours = hoursMapByClass.get(row.class_id);
        if (!classHours) {
          classHours = new Map();
          hoursMapByClass.set(row.class_id, classHours);
        }
        classHours.set(`${row.teacher_id}_${row.subject_code}`, row.hours);

        let classTotals = totalHoursMapByClass.get(row.class_id);
        if (!classTotals) {
          classTotals = new Map();
          totalHoursMapByClass.set(row.class_id, classTotals);
        }
        classTotals.set(row.teacher_id, (classTotals.get(row.teacher_id) ?? 0) + row.hours);
      }

      for (const entry of unconfirmedEntries) {
        const evalRows = evalsByKey.get(`${entry.event.pupilId}:${entry.event.classId}`);
        if (!evalRows || evalRows.length === 0) continue;
        entry.rankChange = rankChangeFromEvaluationRows(
          evalRows,
          hoursMapByClass.get(entry.event.classId) ?? new Map(),
          totalHoursMapByClass.get(entry.event.classId) ?? new Map(),
          entry.beforeSteps,
          entry.afterSteps,
        );
      }
    }
  }

  const notifiableEntries = changedEntries.filter(
    (entry): entry is ChangedEventEntry & { rankChange: PupilRankChange } =>
      entry.rankChange !== null,
  );
  if (notifiableEntries.length === 0) return [];

  const notifiablePupilIds = Array.from(
    new Set(notifiableEntries.map((entry) => entry.event.pupilId)),
  );
  const notifiableClassIds = Array.from(
    new Set(notifiableEntries.map((entry) => entry.event.classId)),
  );
  const notifiableActorIds = Array.from(
    new Set(
      notifiableEntries
        .map((entry) => entry.event.actorTeacherId)
        .filter((id): id is number => id !== null),
    ),
  );

  const [pupilRows, classRows, teacherRows] = await Promise.all([
    db
      .select({ id: pupils.id, fullName: pupils.fullName })
      .from(pupils)
      .where(inArray(pupils.id, notifiablePupilIds)),
    db
      .select({ id: schoolClasses.id, name: schoolClasses.name })
      .from(schoolClasses)
      .where(inArray(schoolClasses.id, notifiableClassIds)),
    notifiableActorIds.length > 0
      ? db
          .select({ id: teachers.id, fullName: teachers.fullName })
          .from(teachers)
          .where(inArray(teachers.id, notifiableActorIds))
      : Promise.resolve<Array<{ id: number; fullName: string }>>([]),
  ]);

  const pupilNameById = new Map(pupilRows.map((row) => [row.id, row.fullName]));
  const classNameById = new Map(classRows.map((row) => [row.id, row.name]));
  const teacherNameById = new Map(teacherRows.map((row) => [row.id, row.fullName]));

  const messages: RedCardMessage[] = [];
  for (const { event, rankChange } of notifiableEntries) {
    const pupilName = pupilNameById.get(event.pupilId);
    if (!pupilName) continue;
    const actorName =
      event.actorTeacherId === null
        ? 'Schulleitung'
        : (teacherNameById.get(event.actorTeacherId) ?? 'Unbekannt');
    messages.push({
      direction: event.direction,
      pupilName,
      className: classNameById.get(event.classId) ?? '—',
      actorName,
      source: event.source,
      rankChange,
      note: cleanTeacherNote(event.note),
      retroactive: event.retroactive === true,
      occurredAt: event.occurredAt ?? new Date(),
    });
  }

  return messages;
}

/**
 * Queue a notification after the card transaction has committed.
 *
 * Sends to every configured transport: the Teams Workflow webhook and/or SMTP
 * e-mail. Intentionally not awaited by the route: the card write must not wait
 * for Teams or the mail server. The helper re-reads the rank state from
 * PostgreSQL, so it also handles concurrent cards correctly (a second active red
 * card causes no second demotion message).
 */
export function queueRedCardRankChange(event: RedCardRankChangeEvent): void {
  const teamsConfigured =
    config.teams.notificationsEnabled && Boolean(config.teams.webhookUrl);
  if (!teamsConfigured && !isEmailConfigured()) return;

  void (async () => {
    const message = await loadRedCardMessage(event);
    if (!message) return;
    await Promise.all([
      postTeamsCard(buildRedCardCard(message)),
      sendRedCardEmail(message),
    ]);
  })().catch((error) => {
    // Do not log the webhook URL, SMTP password or pupil data. A failed
    // notification is visible in the journal only by its error class.
    const name = error instanceof Error ? error.name : 'UnknownError';
    console.warn(`[notifications] rank-change notification skipped (${name})`);
  });
}

/**
 * Batch version of {@link queueRedCardRankChange} for bulk card issue/revoke.
 *
 * Loads the latest round, active cards, confirmed ranks, evaluations, timetable
 * hours, and display names in batched lookups, skips pupils whose demotion step
 * count did not change, and dispatches Teams/email notifications with bounded
 * concurrency.
 */
export function queueRedCardRankChanges(events: ReadonlyArray<RedCardRankChangeEvent>): void {
  if (events.length === 0) return;
  const teamsConfigured =
    config.teams.notificationsEnabled && Boolean(config.teams.webhookUrl);
  if (!teamsConfigured && !isEmailConfigured()) return;

  void (async () => {
    const messages = await loadRedCardMessages(events);
    if (messages.length === 0) return;
    await runWithBoundedConcurrency(
      messages,
      MAX_RANK_NOTIFICATION_CONCURRENCY,
      async (message) => {
        await Promise.all([
          postTeamsCard(buildRedCardCard(message)),
          sendRedCardEmail(message),
        ]);
      },
    );
  })().catch((error) => {
    const name = error instanceof Error ? error.name : 'UnknownError';
    console.warn(`[notifications] rank-change notification skipped (${name})`);
  });
}
