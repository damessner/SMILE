import type { SubjectEvidenceItem } from './lib/conferenceEvidence';

export interface User {
  id: string;
  username: string;
  email?: string | null;
  hasRecoveryEmail?: boolean;
  role: 'admin' | 'head_teacher' | 'teacher' | 'pupil';
  teacherId?: number;
  teacher?: {
    id: number;
    shortName: string;
    fullName: string;
  } | null;
  /** True while the account still uses the bootstrap password. Writes are blocked. */
  mustChangePassword?: boolean;
  /** Read-only "Ansehen als" session: set while viewing the app as another account. */
  viewAs?: boolean;
  /** Username of the leadership account that opened the view (display only). */
  actUsername?: string;
  /** True when the server allows the school-wide "Alle Klassen" behaviour view. */
  schoolWideBehaviour?: boolean;
  /** null = not yet asked at login; true/false = auto-mirror issued cards to WebUntis. */
  webuntisAutoSyncCards?: boolean | null;
}

export interface SchoolClass {
  id: number;
  name: string;
  grade: number;
  headTeacher1?: string | null;
  headTeacher2?: string | null;
  canAccessRaster?: boolean;
  canRate?: boolean;
  mySubjects?: Array<{ code: string; name: string; isCoreSmile: boolean; hours?: number }>;
  isKv?: boolean;
}

export interface NotificationClassSubscription {
  classId: number;
  className: string;
  green: boolean;
  yellow: boolean;
  red: boolean;
  timeout: boolean;
  cooldown: boolean;
  weeklyDigest: boolean;
}

export interface NotificationPreferences {
  email: string;
  classes: NotificationClassSubscription[];
}

export interface RubricItem {
  key: string;
  label?: string;
  desc?: string;
}

export interface RubricCriterion {
  id: string;
  name: string;
  position: number;
  items: RubricItem[];
}

export interface EvaluationItem {
  id: string;
  evaluationId: string;
  criterionId: string;
  itemKey: string;
  rating: string;
  version: number;
  updatedByTeacherId?: number | null;
  updatedAt: string;
}

export interface Evaluation {
  id: string;
  roundId: string;
  pupilId: number;
  classId: number;
  subjectCode: string;
  teacherId: number;
  proposedStatus?: 'Lehrling' | 'Geselle' | 'Meister' | null;
  nextStep?: string | null;
  comment?: string | null;
  isSubmitted?: boolean;
  submittedAt?: string | null;
  submittedByTeacherId?: number | null;
  items: EvaluationItem[];
}

export type BehaviorTagTargetType =
  | 'green'
  | 'yellow'
  | 'red'
  | 'timeout'
  | 'cooldown'
  | 'stage_action';

