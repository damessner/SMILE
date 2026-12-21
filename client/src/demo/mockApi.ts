/**
 * Demo-only fixture implementation of `services/api`.
 *
 * Aliased in by vite.demo.config.ts (and vitest.demo.config.ts), so the real,
 * redesigned components render against this data. Every function the real
 * module exports is re-exported here; anything without a fixture resolves to
 * a harmless empty object.
 */

export const SESSION_EXPIRED_EVENT = 'smile-session-expired';

export class ApiError extends Error {
  status: number;
  code?: string;
  details: Record<string, unknown>;
  constructor(
    message: string,
    status: number,
    code?: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const todayAt = (h: number, m = 0): string => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

const dayOfWeek = (() => {
  const dow = ((new Date().getDay() + 6) % 7) + 1; // Mon=1 .. Sun=7
  return dow >= 1 && dow <= 5 ? dow : 1;
})();

export const DEMO_USER = {
  id: 'u-med',
  username: 'med',
  email: 'maria.einfalt@schule.at',
  hasRecoveryEmail: true,
  role: 'head_teacher',
  teacherId: 7,
  teacher: { id: 7, shortName: 'MED', fullName: 'Maria Einfalt' },
  mustChangePassword: false,
  schoolWideBehaviour: true,
};

const CLASSES = [
  {
    id: 1,
    name: '1a',
    grade: 1,
    canRate: true,
    canAccessRaster: true,
    mySubjects: [
      { code: 'D', name: 'Deutsch', isCoreSmile: true, hours: 4 },
      { code: 'M', name: 'Mathematik', isCoreSmile: true, hours: 4 },
    ],
  },
  {
    id: 2,
    name: '2b',
    grade: 2,
    canRate: true,
    canAccessRaster: false,
    mySubjects: [{ code: 'E', name: 'Englisch', isCoreSmile: false, hours: 3 }],
  },
  {
    id: 3,
    name: '3a',
    grade: 3,
    isKv: true,
    headTeacher1: 'Mag. Weber',
    canRate: true,
    canAccessRaster: true,
    mySubjects: [
      { code: 'D', name: 'Deutsch', isCoreSmile: true, hours: 5 },
      { code: 'M', name: 'Mathematik', isCoreSmile: true, hours: 4 },
      { code: 'BU', name: 'Bildnerische Erziehung', isCoreSmile: false, hours: 2 },
    ],
  },
  { id: 4, name: '4c', grade: 4, canRate: false, canAccessRaster: false, mySubjects: [] },
];

const CRITERIA = [
  {
    id: 'crit-1',
    name: 'Mitarbeit im Unterricht',
    position: 1,
    items: [
      { key: 'm1', label: 'Beteiligt sich aktiv am Unterrichtsgespräch' },
      { key: 'm2', label: 'Stellt Fragen und durchdenkt Beiträge' },
      { key: 'm3', label: 'Arbeitet konzentriert mit' },
      { key: 'm4', label: 'Hält sich an die Gesprächsregeln' },
      { key: 'm5', label: 'Übernimmt Verantwortung im Team' },
      { key: 'm6', label: 'Präsentiert Ergebnisse verständlich' },
    ],
  },
  {
    id: 'crit-2',
    name: 'Sozialverhalten',
    position: 2,
    items: [
      { key: 's1', label: 'Geht respektvoll mit Mitschüler*innen um' },
      { key: 's2', label: 'Hilft anderen ohne Aufforderung' },
      { key: 's3', label: 'Hält Konflikte konstruktiv' },
      { key: 's4', label: 'Nimmt Rücksicht auf die Klasse' },
      { key: 's5', label: 'Zeigt Zivilcourage' },
      { key: 's6', label: 'Pflegt sorgsam mit fremdem Eigentum' },
    ],
  },
  {
    id: 'crit-3',
    name: 'Lernverhalten & Sorgfalt',
    position: 3,
    items: [
      { key: 'l1', label: 'Erledigt Aufgaben vollständig' },
      { key: 'l2', label: 'Arbeitet sorgfältig und genau' },
      { key: 'l3', label: 'Organisiert sich selbstständig' },
      { key: 'l4', label: 'Hält Heft/Mappe in Ordnung' },
      { key: 'l5', label: 'Bereitet sich auf Stunden vor' },
      { key: 'l6', label: 'Nutzt Lernmaterial sinnvoll' },
    ],
  },
];

const RUBRIC_KEYS = CRITERIA.flatMap((c) => c.items.map((i) => i.key));

const ratingForRank = (rank: string | null): ((key: string, i: number) => string) => {
  if (rank === 'Meister') return (_k, i) => (i % 6 === 5 ? 'smile' : 'crown');
  if (rank === 'Geselle') return (_k, i) => (i % 3 === 0 ? 'meh' : 'smile');
  if (rank === 'Lehrling') return (_k, i) => (i % 2 === 0 ? 'meh' : 'frown');
  return () => '';
};

function makeEvaluation(
  pupilId: number,
  subjectCode: string,
  rank: string | null,
  submitted: boolean,
) {
  const rating = ratingForRank(rank);
  return {
    id: `ev-${pupilId}-${subjectCode}`,
    roundId: 'round-2026-w48',
    pupilId,
    classId: 3,
    subjectCode,
    teacherId: 7,
    proposedStatus: rank,
    nextStep: null,
    comment:
      submitted && rank === 'Lehrling' ? 'Braucht engere Begleitung in den nächsten Wochen.' : null,
    isSubmitted: submitted,
    submittedAt: submitted ? todayAt(8, 30) : null,
    submittedByTeacherId: submitted ? 7 : null,
    items: RUBRIC_KEYS.map((key, i) => ({
      id: `it-${pupilId}-${subjectCode}-${key}`,
      evaluationId: `ev-${pupilId}-${subjectCode}`,
      criterionId: CRITERIA[Math.floor(i / 6)]!.id,
      itemKey: key,
      rating: rating(key, i),
      version: 1,
      updatedAt: todayAt(9, i),
    })),
  };
}

const PUPIL_SEED: Array<{
  id: number;
  fullName: string;
  rank: string | null;
  submitted?: boolean;
}> = [
  { id: 101, fullName: 'Lena Berger', rank: 'Meister', submitted: true },
  { id: 102, fullName: 'Max Fuchs', rank: 'Geselle', submitted: true },
  { id: 103, fullName: 'Anna Hofer', rank: 'Geselle', submitted: true },
  { id: 104, fullName: 'Jonas Wieser', rank: 'Meister', submitted: true },
  { id: 105, fullName: 'Sophie Leitner', rank: 'Geselle', submitted: false },
  { id: 106, fullName: 'Felix Steiner', rank: 'Meister', submitted: true },
  { id: 107, fullName: 'Emma Pichler', rank: 'Lehrling', submitted: true },
  { id: 108, fullName: 'Lukas Gruber', rank: 'Geselle', submitted: false },
  { id: 109, fullName: 'Mia Santner', rank: null, submitted: false },
  { id: 110, fullName: 'Noah Ebner', rank: 'Meister', submitted: true },
];

const PUPILS_3A = PUPIL_SEED.map((p) => ({
  id: p.id,
  classId: 3,
  fullName: p.fullName,
  isArchived: false,
  finalRank: p.rank,
  finalRankConfirmedAt: p.submitted ? todayAt(8, 0) : null,
  rankDemotionSteps: 0,
  greenCardCount: 0,
  yellowCardCount: 0,
  redCardCount: 0,
  assignedTeachers: { D: [7], M: [7], BU: [12] },
  assignedGroups: {},
  cards: [],
  evaluations: [
    makeEvaluation(p.id, 'D', p.rank, p.submitted ?? false),
    makeEvaluation(p.id, 'M', p.rank, p.submitted ?? false),
    makeEvaluation(p.id, 'BU', p.rank === 'Lehrling' ? 'Geselle' : p.rank, false),
  ],
}));

const PUPILS_1A = [
  { id: 201, fullName: 'Clara Auer', rank: 'Meister' },
  { id: 202, fullName: 'David Brenner', rank: 'Geselle' },
  { id: 203, fullName: 'Elena Doppler', rank: 'Lehrling' },
].map((p) => ({
  id: p.id,
  classId: 1,
  fullName: p.fullName,
  isArchived: false,
  finalRank: p.rank,
  finalRankConfirmedAt: todayAt(8, 0),
  rankDemotionSteps: 0,
  greenCardCount: 1,
  yellowCardCount: 0,
  redCardCount: 0,
  cards: [],
  evaluations: [makeEvaluation(p.id, 'D', p.rank, true)],
}));

const CARDS_3A = [
  {
    id: 'card-1',
    pupil_id: 101,
    class_id: 3,
    teacher_id: 7,
    teacher_short: 'MED',
    teacher_name: 'Maria Einfalt',
    card_type: 'green',
    note: 'Hervorragendes Referat zu „Ernährung“.',
    created_at: todayAt(9, 32),
  },
  {
    id: 'card-2',
    pupil_id: 101,
    class_id: 3,
    teacher_id: 12,
    teacher_short: 'SCH',
    teacher_name: 'Stefan Schmidt',
    card_type: 'green',
    note: 'Plakat sehr sorgfältig gestaltet.',
    created_at: todayAt(10, 14),
  },
  {
    id: 'card-3',
    pupil_id: 103,
    class_id: 3,
    teacher_id: 12,
    teacher_short: 'SCH',
    teacher_name: 'Stefan Schmidt',
    card_type: 'yellow',
    note: 'Lärm im Gang während der Stillarbeit.',
    created_at: todayAt(10, 5),
  },
  {
    id: 'card-4',
    pupil_id: 103,
    class_id: 3,
    teacher_id: 7,
    teacher_short: 'MED',
    teacher_name: 'Maria Einfalt',
    card_type: 'yellow',
    note: 'Handy trotz Aufforderung in der Hand.',
    created_at: todayAt(11, 2),
  },
  {
    id: 'card-5',
    pupil_id: 107,
    class_id: 3,
    teacher_id: 7,
    teacher_short: 'MED',
    teacher_name: 'Maria Einfalt',
    card_type: 'red',
    note: 'Mutwillige Beschädigung eines Klassentisches. Eltern und Direktion informiert.',
    created_at: todayAt(8, 50),
  },
  {
    id: 'card-6',
    pupil_id: 108,
    class_id: 3,
    teacher_id: 12,
    teacher_short: 'SCH',
    teacher_name: 'Stefan Schmidt',
    card_type: 'yellow',
    note: 'Nicht vorbereitet, keine Unterlagen.',
    created_at: todayAt(9, 58),
  },
  {
    id: 'card-7',
    pupil_id: 102,
    class_id: 3,
    teacher_id: 7,
    teacher_short: 'MED',
    teacher_name: 'Maria Einfalt',
    card_type: 'green',
    note: null,
    created_at: todayAt(11, 40),
  },
];

const CARDS_1A = [
  {
    id: 'card-10',
    pupil_id: 201,
    class_id: 1,
    teacher_id: 7,
    teacher_short: 'MED',
    teacher_name: 'Maria Einfalt',
    card_type: 'green',
    note: 'Gute mündliche Mitarbeit.',
    created_at: todayAt(9, 10),
  },
  {
    id: 'card-11',
    pupil_id: 203,
    class_id: 1,
    teacher_id: 7,
    teacher_short: 'MED',
    teacher_name: 'Maria Einfalt',
    card_type: 'yellow',
    note: 'Unruhiges Verhalten in der 2. Stunde.',
    created_at: todayAt(10, 45),
  },
];

const ACTIVE_TIMEOUTS = [
  {
    id: 'to-9',
    pupil_id: 103,
    class_id: 3,
    sent_by_teacher_id: 12,
    sent_at: new Date(Date.now() - 8 * 60_000).toISOString(),
    arrived_at: null,
    checked_in_by: null,
    checked_in_by_short: null,
    task_assignment:
      'Stillarbeit: Kapitel 5 lesen, 3 Fragen schriftlich beantworten. Danach Rücksprache mit MED.',
    kind: 'timeout',
    status: 'active',
    pupil_name: 'Anna Hofer',
    class_name: '3a',
    sent_by_short: 'SCH',
    sent_by_name: 'Stefan Schmidt',
  },
  {
    id: 'to-10',
    pupil_id: 201,
    class_id: 1,
    sent_by_teacher_id: 7,
    sent_at: new Date(Date.now() - 12 * 60_000).toISOString(),
    arrived_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    checked_in_by: 7,
    checked_in_by_short: 'MED',
    task_assignment: 'Kurze Auszeit im Lernraum, danach wieder in die Klasse.',
    kind: 'cooldown',
    status: 'active',
    pupil_name: 'Clara Auer',
    class_name: '1a',
    sent_by_short: 'MED',
    sent_by_name: 'Maria Einfalt',
  },
];

const TIMEOUT_HISTORY = [
  {
    ...ACTIVE_TIMEOUTS[0]!,
    id: 'to-5',
    status: 'resolved',
    resolved_at: todayAt(10, 40),
    resolution_note: 'Auftrag erledigt.',
    pupil_id: 108,
    pupil_name: 'Lukas Gruber',
    sent_at: todayAt(9, 50),
  },
  {
    ...ACTIVE_TIMEOUTS[1]!,
    id: 'to-6',
    kind: 'timeout',
    status: 'resolved',
    resolved_at: todayAt(10, 15),
    pupil_id: 202,
    class_id: 1,
    class_name: '1a',
    pupil_name: 'David Brenner',
    sent_at: todayAt(9, 30),
  },
  {
    ...ACTIVE_TIMEOUTS[0]!,
    id: 'to-7',
    status: 'resolved',
    retroactive: true,
    resolved_at: todayAt(8, 0),
    pupil_id: 203,
    class_id: 1,
    class_name: '1a',
    pupil_name: 'Elena Doppler',
    sent_at: todayAt(7, 55),
  },
];

const CLASS_TIMEOUTS_3A = [
  { ...TIMEOUT_HISTORY[0]! },
  {
    id: 'to-8',
    pupil_id: 107,
    class_id: 3,
    sent_by_teacher_id: 7,
    sent_at: todayAt(8, 50),
    task_assignment: 'Reflexionsbogen ausfüllen.',
    kind: 'timeout',
    status: 'resolved',
    resolved_at: todayAt(9, 25),
    pupil_name: 'Emma Pichler',
    class_name: '3a',
    sent_by_short: 'MED',
    sent_by_name: 'Maria Einfalt',
  },
];

const TIMETABLE = {
  dayOfWeek,
  period: 3,
  currentLesson: {
    classId: 3,
    className: '3a',
    class_name: '3a',
    subjectCode: 'D',
    subject_code: 'D',
  },
  nextLesson: {
    classId: 2,
    className: '2b',
    class_name: '2b',
    subjectCode: 'E',
    subject_code: 'E',
  },
  todayLessons: [
    { period: 1, className: '1a', class_name: '1a', subjectCode: 'M', subject_code: 'M' },
    { period: 2, className: '3a', class_name: '3a', subjectCode: 'D', subject_code: 'D' },
    { period: 3, className: '3a', class_name: '3a', subjectCode: 'M', subject_code: 'M' },
    { period: 4, className: '2b', class_name: '2b', subjectCode: 'E', subject_code: 'E' },
    { period: 5, className: 'LW', class_name: 'LW', subjectCode: 'LW', subject_code: 'LW' },
  ],
};

const heatMatrix = [
  [1, 0, 2, 0, 1, 0],
  [0, 2, 5, 3, 1, 0],
  [2, 1, 6, 4, 2, 1],
  [1, 0, 2, 1, 0, 0],
  [0, 1, 3, 2, 1, 0],
];

const STATISTICS = {
  classes: CLASSES.map(({ id, name, grade }) => ({ id, name, grade })),
  meta: { lastUntisSyncAt: new Date(Date.now() - 47 * 60 * 1000).toISOString() },
  pupils: [
    { id: 107, fullName: 'Emma Pichler', conferenceDecision: { rank: 'Lehrling' } },
    { id: 103, fullName: 'Anna Hofer', conferenceDecision: { rank: 'Geselle' } },
    { id: 108, fullName: 'Lukas Gruber', conferenceDecision: { rank: 'Geselle' } },
    { id: 203, fullName: 'Elena Doppler', conferenceDecision: { rank: 'Lehrling' } },
    { id: 101, fullName: 'Lena Berger', conferenceDecision: { rank: 'Meister' } },
    { id: 102, fullName: 'Max Fuchs', conferenceDecision: { rank: 'Geselle' } },
  ],
  cardsSummary: {
    totals: { green: 24, yellow: 7, red: 2, timeout: 5, cooldown: 3, total: 41 },
    incidentsByDayOfWeek: [
      { day: 1, dayName: 'Montag', count: 4 },
      { day: 2, dayName: 'Dienstag', count: 11 },
      { day: 3, dayName: 'Mittwoch', count: 16 },
      { day: 4, dayName: 'Donnerstag', count: 4 },
      { day: 5, dayName: 'Freitag', count: 6 },
    ],
    incidentsByPeriod: [
      { period: 1, label: '1. Stunde', time: '08:00–08:50', count: 4 },
      { period: 2, label: '2. Stunde', time: '08:55–09:45', count: 5 },
      { period: 3, label: '3. Stunde', time: '10:05–10:55', count: 16 },
      { period: 4, label: '4. Stunde', time: '11:00–11:50', count: 9 },
      { period: 5, label: '5. Stunde', time: '12:00–12:50', count: 5 },
      { period: 6, label: '6. Stunde', time: '13:00–13:50', count: 2 },
    ],
    incidentsByDayPeriod: heatMatrix,
  },
  classBreakdown: [
    {
      classId: 1,
      className: '1a',
      grade: 1,
      pupilCount: 22,
      green: 9,
      yellow: 2,
      red: 0,
      cooldown: 1,
      timeout: 2,
      totalCards: 12,
      totalIncidents: 3,
    },
    {
      classId: 2,
      className: '2b',
      grade: 2,
      pupilCount: 24,
      green: 5,
      yellow: 1,
      red: 1,
      cooldown: 0,
      timeout: 1,
      totalCards: 8,
      totalIncidents: 2,
    },
    {
      classId: 3,
      className: '3a',
      grade: 3,
      pupilCount: 23,
      green: 8,
      yellow: 3,
      red: 1,
      cooldown: 1,
      timeout: 2,
      totalCards: 15,
      totalIncidents: 4,
    },
    {
      classId: 4,
      className: '4c',
      grade: 4,
      pupilCount: 21,
      green: 2,
      yellow: 1,
      red: 0,
      cooldown: 1,
      timeout: 0,
      totalCards: 4,
      totalIncidents: 1,
    },
  ],
  tagBreakdown: [
    {
      tagId: 'tag-hilfsbereit',
      targetType: 'green',
      label: 'Hilfsbereitschaft',
      isActive: true,
      count: 14,
    },
    {
      tagId: 'tag-stoerung',
      targetType: 'yellow',
      label: 'Unterrichtsstörung',
      isActive: true,
      count: 9,
    },
    {
      tagId: 'tag-hausuebung',
      targetType: 'timeout',
      label: 'Hausübung vergessen',
      isActive: true,
      count: 5,
    },
    {
      tagId: 'tag-elterngespraech',
      targetType: 'stage_action',
      label: 'Elterngespräch',
      isActive: true,
      count: 3,
    },
  ],
  pupilCardStats: [
    {
      id: 107,
      fullName: 'Emma Pichler',
      classId: 3,
      className: '3a',
      grade: 3,
      green: 0,
      yellow: 1,
      red: 1,
      timeout: 1,
      cooldown: 0,
      total: 3,
      stage: { level: -5, title: 'Wiedergutmachung, Aufträge f.d. Gemeinschaft', type: 'red' },
      trend14d: { prev: 1, curr: 3, delta: 2 },
      lastAction: {
        date: new Date(Date.now() - 2 * 86400000).toISOString(),
        stageLevel: -5,
        stageTitle: 'Wiedergutmachung, Aufträge f.d. Gemeinschaft',
        status: 'pending',
        notes: 'Elterngespräch vereinbart',
      },
    },
    {
      id: 103,
      fullName: 'Anna Hofer',
      classId: 3,
      className: '3a',
      grade: 3,
      green: 1,
      yellow: 2,
      red: 0,
      timeout: 1,
      cooldown: 0,
      total: 4,
      stage: { level: -5, title: 'Wiedergutmachung, Aufträge f.d. Gemeinschaft', type: 'red' },
      trend14d: { prev: 3, curr: 1, delta: -2 },
      lastAction: null,
    },
    {
      id: 108,
      fullName: 'Lukas Gruber',
      classId: 3,
      className: '3a',
      grade: 3,
      green: 0,
      yellow: 1,
      red: 0,
      timeout: 1,
      cooldown: 0,
      total: 2,
      stage: { level: -1, title: 'Ermahnung und Zurechtweisung', type: 'red' },
      trend14d: { prev: 0, curr: 2, delta: 2 },
      lastAction: null,
    },
    {
      id: 203,
      fullName: 'Elena Doppler',
      classId: 1,
      className: '1a',
      grade: 1,
      green: 0,
      yellow: 1,
      red: 0,
      timeout: 1,
      cooldown: 1,
      total: 3,
      stage: { level: -5, title: 'Wiedergutmachung, Aufträge f.d. Gemeinschaft', type: 'red' },
      trend14d: { prev: 2, curr: 1, delta: -1 },
      lastAction: null,
    },
    {
      id: 101,
      fullName: 'Lena Berger',
      classId: 3,
      className: '3a',
      grade: 3,
      green: 2,
      yellow: 0,
      red: 0,
      timeout: 0,
      cooldown: 0,
      total: 2,
      stage: { level: 2, title: 'Gute Mitarbeit', type: 'green' },
      trend14d: { prev: 1, curr: 0, delta: -1 },
      lastAction: null,
    },
    {
      id: 102,
      fullName: 'Max Fuchs',
      classId: 3,
      className: '3a',
      grade: 3,
      green: 1,
      yellow: 0,
      red: 0,
      timeout: 0,
      cooldown: 0,
      total: 1,
      stage: { level: 1, title: 'Mitarbeit', type: 'green' },
      trend14d: { prev: 0, curr: 0, delta: 0 },
      lastAction: null,
    },
  ],
};

const BEHAVIOR_OVERVIEW = {
  schoolWide: true,
  classes: CLASSES.map(({ id, name, grade }) => ({ id, name, grade })),
  pupils: [
    {
      id: 103,
      fullName: 'Anna Hofer',
      classId: 3,
      className: '3a',
      grade: 3,
      rank: 'Geselle',
      stage: {
        level: 2,
        title: 'Rückmeldung',
        type: 'neutral',
        behaviorGrade: 'Zufriedenstellend',
      },
      counts: { green: 1, yellow: 2, red: 0, timeout: 1, cooldown: 0 },
      activeIncident: {
        id: 'to-9',
        kind: 'timeout',
        sentAt: todayAt(11, 5),
        taskAssignment: ACTIVE_TIMEOUTS[0]!.task_assignment,
      },
      canRecord: true,
    },
    {
      id: 107,
      fullName: 'Emma Pichler',
      classId: 3,
      className: '3a',
      grade: 3,
      rank: 'Lehrling',
      stage: {
        level: -4,
        title: 'Time-Out-Stufe',
        type: 'red',
        behaviorGrade: 'Wenig zufriedenstellend',
      },
      counts: { green: 0, yellow: 1, red: 1, timeout: 1, cooldown: 0 },
      activeIncident: null,
      canRecord: true,
    },
    {
      id: 108,
      fullName: 'Lukas Gruber',
      classId: 3,
      className: '3a',
      grade: 3,
      rank: 'Geselle',
      stage: null,
      counts: { green: 0, yellow: 1, red: 0, timeout: 0, cooldown: 0 },
      activeIncident: null,
      canRecord: true,
    },
    {
      id: 201,
      fullName: 'Clara Auer',
      classId: 1,
      className: '1a',
      grade: 1,
      rank: 'Meister',
      stage: { level: 6, title: 'Vorbild', type: 'green', behaviorGrade: 'Sehr gut' },
      counts: { green: 1, yellow: 0, red: 0, timeout: 0, cooldown: 1 },
      activeIncident: {
        id: 'to-10',
        kind: 'cooldown',
        sentAt: todayAt(11, 20),
        taskAssignment: ACTIVE_TIMEOUTS[1]!.task_assignment,
      },
      canRecord: true,
    },
    {
      id: 203,
      fullName: 'Elena Doppler',
      classId: 1,
      className: '1a',
      grade: 1,
      rank: 'Lehrling',
      stage: null,
      counts: { green: 0, yellow: 1, red: 0, timeout: 0, cooldown: 0 },
      activeIncident: null,
      canRecord: true,
    },
  ],
};

function behaviorProfile(pupilId: number) {
  const seed = [
    ...PUPIL_SEED,
    ...PUPILS_1A.map((p) => ({
      id: p.id,
      fullName: p.fullName,
      rank: p.finalRank as string | null,
    })),
  ].find((p) => p.id === pupilId);
  const fullName = seed?.fullName ?? 'Unbekannt';
  const classId = pupilId >= 200 ? 1 : 3;
  const className = classId === 1 ? '1a' : '3a';
  const rank = seed?.rank ?? 'Geselle';
  return {
    pupil: { id: pupilId, fullName, classId, className, currentRank: rank },
    stages: [
      {
        level: 8,
        title: 'Vorbild',
        type: 'green',
        description: '…',
        thresholdLabel: 'ab Stufe 8',
        defaultGrade: 'Sehr gut',
      },
      {
        level: 4,
        title: 'Positiv',
        type: 'green',
        description: '…',
        thresholdLabel: 'ab Stufe 4',
        defaultGrade: 'Gut',
      },
      {
        level: 0,
        title: 'Neutral',
        type: 'neutral',
        description: '…',
        thresholdLabel: 'Stufe 0',
        defaultGrade: 'Zufriedenstellend',
      },
      {
        level: -4,
        title: 'Rückmeldung',
        type: 'red',
        description: '…',
        thresholdLabel: 'ab Stufe -4',
        defaultGrade: 'Wenig zufriedenstellend',
      },
      {
        level: -8,
        title: 'Time-Out-Stufe',
        type: 'red',
        description: '…',
        thresholdLabel: 'ab Stufe -8',
        defaultGrade: 'Wenig zufriedenstellend',
      },
    ],
    calculation: {
      currentStage: rank === 'Meister' ? 6 : rank === 'Geselle' ? 2 : -4,
      positiveStage: 5,
      consequenceStage: rank === 'Lehrling' ? -4 : 0,
      stageInfo: {
        level: 2,
        title: 'Neutral',
        type: 'neutral',
        description: '',
        thresholdLabel: '',
        defaultGrade: 'Zufriedenstellend',
      },
      behaviorGrade:
        rank === 'Meister' ? 'Sehr gut' : rank === 'Geselle' ? 'Gut' : 'Wenig zufriedenstellend',
      stats: {
        greenCount: 1,
        yellowCount: 2,
        redCount: rank === 'Lehrling' ? 1 : 0,
        timeoutCount: rank === 'Lehrling' ? 1 : 0,
      },
    },
    cards: CARDS_3A.filter((c) => c.pupil_id === pupilId).map((c) => ({
      ...c,
      card_type: c.card_type,
      created_at: c.created_at,
    })),
    timeouts: [...ACTIVE_TIMEOUTS, ...TIMEOUT_HISTORY].filter((t) => t.pupil_id === pupilId),
    actions: [],
  };
}

// ---------------------------------------------------------------------------
// Fixture dispatch
// ---------------------------------------------------------------------------

const FIXTURES: Record<string, unknown> = {
  getMe: DEMO_USER,
  login: DEMO_USER,
  getClasses: CLASSES,
  getAllClasses: CLASSES,
  getClassRubric: { criteria: CRITERIA },
  getClassPupils: (classId: number) => ({
    pupils: classId === 3 ? PUPILS_3A : classId === 1 ? PUPILS_1A : [],
    round: { id: 'round-demo', name: '1. Semester 2026/27', isLocked: false },
    submissionDeadline: '2026-12-15T23:59:00+01:00',
    officialConferenceDate: '2026-12-20T15:00:00+01:00',
    rubricConfig: { meister: 14, geselle: 8, itemCount: 18 },
    isLockedByConference: false,
    canRate: true,
  }),
  getClassCards: (classId: number) => (classId === 3 ? CARDS_3A : classId === 1 ? CARDS_1A : []),
  getYellowCardAlerts: [
    { pupil_id: 103, pupil_name: 'Anna Hofer', class_name: '3a', yellow_count: 2 },
  ],
  getCurrentTimetable: TIMETABLE,
  getTimeoutIntakeContext: () => ({
    date: new Date().toISOString().slice(0, 10),
    dayOfWeek,
    period: 3,
    periodInfo: { period: 3, start: '09:45', end: '10:35' },
    isSchoolHours: true,
    canSelectSender: true,
    pupils: [...PUPILS_3A, ...PUPILS_1A].map((p) => ({
      id: p.id,
      fullName: p.fullName,
      classId: p.classId,
      className: p.classId === 3 ? '3a' : '1a',
    })),
    teachers: [
      { id: 7, shortName: 'MED', fullName: 'Maria Einfalt' },
      { id: 12, shortName: 'SCH', fullName: 'Stefan Schmidt' },
      { id: 15, shortName: 'HUB', fullName: 'Stefan Huber' },
    ],
    dayLessons: [
      {
        classId: 3,
        period: 3,
        teacherId: 12,
        teacherShort: 'SCH',
        subjectCode: 'D',
        subjectName: 'Deutsch',
        room: '3A',
      },
      {
        classId: 1,
        period: 3,
        teacherId: 15,
        teacherShort: 'HUB',
        subjectCode: 'M',
        subjectName: 'Mathematik',
        room: '1A',
      },
    ],
  }),
  getPupilDayTimeouts: (pupilId: number, date?: string) => ({
    date: date ?? new Date().toISOString().slice(0, 10),
    pupilId,
    incidents: ACTIVE_TIMEOUTS.filter((t) => t.pupil_id === pupilId && t.kind === 'timeout').map(
      (t) => ({
        id: String(t.id),
        pupilId: t.pupil_id,
        classId: t.class_id,
        status: t.status,
        sentAt: t.sent_at,
        retroactive: false,
        taskAssignment: t.task_assignment ?? null,
        sentByTeacherId: t.sent_by_teacher_id ?? 7,
        sentByTeacherShort: t.sent_by_short ?? null,
        sentByTeacherName: t.sent_by_name ?? null,
      }),
    ),
  }),
  getActiveTimeouts: ACTIVE_TIMEOUTS,
  getTimeoutHistory: (params?: {
    q?: string;
    classId?: number;
    kind?: 'timeout' | 'cooldown';
    limit?: number;
    offset?: number;
    includeMeta?: boolean;
  }) => {
    let items = [...TIMEOUT_HISTORY];
    if (params?.q?.trim()) {
      const needle = params.q.trim().toLowerCase();
      items = items.filter((item) => item.pupil_name.toLowerCase().includes(needle));
    }
    if (params?.classId !== undefined) {
      items = items.filter((item) => item.class_id === params.classId);
    }
    if (params?.kind) {
      items = items.filter((item) => item.kind === params.kind);
    }
    const limit = params?.limit ?? 50;
    const offset = params?.offset ?? 0;
    const pageItems = items.slice(offset, offset + limit);
    if (params?.includeMeta) {
      return {
        items: pageItems,
        total: items.length,
        limit,
        offset,
        hasMore: offset + pageItems.length < items.length,
      };
    }
    return pageItems;
  },
  exportTimeoutHistoryCsv: () => ({
    blob: new Blob(
      [
        '\ufeff"Schüler*in";"Klasse";"Art";"Gesendet am";"Gesendet von";"Arbeitsauftrag / Notiz";"Erledigt am";"Erledigt von";"Rückmeldung"\r\n',
      ],
      { type: 'text/csv;charset=utf-8' },
    ),
    filename: `lernwerkstatt_verlauf_${new Date().toISOString().slice(0, 10)}.csv`,
    truncated: false,
  }),
  getClassTimeouts: (classId: number) => (classId === 3 ? CLASS_TIMEOUTS_3A : []),
  getTimeoutEscalations: { totalPendingCount: 2, escalations: [] },
  getStatistics: STATISTICS,
  getStatisticsIncidents: (query: Record<string, unknown> = {}) => {
    const sampleItems = [
      {
        id: 'demo-inc-1',
        source: 'card' as const,
        type: 'yellow' as const,
        pupilId: 103,
        pupilName: 'Anna Hofer',
        classId: 3,
        className: '3a',
        teacherShort: 'MED',
        tagId: 'tag-stoerung',
        tagLabel: 'Unterrichtsstörung',
        note: 'Wiederholtes Zwischenrufen während der Gruppenarbeit.',
        timestamp: new Date(2026, 10, 3, 11, 15, 0).toISOString(),
        weekday: 2,
        period: 4,
      },
      {
        id: 'demo-inc-2',
        source: 'card' as const,
        type: 'red' as const,
        pupilId: 105,
        pupilName: 'Lukas Berger',
        classId: 3,
        className: '3a',
        teacherShort: 'SLC',
        tagId: 'tag-stoerung',
        tagLabel: 'Unterrichtsstörung',
        note: 'Verweigerung der Aufgabenbearbeitung trotz Ermahnung.',
        timestamp: new Date(2026, 10, 3, 11, 22, 0).toISOString(),
        weekday: 2,
        period: 4,
      },
      {
        id: 'demo-inc-3',
        source: 'timeout' as const,
        type: 'timeout' as const,
        pupilId: 103,
        pupilName: 'Anna Hofer',
        classId: 3,
        className: '3a',
        teacherShort: 'MED',
        tagId: 'tag-hausuebung',
        tagLabel: 'Hausübung vergessen',
        note: 'Arbeitsauftrag Lernwerkstatt S. 14',
        timestamp: new Date(2026, 10, 3, 11, 28, 0).toISOString(),
        weekday: 2,
        period: 4,
        status: 'resolved',
      },
      {
        id: 'demo-act-1',
        source: 'action' as const,
        type: 'stage_action' as const,
        pupilId: 107,
        pupilName: 'Emma Pichler',
        classId: 3,
        className: '3a',
        teacherShort: 'MED',
        tagId: 'tag-elterngespraech',
        tagLabel: 'Elterngespräch',
        stageTitle: 'Wiedergutmachung, Aufträge f.d. Gemeinschaft',
        note: 'Gespräch mit Eltern zur Lernvereinbarung',
        timestamp: new Date(2026, 10, 5, 10, 15, 0).toISOString(),
        weekday: 4,
        period: 3,
        status: 'completed',
      },
      {
        id: 'demo-act-2',
        source: 'action' as const,
        type: 'stage_action' as const,
        pupilId: 108,
        pupilName: 'Lukas Gruber',
        classId: 3,
        className: '3a',
        teacherShort: 'SLC',
        tagId: 'tag-elterngespraech',
        tagLabel: 'Elterngespräch',
        stageTitle: 'Ermahnung und Zurechtweisung',
        note: 'Einladung zum gemeinsamen Reflexionsgespräch',
        timestamp: new Date(2026, 10, 4, 14, 30, 0).toISOString(),
        weekday: 3,
        period: null,
        status: 'pending',
      },
    ];
    const cardType = typeof query.cardType === 'string' ? query.cardType.trim().toLowerCase() : '';
    const tagId = typeof query.tagId === 'string' ? query.tagId.trim() : '';
    const q = typeof query.q === 'string' ? query.q.trim().toLowerCase() : '';
    let filtered = sampleItems.filter((item) => {
      if (cardType && item.type !== cardType) return false;
      if (tagId && item.tagId !== tagId) return false;
      if (!cardType && !tagId && item.source === 'action') return false;
      return true;
    });
    if (q) {
      filtered = filtered.filter((item) =>
        [item.pupilName, item.className, item.note, item.tagLabel, item.teacherShort]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q),
      );
    }
    return {
      items: filtered,
      total: filtered.length,
      limit: 50,
      offset: 0,
      hasMore: false,
    };
  },
  getBehaviorOverview: BEHAVIOR_OVERVIEW,
  getPupilBehaviorProfile: (pupilId: number) => behaviorProfile(pupilId),
  getWebUntisStatus: { connected: false, environment: 'live', schoolName: 'MS Telfs' },
  getWebUntisTimetable: { lessons: [] },
  getWebUntisAbsences: { absences: [] },
  getWebUntisEvents: { events: [] },
  getWebUntisOutbox: { entries: [] },
  getNotificationPreferences: { email: 'med@ms-telfs.at', classes: [] },
  getAdminUsers: { users: [] },
  listBackups: { backups: [] },
  apiFetch: () =>
    new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  issueCard: (pupilId: number, classId: number, cardType: string, note?: string) => ({
    card: {
      id: `card-new-${Date.now()}`,
      pupil_id: pupilId,
      class_id: classId,
      card_type: cardType,
      note,
      created_at: new Date().toISOString(),
    },
  }),
  issueBulkCards: (
    items: Array<{ pupilId: number; classId: number }>,
    cardType: string,
    note?: string,
  ) => ({
    cards: (items ?? []).map((item, i) => ({
      id: `card-bulk-${Date.now()}-${i}`,
      pupilId: item.pupilId,
      classId: item.classId,
      teacherId: DEMO_USER.teacherId,
      cardType,
      note: note ?? null,
      createdAt: new Date().toISOString(),
      revokedAt: null,
    })),
    alertTriggered: false,
    alertPupilIds: [],
  }),
  revokeCard: { ok: true },
  revokeBulkCards: (cardIds: string[]) => ({
    success: true,
    cards: [],
    revokedCount: Array.isArray(cardIds) ? cardIds.length : 0,
  }),
  getBehaviorTags: { tags: [] },
  createBehaviorTag: (data: { targetType?: string; label?: string; sortOrder?: number }) => ({
    tag: {
      id: `tag-new-${Date.now()}`,
      targetType: data?.targetType ?? 'green',
      label: data?.label ?? '',
      sortOrder: data?.sortOrder ?? 0,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  }),
  updateBehaviorTag: (
    id: string,
    data?: { label?: string; isActive?: boolean; sortOrder?: number },
  ) => ({
    tag: {
      id,
      targetType: 'green',
      label: data?.label ?? '',
      sortOrder: data?.sortOrder ?? 0,
      isActive: data?.isActive ?? true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  }),
  reorderBehaviorTags: { success: true },
  archiveBehaviorTag: (id: string) => ({
    tag: {
      id,
      targetType: 'green',
      label: '',
      sortOrder: 0,
      isActive: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  }),
  sendToTimeout: { id: `to-new-${Date.now()}` },
  sendToCooldown: { id: `to-new-${Date.now()}` },
  resolveTimeout: { ok: true },
  deleteTimeout: { ok: true },
  saveEvaluationComment: { ok: true },
  submitEvaluation: { ok: true },
  reopenEvaluation: { ok: true },
  batchUpdateItems: { ok: true },
  voteConference: { ok: true },
  voteAllConference: { ok: true },
  getConferenceSummary: { pupils: [], decisions: {} },
  addPupil: { id: 999 },
  updatePupil: { ok: true },
  archivePupil: { ok: true },
  updateCardNote: { ok: true },
  changePassword: DEMO_USER,
  updateMyRecoveryEmail: (email: string | null) => ({
    success: true,
    user: { ...DEMO_USER, email: email?.trim() || null, hasRecoveryEmail: Boolean(email?.trim()) },
  }),
  updateAdminUserEmail: (userId: string, email: string | null) => ({
    success: true,
    id: userId,
    username: 'demo',
    email: email?.trim() || null,
    hasRecoveryEmail: Boolean(email?.trim()),
    hasNotificationEmailFallback: false,
    recoveryReady: Boolean(email?.trim()),
  }),
  requestPasswordReset: { ok: true },
  startViewAs: DEMO_USER,
  stopViewAs: { ok: true },
  resetStartPassword: { ok: true },
  logout: undefined,
  updateTimeoutEscalation: { ok: true },
  restoreBackup: { ok: true },
  exportBackup: { ok: true },
  savePupilBehaviorAction: { id: 'act-1' },
  deletePupilBehaviorAction: { ok: true },
  saveNotificationPreferences: { ok: true },
  saveWebUntisTeachingContent: { ok: true },
  createWebUntisEvent: { id: 'ev-1' },
  getWebUntisAccount: { account: null },
  connectWebUntisAccount: { ok: true },
  disconnectWebUntisAccount: { ok: true },
  setWebUntisAutoSyncCards: (enabled: boolean) => ({
    success: true,
    webuntisAutoSyncCards: enabled,
  }),
  retryWebUntisOutbox: { success: true, queued: false, requeued: 0 },
  retryWebUntisOutboxItem: {
    success: true,
    requeued: 0,
    result: { processed: 0, succeeded: 0, retried: 0, failed: 0 },
  },
  discardWebUntisOutboxItem: { success: true, deleted: 1 },
  clearFailedWebUntisOutbox: { success: true, deleted: 0 },
  checkInTimeout: (id: string) => {
    const item = ACTIVE_TIMEOUTS.find((t) => t.id === id);
    if (item && !item.arrived_at) {
      item.arrived_at = new Date().toISOString();
      item.checked_in_by = 7;
      item.checked_in_by_short = 'MED';
    }
    return { success: true, incident: item ?? null };
  },
  noShowTimeout: (id: string) => {
    const idx = ACTIVE_TIMEOUTS.findIndex((t) => t.id === id);
    if (idx >= 0) {
      const [removed] = ACTIVE_TIMEOUTS.splice(idx, 1);
      if (removed) {
        TIMEOUT_HISTORY.unshift({
          ...removed,
          status: 'no_show',
          resolved_at: new Date().toISOString(),
          resolution_note: 'Nicht in der Lernwerkstatt erschienen',
        });
      }
      return { success: true, incident: removed ?? null };
    }
    return { success: true, incident: null };
  },
};

function stub(name: string) {
  return async (...args: unknown[]) => {
    const fixture = FIXTURES[name];
    if (fixture === undefined) return {};
    return typeof fixture === 'function'
      ? (fixture as (...a: unknown[]) => unknown)(...args)
      : fixture;
  };
}

// ---------------------------------------------------------------------------
// Re-exports matching the real module's surface
// ---------------------------------------------------------------------------

export const apiFetch = stub('apiFetch');
export const login = stub('login');
export const logout = stub('logout');
export const getMe = stub('getMe');
export const changePassword = stub('changePassword');
export const updateMyRecoveryEmail = stub('updateMyRecoveryEmail');
export const requestPasswordReset = stub('requestPasswordReset');
export const getAdminUsers = stub('getAdminUsers');
export const updateAdminUserEmail = stub('updateAdminUserEmail');
export const startViewAs = stub('startViewAs');
export const stopViewAs = stub('stopViewAs');
export const resetStartPassword = stub('resetStartPassword');
export const getClasses = stub('getClasses');
export const getAllClasses = stub('getAllClasses');
export const getClassPupils = stub('getClassPupils');
export const getClassRubric = stub('getClassRubric');
export const addPupil = stub('addPupil');
export const updatePupil = stub('updatePupil');
export const archivePupil = stub('archivePupil');
export const issueCard = stub('issueCard');
export const issueBulkCards = stub('issueBulkCards');
export const revokeCard = stub('revokeCard');
export const revokeBulkCards = stub('revokeBulkCards');
export const updateCardNote = stub('updateCardNote');
export const getBehaviorTags = stub('getBehaviorTags');
export const createBehaviorTag = stub('createBehaviorTag');
export const updateBehaviorTag = stub('updateBehaviorTag');
export const reorderBehaviorTags = stub('reorderBehaviorTags');
export const archiveBehaviorTag = stub('archiveBehaviorTag');
export const getYellowCardAlerts = stub('getYellowCardAlerts');
export const getClassCards = stub('getClassCards');
export const getConferenceSummary = stub('getConferenceSummary');
export const voteConference = stub('voteConference');
export const voteAllConference = stub('voteAllConference');
export const saveEvaluationComment = stub('saveEvaluationComment');
export const submitEvaluation = stub('submitEvaluation');
export const reopenEvaluation = stub('reopenEvaluation');
export const batchUpdateItems = stub('batchUpdateItems');
export const getStatistics = stub('getStatistics');
export const getStatisticsIncidents = stub('getStatisticsIncidents');
export const getBehaviorOverview = stub('getBehaviorOverview');
export const getCurrentTimetable = stub('getCurrentTimetable');
export const getTimeoutIntakeContext = stub('getTimeoutIntakeContext');
export const getPupilDayTimeouts = stub('getPupilDayTimeouts');
export const sendToTimeout = stub('sendToTimeout');
export const sendToCooldown = stub('sendToCooldown');
export const getActiveTimeouts = stub('getActiveTimeouts');
export const resolveTimeout = stub('resolveTimeout');
export const deleteTimeout = stub('deleteTimeout');
export const checkInTimeout = stub('checkInTimeout');
export const noShowTimeout = stub('noShowTimeout');
export const getTimeoutHistory = stub('getTimeoutHistory');
export const exportTimeoutHistoryCsv = stub('exportTimeoutHistoryCsv');
export const getClassTimeouts = stub('getClassTimeouts');
export const getTimeoutEscalations = stub('getTimeoutEscalations');
export const updateTimeoutEscalation = stub('updateTimeoutEscalation');
export const listBackups = stub('listBackups');
export const restoreBackup = stub('restoreBackup');
export const exportBackup = stub('exportBackup');
export const getPupilBehaviorProfile = stub('getPupilBehaviorProfile');
export const savePupilBehaviorAction = stub('savePupilBehaviorAction');
export const deletePupilBehaviorAction = stub('deletePupilBehaviorAction');
export const getNotificationPreferences = stub('getNotificationPreferences');
export const saveNotificationPreferences = stub('saveNotificationPreferences');
export const getWebUntisStatus = stub('getWebUntisStatus');
export const getWebUntisTimetable = stub('getWebUntisTimetable');
export const saveWebUntisTeachingContent = stub('saveWebUntisTeachingContent');
export const getWebUntisAbsences = stub('getWebUntisAbsences');
export const getWebUntisEvents = stub('getWebUntisEvents');
export const createWebUntisEvent = stub('createWebUntisEvent');
export const getWebUntisAccount = stub('getWebUntisAccount');
export const connectWebUntisAccount = stub('connectWebUntisAccount');
export const disconnectWebUntisAccount = stub('disconnectWebUntisAccount');
export const setWebUntisAutoSyncCards = stub('setWebUntisAutoSyncCards');
export const getWebUntisOutbox = stub('getWebUntisOutbox');
export const retryWebUntisOutbox = stub('retryWebUntisOutbox');
export const retryWebUntisOutboxItem = stub('retryWebUntisOutboxItem');
export const discardWebUntisOutboxItem = stub('discardWebUntisOutboxItem');
export const clearFailedWebUntisOutbox = stub('clearFailedWebUntisOutbox');
export const apiJson = stub('apiJson');
export const getPasswordResetStatus = async (): Promise<{ enabled: boolean }> => ({
  enabled: false,
});
export const requestSelfServicePasswordReset = stub('requestSelfServicePasswordReset');
export const confirmPasswordReset = stub('confirmPasswordReset');

// ---------------------------------------------------------------------------
// Compile-time export parity check against `services/api`
// ---------------------------------------------------------------------------

type RealApiModule = typeof import('../services/api');
type MockApiModule = typeof import('./mockApi');
type AssertNoMissingExports<T extends never> = T;
export type _MockApiParityCheck = AssertNoMissingExports<
  Exclude<keyof RealApiModule, keyof MockApiModule>
>;
