import { and, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import {
  notificationPreferences,
  notificationSubscriptions,
  schoolClasses,
  teachers,
  timeoutIncidents,
  users,
} from '../db/schema.js';
import { escapeHtml, isSmtpConfigured, renderEmailCard, sendMail } from './email.js';
import { HEADMASTER_SHORTNAMES } from './guards.js';
import { formatViennaTime } from './notification-format.js';

/**
 * Per-class event subscriptions.
 *
 * A subscription row is per user and class. The user supplies one address in
 * notification_preferences. Event mails are sent immediately after the card or
 * time-out transaction; a delivery failure never fails the write.
 */

export type NotificationEventType = 'green' | 'yellow' | 'red' | 'timeout' | 'cooldown';

export interface ClassEvent {
  type: NotificationEventType;
  classId: number;
  pupilId?: number;
  pupilName: string;
  teacherId: number | null;
  note?: string | null;
  occurredAt?: Date;
  retroactive?: boolean;
}

export interface TimeoutHistoryEntry {
  sentAt: Date;
  teacherName: string;
  taskAssignment: string;
  retroactive: boolean;
}

const EVENT_COLUMN = {
  green: notificationSubscriptions.green,
  yellow: notificationSubscriptions.yellow,
  red: notificationSubscriptions.red,
  timeout: notificationSubscriptions.timeout,
  cooldown: notificationSubscriptions.cooldown,
} as const;

const EVENT_LABEL: Record<NotificationEventType, string> = {
  green: 'Grüne Karte',
  yellow: 'Gelbe Karte',
  red: 'Rote Karte',
  timeout: 'Time-Out',
  cooldown: 'Cool-Down',
};

async function resolveNames(classId: number, teacherId: number | null) {
  const [schoolClass] = await db
    .select({ name: schoolClasses.name })
    .from(schoolClasses)
    .where(eq(schoolClasses.id, classId))
    .limit(1);

  let teacherName = 'Schulleitung';
  if (teacherId !== null) {
    const [teacher] = await db
      .select({ fullName: teachers.fullName })
      .from(teachers)
      .where(eq(teachers.id, teacherId))
      .limit(1);
    teacherName = teacher?.fullName ?? 'Unbekannt';
  }

  return { className: schoolClass?.name ?? '—', teacherName };
}

async function loadTimeoutHistory(pupilId: number): Promise<TimeoutHistoryEntry[]> {
  const rows = await db
    .select({
      sentAt: timeoutIncidents.sentAt,
      teacherFullName: teachers.fullName,
      taskAssignment: timeoutIncidents.taskAssignment,
      retroactive: timeoutIncidents.retroactive,
    })
    .from(timeoutIncidents)
    .leftJoin(teachers, eq(teachers.id, timeoutIncidents.sentByTeacherId))
    .where(
      and(
        eq(timeoutIncidents.pupilId, pupilId),
        eq(timeoutIncidents.kind, 'timeout'),
      ),
    )
    .orderBy(desc(timeoutIncidents.sentAt), desc(timeoutIncidents.recordedAt));

  return rows.map((row) => ({
    sentAt: row.sentAt instanceof Date ? row.sentAt : new Date(row.sentAt),
    teacherName: row.teacherFullName ?? 'Schulleitung',
    taskAssignment: row.taskAssignment,
    retroactive: Boolean(row.retroactive),
  }));
}

function formatTimeoutHistoryBlocks(
  history: TimeoutHistoryEntry[] | undefined,
  fallbackTotal?: number,
): { textLines: string[]; htmlBlock: string } {
  const entries = history ?? [];
  const totalCount = entries.length > 0 ? entries.length : (fallbackTotal ?? 0);
  if (entries.length === 0 && totalCount <= 0) {
    return { textLines: [], htmlBlock: '' };
  }

  const totalLabel = `Time-Outs insgesamt: ${totalCount}`;
  const formattedEntries = entries.map((entry, idx) => {
    const number = totalCount - idx;
    const when = Number.isNaN(entry.sentAt.getTime())
      ? 'Unbekanntes Datum'
      : formatViennaTime(entry.sentAt);
    const retro = entry.retroactive ? ' (Nachtrag)' : '';
    const teacher = entry.teacherName.trim() || 'Schulleitung';
    const note = entry.taskAssignment.replace(/\s*\r?\n\s*/g, ' ').trim() || 'Keine Notiz hinterlegt.';
    return { number, when, retro, teacher, note };
  });

  const textLines = [
    '',
    totalLabel,
    ...(formattedEntries.length > 0
      ? [
          'Time-Out-Verlauf:',
          ...formattedEntries.map(
            (e) => `- #${e.number} · ${e.when}${e.retro} · ${e.teacher} — ${e.note}`,
          ),
        ]
      : []),
  ];

  const listItemsHtml = formattedEntries
    .map(
      (e) =>
        `<li style="margin:0 0 6px;color:#334155"><strong>#${e.number}</strong> · ${escapeHtml(e.when)}${escapeHtml(e.retro)} · ${escapeHtml(e.teacher)} — ${escapeHtml(e.note)}</li>`,
    )
    .join('');

  const htmlBlock = `
    <div style="margin:0;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px">
      <div style="font-size:13px;font-weight:700;color:#0f172a;margin:0${formattedEntries.length > 0 ? ' 0 6px' : ''}">${escapeHtml(totalLabel)}</div>
      ${
        formattedEntries.length > 0
          ? `<div style="font-size:11px;color:#64748b;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;margin:0 0 8px">Time-Out-Verlauf:</div><ul style="margin:0;padding-left:18px;font-size:13px">${listItemsHtml}</ul>`
          : ''
      }
    </div>
  `.trim();

  return { textLines, htmlBlock };
}

function eventEmail(
  event: ClassEvent,
  className: string,
  teacherName: string,
  timeoutHistory?: TimeoutHistoryEntry[],
): { subject: string; text: string; html: string } {
  const label = `${EVENT_LABEL[event.type]}${event.retroactive ? ' (Nachtrag)' : ''}`;
  const note = event.note?.trim() || 'Keine Notiz hinterlegt.';
  const time = formatViennaTime(event.occurredAt ?? new Date());
  const subject = `SMILE: ${label} – ${event.pupilName} (${className})`;
  const headline = `${event.pupilName} (${className}) · ${label} · ${teacherName} · ${time}`;
  const historyBlock =
    event.type === 'timeout' ? formatTimeoutHistoryBlocks(timeoutHistory) : { textLines: [], htmlBlock: '' };

  const text = [
    headline,
    '',
    note,
    ...historyBlock.textLines,
    ...(config.teams.appUrl ? ['', `In SMILE öffnen: ${config.teams.appUrl}`] : []),
    '',
    'Automatisch gesendet von SMILE.',
  ].join('\n');

  const html = renderEmailCard({
    badge: label,
    tone: event.type,
    meta: `Klasse ${className} · ${time} · ${teacherName}`,
    title: `${event.pupilName} (${className})`,
    noteLabel: event.type === 'timeout' ? 'Arbeitsauftrag / Grund' : 'Notiz',
    note,
    noteHighlight: event.type === 'timeout',
    extraHtml: historyBlock.htmlBlock,
  });

  return { subject, text, html };
}

const MAX_NOTIFICATION_CONCURRENCY = 5;

interface SubscriberRow {
  email: string;
  userRole: string;
  teacherShortName: string | null;
  teacherActive: boolean | null;
}

function buildRecipientsFromRows(
  rows: ReadonlyArray<SubscriberRow>,
  leadershipEmails: ReadonlySet<string>,
): Array<{ email: string; isLeadership: boolean }> {
  const recipientsByAddress = new Map<string, { email: string; isLeadership: boolean }>();
  for (const row of rows) {
    if (row.userRole === 'pupil') continue;
    if (row.userRole !== 'admin' && (row.teacherActive === false || row.teacherActive === null)) {
      continue;
    }
    const email = row.email.trim();
    if (!email) continue;
    const key = email.toLowerCase();
    const isLeadership =
      row.userRole === 'admin' ||
      (row.teacherShortName != null &&
        HEADMASTER_SHORTNAMES.has(row.teacherShortName.trim().toUpperCase())) ||
      leadershipEmails.has(key);
    const existing = recipientsByAddress.get(key);
    recipientsByAddress.set(key, {
      email: existing?.email ?? email,
      isLeadership: (existing?.isLeadership ?? false) || isLeadership,
    });
  }
  return [...recipientsByAddress.values()];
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
        try {
          await worker(item);
        } catch {
          // Best-effort delivery: individual failures must not abort remaining mails.
        }
      }
    }),
  );
}