export interface BehaviorTag {
  id: string;
  targetType: BehaviorTagTargetType;
  label: string;
  isActive: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface BehaviorCard {
  id: string;
  pupilId: number;
  classId: number;
  teacherId: number;
  cardType: 'green' | 'yellow' | 'red' | 'cooldown';
  note?: string | null;
  tagId?: string | null;
  tagLabel?: string | null;
  createdAt: string;
  revokedAt?: string | null;
}

export interface PupilWithData {
  id: number;
  classId: number;
  fullName: string;
  isArchived: boolean;
  evaluations: Evaluation[];
  cards: BehaviorCard[];
  greenCardCount: number;
  yellowCardCount: number;
  redCardCount?: number;
  /** Precomputed red/yellow demotion steps for the current observation round. */
  rankDemotionSteps?: number;
  /** Official conference rank for this round, when already confirmed. */
  finalRank?: 'Lehrling' | 'Geselle' | 'Meister' | null;
  /** Timestamp when the official conference rank was confirmed. */
  finalRankConfirmedAt?: string | null;
  assignedTeachers?: Record<string, number[]>;
  assignedGroups?: Record<string, string>;
}

export interface BehaviorStage {
  level: number; // -10 to +10
  title: string;
  type: 'green' | 'neutral' | 'red';
  description: string;
  thresholdLabel: string;
  defaultGrade: 'Sehr gut' | 'Gut' | 'Zufriedenstellend' | 'Wenig zufriedenstellend';
}

export interface PupilStageResult {
  currentStage: number;
  positiveStage: number;
  consequenceStage: number;
  stageInfo: BehaviorStage;
  behaviorGrade: 'Sehr gut' | 'Gut' | 'Zufriedenstellend' | 'Wenig zufriedenstellend';
  stats: {
    greenCount: number;
    yellowCount: number;
    redCount: number;
    timeoutCount: number;
  };
}

export interface PupilBehaviorAction {
  id: string;
  pupil_id: number;
  stage_level: number;
  stage_title: string;
  status: 'pending' | 'completed' | 'acknowledged';
  action_date: string;
  teacher_id: number;
  teacher_short?: string;
  teacher_name?: string;
  notes?: string | null;
  tag_id?: string | null;
  tag_label?: string | null;
  created_at: string;
}

export interface PupilBehaviorProfile {
  pupil: {
    id: number;
    fullName: string;
    classId: number;
    className: string;
    currentRank: string;
  };
  stages: BehaviorStage[];
  calculation: PupilStageResult;
  cards: Array<{
    id: string;
    card_type: 'green' | 'yellow' | 'red' | 'cooldown';
    note?: string | null;
    tag_id?: string | null;
    tag_label?: string | null;
    created_at: string;
    teacher_id?: number;
    teacher_short?: string;
    teacher_name?: string;
  }>;
  timeouts: Array<{
    id: string;
    sent_at: string;
    recorded_at?: string | null;
    retroactive?: boolean;
    task_assignment: string;
    kind?: 'timeout' | 'cooldown';
    status: string;
    resolved_at?: string | null;
    resolution_note?: string | null;
    tag_id?: string | null;
    tag_label?: string | null;
    sent_by_short?: string;
    resolved_by_short?: string | null;
  }>;
  actions: PupilBehaviorAction[];
}

export type ConferenceRank = 'Lehrling' | 'Geselle' | 'Meister';

export interface ConferenceTeacherVote {
  teacherId: number;
  teacherShort: string;
  teacherName: string;
  subjectCode: string;
  proposedStatus?: string | null;
  nextStep?: string | null;
  comment?: string | null;
  isSubmitted: boolean;
  submittedAt?: string | null;
  positiveCount: number;
  totalRated: number;
  hours?: number;
  weight?: number;
  isTeamTeaching?: boolean;
}

export interface ConferenceCardItem {
  id: string;
  teacherShort: string;
  teacherName: string;
  note?: string | null;
  createdAt: string;
}

export interface ConferenceParticipation {
  submittedTeachers: number;
  eligibleTeachers: number;
  teachersMissing: number;
}

export interface ConferenceVoteStats {
  Lehrling: number;
  Geselle: number;
  Meister: number;
  hoursLehrling?: number;
  hoursGeselle?: number;
  hoursMeister?: number;
  totalVotedHours?: number;
  pctLehrling?: number;
  pctGeselle?: number;
  pctMeister?: number;
  suggestedRankByHours?: ConferenceRank | null;
  weightedRank?: ConferenceRank | null;
}

export interface ConferencePupilSummary {
  id: number;
  fullName: string;
  subjectEvidence: SubjectEvidenceItem[];
  finalRank: ConferenceRank | null;
  suggestedRank: ConferenceRank | null;
  hasRedCardDemotion: boolean;
  rankDemotionSteps?: number;
  isConfirmed: boolean;
  confirmedAt?: string | null;
  overrideReason?: string | null;
  evaluationsCount: number;
  teacherVotes: ConferenceTeacherVote[];
  participation?: ConferenceParticipation;
  voteStats: ConferenceVoteStats;
  cards?: {
    green?: ConferenceCardItem[];
    yellow?: ConferenceCardItem[];
    red?: ConferenceCardItem[];
  };
}

export interface ConferenceObservationRound {
  id: string;
  name: string;
  isLocked: boolean;
  startsOn?: string | null;
  endsOn?: string | null;
  createdAt?: string;
}

export interface ConferenceSummaryResponse {
  class: { id: number };
  round: ConferenceObservationRound | null;
  isLocked: boolean;
  totalClassTeachers: number;
  isAuthorized: boolean;
  canRate: boolean;
  summary: ConferencePupilSummary[];
}

export interface TimetablePeriodInfo {
  period: number;
  start: string;
  end: string;
  startMin?: number;
  endMin?: number;
  label?: string;
}

export interface TimetableLesson {
  id?: number;
  classId?: number;
  class_id?: number;
  className?: string;
  class_name?: string;
  teacherId?: number;
  teacherShort?: string;
  subjectCode?: string;
  subject_code?: string;
  subjectName?: string;
  room?: string | null;
  dayOfWeek?: number;
  period: number;
}

export interface TimetableResponse {
  isTeacher?: boolean;
  dayOfWeek?: number;
  period?: number;
  periodInfo?: TimetablePeriodInfo | null;
  isSchoolHours?: boolean;
  currentLesson?: TimetableLesson | null;
  nextLesson?: TimetableLesson | null;
  todayLessons?: TimetableLesson[];
  weekLessonsCount?: number;
}