/**
 * Queue an event mail for every user subscribed to this class and event type.
 * Called after the card/time-out transaction; not awaited by the route.
 */
export function queueClassEventNotification(event: ClassEvent): void {
  if (!isSmtpConfigured()) return;

  void (async () => {
    const rows = await db
      .select({
        email: notificationPreferences.email,
        userRole: users.role,
        teacherShortName: teachers.shortName,
        teacherActive: teachers.active,
      })
      .from(notificationSubscriptions)
      .innerJoin(
        notificationPreferences,
        eq(notificationPreferences.userId, notificationSubscriptions.userId),
      )
      .innerJoin(users, eq(users.id, notificationSubscriptions.userId))
      .leftJoin(teachers, eq(teachers.id, users.teacherId))
      .where(
        and(
          eq(notificationSubscriptions.classId, event.classId),
          eq(EVENT_COLUMN[event.type], true),
          ne(users.role, 'pupil'),
          or(eq(users.role, 'admin'), eq(teachers.active, true)),
        ),
      );

    const leadershipEmails = new Set(
      config.email.leadershipTo.map((addr) => addr.trim().toLowerCase()).filter(Boolean),
    );
    const recipients = buildRecipientsFromRows(rows, leadershipEmails);
    if (recipients.length === 0) return;

    const needsTimeoutHistory =
      event.type === 'timeout' &&
      event.pupilId !== undefined &&
      recipients.some((recipient) => recipient.isLeadership);

    const [{ className, teacherName }, timeoutHistory] = await Promise.all([
      resolveNames(event.classId, event.teacherId),
      needsTimeoutHistory && event.pupilId !== undefined
        ? loadTimeoutHistory(event.pupilId)
        : Promise.resolve<TimeoutHistoryEntry[]>([]),
    ]);

    const standardContent = eventEmail(event, className, teacherName);
    const leadershipContent =
      needsTimeoutHistory && timeoutHistory.length > 0
        ? eventEmail(event, className, teacherName, timeoutHistory)
        : standardContent;

    await Promise.allSettled(
      recipients.map((recipient) =>
        sendMail({
          ...(recipient.isLeadership ? leadershipContent : standardContent),
          to: [recipient.email],
        }),
      ),
    );
  })().catch((error) => {
    const name = error instanceof Error ? error.name : 'UnknownError';
    console.warn(`[notifications] class event delivery skipped (${name})`);
  });
}

/**
 * Batch version of {@link queueClassEventNotification} for bulk card actions.
 *
 * Resolves subscriptions, class names, and teacher names once for the entire
 * batch instead of per card, then delivers per-pupil emails with bounded
 * concurrency so SMTP servers are not hit with dozens of simultaneous sends.
 */
export function queueClassEventNotifications(events: ReadonlyArray<ClassEvent>): void {
  if (!isSmtpConfigured() || events.length === 0) return;

  void (async () => {
    const uniqueClassIds = Array.from(new Set(events.map((event) => event.classId)));
    const uniqueEventTypes = Array.from(new Set(events.map((event) => event.type)));
    const firstEventType = uniqueEventTypes[0];
    const eventFilter =
      uniqueEventTypes.length === 1 && firstEventType !== undefined
        ? eq(EVENT_COLUMN[firstEventType], true)
        : or(...uniqueEventTypes.map((type) => eq(EVENT_COLUMN[type], true)));

    const rows = await db
      .select({
        classId: notificationSubscriptions.classId,
        email: notificationPreferences.email,
        userRole: users.role,
        teacherShortName: teachers.shortName,
        teacherActive: teachers.active,
        green: notificationSubscriptions.green,
        yellow: notificationSubscriptions.yellow,
        red: notificationSubscriptions.red,
        timeout: notificationSubscriptions.timeout,
        cooldown: notificationSubscriptions.cooldown,
      })
      .from(notificationSubscriptions)
      .innerJoin(
        notificationPreferences,
        eq(notificationPreferences.userId, notificationSubscriptions.userId),
      )
      .innerJoin(users, eq(users.id, notificationSubscriptions.userId))
      .leftJoin(teachers, eq(teachers.id, users.teacherId))
      .where(
        and(
          inArray(notificationSubscriptions.classId, uniqueClassIds),
          eventFilter,
          ne(users.role, 'pupil'),
          or(eq(users.role, 'admin'), eq(teachers.active, true)),
        ),
      );

    if (rows.length === 0) return;

    const leadershipEmails = new Set(
      config.email.leadershipTo.map((addr) => addr.trim().toLowerCase()).filter(Boolean),
    );

    const rowsByClassAndType = new Map<string, SubscriberRow[]>();
    for (const row of rows) {
      for (const type of uniqueEventTypes) {
        if (!row[type]) continue;
        const key = `${row.classId}:${type}`;
        const list = rowsByClassAndType.get(key);
        if (list) {
          list.push(row);
        } else {
          rowsByClassAndType.set(key, [row]);
        }
      }
    }

    const recipientsByClassAndType = new Map<
      string,
      Array<{ email: string; isLeadership: boolean }>
    >();
    for (const [key, matchingRows] of rowsByClassAndType) {
      const recipients = buildRecipientsFromRows(matchingRows, leadershipEmails);
      if (recipients.length > 0) {
        recipientsByClassAndType.set(key, recipients);
      }
    }

    const deliverableEvents = events
      .map((event) => ({
        event,
        recipients: recipientsByClassAndType.get(`${event.classId}:${event.type}`) ?? [],
      }))
      .filter((entry) => entry.recipients.length > 0);

    if (deliverableEvents.length === 0) return;

    const neededClassIds = Array.from(
      new Set(deliverableEvents.map((entry) => entry.event.classId)),
    );
    const neededTeacherIds = Array.from(
      new Set(
        deliverableEvents
          .map((entry) => entry.event.teacherId)
          .filter((id): id is number => id !== null),
      ),
    );
    const timeoutHistoryPupilIds = Array.from(
      new Set(
        deliverableEvents
          .flatMap((entry) =>
            entry.event.type === 'timeout' &&
            entry.event.pupilId !== undefined &&
            entry.recipients.some((recipient) => recipient.isLeadership)
              ? [entry.event.pupilId]
              : [],
          ),
      ),
    );

    const [classRows, teacherRows, timeoutHistoryRows] = await Promise.all([
      db
        .select({ id: schoolClasses.id, name: schoolClasses.name })
        .from(schoolClasses)
        .where(inArray(schoolClasses.id, neededClassIds)),
      neededTeacherIds.length > 0
        ? db
            .select({ id: teachers.id, fullName: teachers.fullName })
            .from(teachers)
            .where(inArray(teachers.id, neededTeacherIds))
        : Promise.resolve<Array<{ id: number; fullName: string }>>([]),
      timeoutHistoryPupilIds.length > 0
        ? db
            .select({
              pupilId: timeoutIncidents.pupilId,
              sentAt: timeoutIncidents.sentAt,
              teacherFullName: teachers.fullName,
              taskAssignment: timeoutIncidents.taskAssignment,
              retroactive: timeoutIncidents.retroactive,
            })
            .from(timeoutIncidents)
            .leftJoin(teachers, eq(teachers.id, timeoutIncidents.sentByTeacherId))
            .where(
              and(
                inArray(timeoutIncidents.pupilId, timeoutHistoryPupilIds),
                eq(timeoutIncidents.kind, 'timeout'),
              ),
            )
            .orderBy(desc(timeoutIncidents.sentAt), desc(timeoutIncidents.recordedAt))
        : Promise.resolve<
            Array<{
              pupilId: number;
              sentAt: Date | string;
              teacherFullName: string | null;
              taskAssignment: string;
              retroactive: boolean;
            }>
          >([]),
    ]);

    const classNameById = new Map(classRows.map((row) => [row.id, row.name]));
    const teacherNameById = new Map(teacherRows.map((row) => [row.id, row.fullName]));
    const timeoutHistoryByPupil = new Map<number, TimeoutHistoryEntry[]>();
    for (const row of timeoutHistoryRows) {
      const entry: TimeoutHistoryEntry = {
        sentAt: row.sentAt instanceof Date ? row.sentAt : new Date(row.sentAt),
        teacherName: row.teacherFullName ?? 'Schulleitung',
        taskAssignment: row.taskAssignment,
        retroactive: Boolean(row.retroactive),
      };
      const list = timeoutHistoryByPupil.get(row.pupilId);
      if (list) {
        list.push(entry);
      } else {
        timeoutHistoryByPupil.set(row.pupilId, [entry]);
      }
    }

    const mailTasks: Array<{ to: string[]; subject: string; text: string; html: string }> = [];
    for (const { event, recipients } of deliverableEvents) {
      const className = classNameById.get(event.classId) ?? '—';
      const teacherName =
        event.teacherId === null
          ? 'Schulleitung'
          : (teacherNameById.get(event.teacherId) ?? 'Unbekannt');
      const timeoutHistory =
        event.type === 'timeout' && event.pupilId !== undefined
          ? (timeoutHistoryByPupil.get(event.pupilId) ?? [])
          : [];
      const standardContent = eventEmail(event, className, teacherName);
      const leadershipContent =
        event.type === 'timeout' && timeoutHistory.length > 0
          ? eventEmail(event, className, teacherName, timeoutHistory)
          : standardContent;

      for (const recipient of recipients) {
        mailTasks.push({
          ...(recipient.isLeadership ? leadershipContent : standardContent),
          to: [recipient.email],
        });
      }
    }

    await runWithBoundedConcurrency(mailTasks, MAX_NOTIFICATION_CONCURRENCY, async (mail) => {
      await sendMail(mail);
    });
  })().catch((error) => {
    const name = error instanceof Error ? error.name : 'UnknownError';
    console.warn(`[notifications] class event delivery skipped (${name})`);
  });
}

export interface TimeoutEscalationEvent {
  classId: number;
  pupilId?: number;
  pupilName: string;
  teacherId: number | null;
  totalTimeouts: number;
  note?: string | null;
  occurredAt?: Date;
  retroactive?: boolean;
}

export function buildTimeoutEscalationEmail(
  event: TimeoutEscalationEvent,
  className: string,
  teacherName: string,
  timeoutHistory?: TimeoutHistoryEntry[],
): { subject: string; text: string; html: string } {
  const totalCount =
    timeoutHistory && timeoutHistory.length > 0 ? timeoutHistory.length : event.totalTimeouts;
  const time = formatViennaTime(event.occurredAt ?? new Date());
  const note = event.note?.trim() || 'Keine Notiz hinterlegt.';
  const subject = `SMILE: Time-Out-Eskalation (${totalCount})${event.retroactive ? ' – Nachtrag' : ''} – ${event.pupilName} (${className})`;
  const headline = `${event.pupilName} (${className}) · Time-Out-Eskalation (${totalCount})${event.retroactive ? ' (Nachtrag)' : ''} · ${teacherName} · ${time}`;
  const historyBlock = formatTimeoutHistoryBlocks(timeoutHistory, totalCount);

  const text = [
    headline,
    '',
    note,
    ...historyBlock.textLines,
    ...(config.teams.appUrl ? ['', `In SMILE öffnen: ${config.teams.appUrl}`] : []),
    '',
    'Automatisch gesendet von SMILE.',
  ].join('\n');

  const html = renderEmailCard({
    badge: `Time-Out-Eskalation (${totalCount})${event.retroactive ? ' · Nachtrag' : ''}`,
    tone: 'timeout',
    meta: `Klasse ${className} · ${time} · ${teacherName}`,
    title: `${event.pupilName} (${className})`,
    noteLabel: 'Arbeitsauftrag / Grund',
    note,
    noteHighlight: true,
    extraHtml: historyBlock.htmlBlock,
  });

  return { subject, text, html };
}

/**
 * Mandatory MED/SLC mail when a pupil reaches 3, 6, 9, ... time-outs. Recipients
 * come from LEADERSHIP_NOTIFICATION_EMAILS; this is independent of subscriptions.
 */
export function queueTimeoutEscalationNotification(event: TimeoutEscalationEvent): void {
  if (!isSmtpConfigured() || config.email.leadershipTo.length === 0) return;

  void (async () => {
    const [{ className, teacherName }, timeoutHistory] = await Promise.all([
      resolveNames(event.classId, event.teacherId),
      event.pupilId !== undefined
        ? loadTimeoutHistory(event.pupilId)
        : Promise.resolve<TimeoutHistoryEntry[]>([]),
    ]);
    const content = buildTimeoutEscalationEmail(event, className, teacherName, timeoutHistory);

    await sendMail({
      to: config.email.leadershipTo,
      ...content,
    });
  })().catch((error) => {
    const name = error instanceof Error ? error.name : 'UnknownError';
    console.warn(`[notifications] escalation delivery skipped (${name})`);
  });
}

export type TimeoutEscalationUpdateAction = 'scheduled' | 'completed' | 'reopened';

export interface TimeoutEscalationUpdateEvent {
  action: TimeoutEscalationUpdateAction;
  classId: number;
  pupilId: number;
  pupilName: string;
  milestoneCount: number;
  teacherId: number | null;
  contactChannel?: 'phone' | 'email' | 'in_person' | 'other' | null;
  scheduledFor?: Date | null;
  notes?: string | null;
  reopenReason?: string | null;
  occurredAt?: Date;
}

const ESCALATION_ACTION_META: Record<
  TimeoutEscalationUpdateAction,
  { badge: string; subjectLabel: string; tone: 'yellow' | 'green' | 'timeout' }
> = {
  scheduled: {
    badge: 'Nachholtermin vereinbart',
    subjectLabel: 'Nachholtermin vereinbart',
    tone: 'yellow',
  },
  completed: {
    badge: 'Nachholtermin abgeschlossen',
    subjectLabel: 'Nachholtermin abgeschlossen',
    tone: 'green',
  },
  reopened: {
    badge: 'Eskalation wieder geöffnet',
    subjectLabel: 'Eskalation wieder geöffnet',
    tone: 'timeout',
  },
};

const CONTACT_CHANNEL_LABEL: Record<string, string> = {
  phone: 'Telefon',
  email: 'E-Mail',
  in_person: 'Persönlich',
  other: 'Sonstiges',
};

export function buildTimeoutEscalationUpdateEmail(
  event: TimeoutEscalationUpdateEvent,
  className: string,
  teacherName: string,
): { subject: string; text: string; html: string } {
  const meta = ESCALATION_ACTION_META[event.action];
  const time = formatViennaTime(event.occurredAt ?? new Date());
  const subject = `SMILE: ${meta.subjectLabel} (${event.milestoneCount}. Time-Out) – ${event.pupilName} (${className})`;
  const headline = `${event.pupilName} (${className}) · ${meta.subjectLabel} (${event.milestoneCount}. Time-Out) · ${teacherName} · ${time}`;

  const detailLines: string[] = [];
  if (event.scheduledFor && !Number.isNaN(event.scheduledFor.getTime())) {
    detailLines.push(`Nachholtermin: ${formatViennaTime(event.scheduledFor)}`);
  }
  if (event.contactChannel && CONTACT_CHANNEL_LABEL[event.contactChannel]) {
    detailLines.push(`Kontaktkanal: ${CONTACT_CHANNEL_LABEL[event.contactChannel]}`);
  }
  if (event.action === 'reopened' && event.reopenReason?.trim()) {
    detailLines.push(`Grund für Wiederöffnung: ${event.reopenReason.trim()}`);
  }
  const note = event.notes?.trim() || 'Keine Notiz hinterlegt.';

  const text = [
    headline,
    ...(detailLines.length > 0 ? ['', ...detailLines] : []),
    '',
    note,
    ...(config.teams.appUrl ? ['', `In SMILE öffnen: ${config.teams.appUrl}`] : []),
    '',
    'Automatisch gesendet von SMILE.',
  ].join('\n');

  const extraHtml =
    detailLines.length > 0
      ? `<div style="margin:0;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;font-size:13px;color:#334155">${detailLines
          .map((line) => `<div style="margin:0 0 4px">${escapeHtml(line)}</div>`)
          .join('')}</div>`
      : '';

  const html = renderEmailCard({
    badge: `${meta.badge} · ${event.milestoneCount}. Time-Out`,
    tone: meta.tone,
    meta: `Klasse ${className} · ${time} · ${teacherName}`,
    title: `${event.pupilName} (${className})`,
    noteLabel: 'Notiz der Schulleitung',
    note,
    noteHighlight: event.action === 'reopened',
    extraHtml,
  });

  return { subject, text, html };
}

/**
 * Notify subscribed homeroom/class teachers when school leadership schedules,
 * completes, or reopens a Time-Out escalation. Runs fire-and-forget after the
 * DB transaction; delivery failures never fail or roll back the write.
 */
export function queueTimeoutEscalationUpdateNotification(
  event: TimeoutEscalationUpdateEvent,
): void {
  if (!isSmtpConfigured()) return;

  void (async () => {
    const rows = await db
      .select({
        email: notificationPreferences.email,
        userRole: users.role,
        teacherActive: teachers.active,
      })
      .from(notificationSubscriptions)
      .innerJoin(
        notificationPreferences,
        eq(notificationPreferences.userId, notificationSubscriptions.userId),
      )
      .innerJoin(users, eq(users.id, notificationSubscriptions.userId))
      .leftJoin(teachers, eq(teachers.id, users.teacherId))
      .where(
        and(
          eq(notificationSubscriptions.classId, event.classId),
          eq(notificationSubscriptions.timeout, true),
          ne(users.role, 'pupil'),
          or(eq(users.role, 'admin'), eq(teachers.active, true)),
        ),
      );

    const recipientsByAddress = new Map<string, string>();
    for (const row of rows) {
      if (row.userRole === 'pupil') continue;
      if (row.userRole !== 'admin' && (row.teacherActive === false || row.teacherActive === null)) {
        continue;
      }
      const email = row.email.trim();
      if (!email) continue;
      const key = email.toLowerCase();
      if (!recipientsByAddress.has(key)) {
        recipientsByAddress.set(key, email);
      }
    }

    const recipients = [...recipientsByAddress.values()];
    if (recipients.length === 0) return;

    const { className, teacherName } = await resolveNames(event.classId, event.teacherId);
    const content = buildTimeoutEscalationUpdateEmail(event, className, teacherName);

    await Promise.allSettled(
      recipients.map((email) =>
        sendMail({
          ...content,
          to: [email],
        }),
      ),
    );
  })().catch((error) => {
    const name = error instanceof Error ? error.name : 'UnknownError';
    console.warn(`[notifications] escalation update delivery skipped (${name})`);
  });
}

/** Exported for tests. */
export function buildEventEmail(
  event: ClassEvent,
  className: string,
  teacherName: string,
  timeoutHistory?: TimeoutHistoryEntry[],
) {
  return eventEmail(event, className, teacherName, timeoutHistory);
}
