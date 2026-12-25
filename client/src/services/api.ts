import type {
  ConferenceSummaryResponse,
  BehaviorTag,
  BehaviorTagTargetType,
  PupilBehaviorProfile,
  PupilBehaviorAction,
  NotificationPreferences,
  NotificationClassSubscription,
} from '../types';

import { SESSION_EXPIRED_EVENT } from './networkErrors';

const API_BASE = '/api';
export { SESSION_EXPIRED_EVENT };


/**
 * The session token lives in an httpOnly, SameSite=Strict cookie set by the server.
 *
 * The previous implementation stored the JWT in `localStorage`, which meant any XSS
 * bug in the bundle could read and exfiltrate a valid session. `credentials:
 * 'include'` is required so the browser attaches the cookie.
 *
 * A Bearer header is still accepted by the server for non-browser clients (curl, the
 * backup tooling). There is deliberately no `?token=` query parameter: URLs leak into
 * access logs and browser history.
 */
const API_TIMEOUT_MS = 30_000;
const GET_MAX_RETRIES = 2;
const GET_RETRY_BASE_DELAY_MS = 200;
const PUBLIC_AUTH_PATHS = new Set([
  '/auth/login',
  '/auth/password-reset-status',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

function isIdempotentGet(options: RequestInit): boolean {
  const method = (options.method ?? 'GET').toUpperCase();
  return method === 'GET';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError('Keine Internetverbindung. Bitte prüfen Sie Ihre Verbindung.', 0, 'OFFLINE');
  }

  const maxAttempts = isIdempotentGet(options) ? GET_MAX_RETRIES + 1 : 1;
  let response: Response | undefined;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    try {
      response = await fetch(`${API_BASE}${path}`, {
        ...options,
        credentials: 'include',
        signal: options.signal ?? controller.signal,
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers ?? {}),
        },
      });
      break;
    } catch (error) {
      const callerAborted = Boolean(options.signal?.aborted);
      const timedOut = controller.signal.aborted && !callerAborted;
      const errToThrow = callerAborted
        ? error
        : timedOut
        ? new ApiError('Zeitüberschreitung bei der Anfrage. Bitte erneut versuchen.', 0, 'TIMEOUT')
        : error instanceof ApiError
        ? error
        : new ApiError('Server nicht erreichbar. Bitte später erneut versuchen.', 0, 'NETWORK_ERROR');

      const canRetry =
        attempt + 1 < maxAttempts &&
        !callerAborted &&
        (typeof navigator === 'undefined' || navigator.onLine !== false);

      if (!canRetry) {
        throw errToThrow;
      }

      const backoffMs = GET_RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
      await sleep(backoffMs);
    } finally {
      clearTimeout(timeout);
    }
  }

  if (!response) {
    throw new ApiError('Anfrage fehlgeschlagen.', 0, 'NETWORK_ERROR');
  }

  if (
    typeof window !== 'undefined' &&
    ((response.status === 401 && !PUBLIC_AUTH_PATHS.has(path)) || response.status === 403)
  ) {
    const errorBody = await response.clone().json().catch(() => null) as { code?: unknown } | null;
    const invalidPassword = response.status === 401 && errorBody?.code === 'INVALID_CURRENT_PASSWORD';
    // Both 403 codes end the session for the user in front of the screen: the account is
    // disabled, or a password must be set before anything else. Anything else (a class
    // permission, a locked conference, read-only "view as") is a refusal, not a logout.
    const resetRequired =
      response.status === 403 &&
      (errorBody?.code === 'PASSWORD_CHANGE_REQUIRED' || errorBody?.code === 'ACCOUNT_DEACTIVATED');
    if (!invalidPassword && (response.status === 401 || resetRequired)) {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
  }
  return response;
}

/** Thrown for any non-2xx response so callers get the server's German error message. */
export class ApiError extends Error {
  status: number;
  code?: string;
  details: Record<string, unknown>;

  constructor(message: string, status: number, code?: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * `T` defaults to `any` so the loosely-typed domain payloads that already flow through
 * the components keep compiling. Call sites with a known shape can pass a type.
 */
async function unwrap<T = any>(res: Response): Promise<T> {
  if (res.ok) {
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  const err = await res.json().catch(() => ({}));
  const { error, code, ...details } = err as { error?: string; code?: string; [key: string]: unknown };
  const message = error || `Anfrage fehlgeschlagen (${res.status})`;
  throw new ApiError(message, res.status, code, details);
}

/** Sends a JSON API request through apiFetch and unwraps the parsed response or throws ApiError. */
export async function apiJson<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, options);
  return unwrap<T>(res);
}



// --- Authentication ---------------------------------------------------------

export async function login(username: string, password: string) {
  const res = await apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  return unwrap(res);
}

export async function logout() {
  const res = await apiFetch('/auth/logout', { method: 'POST' });
  // A logout that the server refused (a restore holds the gate with 503, or the rate
  // limiter answers 429) must not be reported as success: the httpOnly cookie is still
  // valid, so a reload signs the same account back in on a shared staff device. The
  // caller already keeps the user signed in and toasts the failure - it just never saw
  // one, because this function discarded the response.
  if (!res.ok) {
    await unwrap(res);
  }
  await res.text().catch(() => '');
}

export async function getMe() {
  const res = await apiFetch('/auth/me');
  return unwrap(res);
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
  recoveryEmail?: string | null,
) {
  const payload: { currentPassword: string; newPassword: string; recoveryEmail?: string | null } = {
    currentPassword,
    newPassword,
  };
  if (recoveryEmail !== undefined) {
    payload.recoveryEmail = recoveryEmail;
  }
  const res = await apiFetch('/auth/password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return unwrap(res);
}

export async function updateMyRecoveryEmail(
  email: string | null,
): Promise<{ success: boolean; user: import('../types').User }> {
  const res = await apiFetch('/auth/me/email', {
    method: 'PUT',
    body: JSON.stringify({ email }),
  });
  return unwrap(res);
}

export async function requestPasswordReset(username: string, note?: string) {
  const res = await apiFetch('/auth/request-reset', {
    method: 'POST',
    body: JSON.stringify({ username, note }),
  });
  return unwrap(res);
}

export async function getPasswordResetStatus(): Promise<{ enabled: boolean }> {
  const res = await apiFetch('/auth/password-reset-status');
  return unwrap(res);
}

export async function requestSelfServicePasswordReset(
  identifier: string,
): Promise<{ success: boolean; notice: string }> {
  const res = await apiFetch('/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ identifier }),
  });
  return unwrap(res);
}

export async function confirmPasswordReset(
  token: string,
  newPassword: string,
): Promise<{ success: boolean; notice: string }> {
  const res = await apiFetch('/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
  });
  return unwrap(res);
}

export interface AdminUserAccount {
  id: string;
  username: string;
  email: string | null;
  hasNotificationEmailFallback: boolean;
  recoveryReady: boolean;
  role: 'admin' | 'head_teacher' | 'teacher' | 'pupil';
  teacherId: number | null;
  teacherShort: string | null;
  teacherName: string | null;
  mustChangePassword: boolean;
}

/** Account list for the administrator's credential handover. Never carries a hash. */
export async function getAdminUsers(): Promise<{ users: AdminUserAccount[] }> {
  const res = await apiFetch('/auth/users');
  return unwrap(res);
}

export interface UpdateAdminUserEmailResponse {
  success: boolean;
  id: string;
  username: string;
  email: string | null;
  hasRecoveryEmail: boolean;
  hasNotificationEmailFallback: boolean;
  recoveryReady: boolean;
}

/** Sets or clears a user's recovery e-mail address as an account administrator. */
export async function updateAdminUserEmail(
  userId: string,
  email: string | null,
): Promise<UpdateAdminUserEmailResponse> {
  const res = await apiFetch(`/auth/users/${encodeURIComponent(userId)}/email`, {
    method: 'PATCH',
    body: JSON.stringify({ email }),
  });
  return unwrap(res);
}

/**
 * Read-only "Ansehen als": swaps the session cookie for a 45-minute token that carries the
 * selected account's identity. The session guard blocks every write while it is active.
 */
export async function startViewAs(username: string) {
  const res = await apiFetch('/auth/view-as', {
    method: 'POST',
    body: JSON.stringify({ username }),
  });
  return unwrap(res);
}

/** Ends "Ansehen als" and restores the viewer's parked session. */
export async function stopViewAs() {
  const res = await apiFetch('/auth/view-as/stop', { method: 'POST' });
  return unwrap(res);
}

export interface ResetStartPassword {
  success: boolean;
  username: string;
  /** Shown exactly once by the server; the value is never stored or retrievable again. */
  temporaryPassword: string;
  mustChangePassword: boolean;
  notice: string;
}

export async function resetStartPassword(
  username: string,
  note?: string
): Promise<ResetStartPassword> {
  const res = await apiFetch('/auth/admin/temporary-password', {
    method: 'POST',
    body: JSON.stringify({ username, note }),
  });
  return unwrap(res);
}

// --- Classes ----------------------------------------------------------------

export async function getClasses() {
  const res = await apiFetch('/classes');
  return unwrap(res);
}

export async function getAllClasses() {
  const res = await apiFetch('/classes/all');
  return unwrap(res);
}

export async function getClassPupils(classId: number) {
  const res = await apiFetch(`/classes/${classId}/pupils`);
  return unwrap(res);
}

export async function getClassRubric(classId: number) {
  const res = await apiFetch(`/classes/${classId}/rubric`);
  return unwrap(res);
}

// --- Pupils -----------------------------------------------------------------

export interface BulkAddPupilsResponse {
  pupils: Array<{
    id: number;
    classId: number;
    fullName: string;
    isArchived: boolean;
  }>;
  createdCount: number;
  skippedCount: number;
  skippedNames: string[];
}

export async function addPupil(classId: number, fullName: string) {
  const res = await apiFetch('/pupils', {
    method: 'POST',
    body: JSON.stringify({ classId, fullName }),
  });
  return unwrap(res);
}

export async function bulkAddPupils(
  classId: number,
  fullNames: string[],
  skipDuplicates = true,
): Promise<BulkAddPupilsResponse> {
  const res = await apiFetch('/pupils/bulk', {
    method: 'POST',
    body: JSON.stringify({ classId, fullNames, skipDuplicates }),
  });
  return unwrap(res);
}

export async function updatePupil(id: number, fullName?: string, classId?: number) {
  const res = await apiFetch(`/pupils/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ fullName, classId }),
  });
  return unwrap(res);
}

export async function archivePupil(id: number) {
  const res = await apiFetch(`/pupils/${id}`, { method: 'DELETE' });
  return unwrap(res);
}

// --- Behaviour cards --------------------------------------------------------

export interface RetroactiveSlot {
  date: string;
  period: number;
}

export async function issueCard(
  pupilId: number,
  classId: number,
  cardType: 'green' | 'yellow' | 'red',
  note?: string,
  tagId?: string | null,
  retroactive?: RetroactiveSlot,
) {
  const res = await apiFetch('/cards', {
    method: 'POST',
    body: JSON.stringify({
      pupilId,
      classId,
      cardType,
      note,
      ...(tagId !== undefined ? { tagId } : {}),
      ...(retroactive
        ? {
            retroactive: true,
            retroactiveDate: retroactive.date,
            retroactivePeriod: retroactive.period,
          }
        : {}),
    }),
  });
  return unwrap(res);
}

export interface BulkCardTarget {
  pupilId: number;
  classId: number;
}

export interface BulkIssueCardsResponse {
  cards: Array<{
    id: string;
    pupilId: number;
    classId: number;
    teacherId: number;
    cardType: 'green' | 'yellow';
    tagId?: string | null;
    tagLabel?: string | null;
    note: string | null;
    createdAt: string;
    revokedAt: string | null;
  }>;
  alertTriggered: boolean;
  alertPupilIds?: number[];
}

export async function issueBulkCards(
  items: BulkCardTarget[],
  cardType: 'green' | 'yellow',
  note?: string,
  tagId?: string | null,
  retroactive?: RetroactiveSlot,
): Promise<BulkIssueCardsResponse> {
  const res = await apiFetch('/cards/bulk', {
    method: 'POST',
    body: JSON.stringify({
      items,
      cardType,
      note,
      ...(tagId !== undefined ? { tagId } : {}),
      ...(retroactive
        ? {
            retroactive: true,
            retroactiveDate: retroactive.date,
            retroactivePeriod: retroactive.period,
          }
        : {}),
    }),
  });
  return unwrap<BulkIssueCardsResponse>(res);
}

export async function revokeCard(cardId: string) {
  const res = await apiFetch(`/cards/${cardId}/revoke`, { method: 'POST' });
  return unwrap(res);
}

export async function revokeBulkCards(cardIds: string[]) {
  const res = await apiFetch('/cards/bulk-revoke', {
    method: 'POST',
    body: JSON.stringify({ cardIds }),
  });
  return unwrap<{ success: boolean; cards: any[]; revokedCount: number }>(res);
}

export async function updateCardNote(
  cardId: string,
  note: string | null,
  tagId?: string | null
) {
  const res = await apiFetch(`/cards/${cardId}/note`, {
    method: 'PUT',
    body: JSON.stringify({
      note,
      ...(tagId !== undefined ? { tagId } : {}),
    }),
  });
  return unwrap(res);
}

// --- Behaviour tags catalog -------------------------------------------------

export async function getBehaviorTags(params?: {
  targetType?: BehaviorTagTargetType;
  includeInactive?: boolean;
}): Promise<{ tags: BehaviorTag[] }> {
  const qs = new URLSearchParams();
  if (params?.targetType) qs.append('targetType', params.targetType);
  if (params?.includeInactive) qs.append('includeInactive', 'true');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await apiFetch(`/behavior-tags${suffix}`);
  return unwrap(res);
}

export async function createBehaviorTag(data: {
  targetType: BehaviorTagTargetType;
  label: string;
  sortOrder?: number;
}): Promise<{ tag: BehaviorTag }> {
  const res = await apiFetch('/behavior-tags', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  return unwrap(res);
}

export async function updateBehaviorTag(
  id: string,
  data: { label?: string; isActive?: boolean; sortOrder?: number }
): Promise<{ tag: BehaviorTag }> {
  const res = await apiFetch(`/behavior-tags/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
  return unwrap(res);
}

export async function reorderBehaviorTags(
  targetType: BehaviorTagTargetType,
  orderedIds: string[]
): Promise<{ success: boolean }> {
  const res = await apiFetch('/behavior-tags/reorder', {
    method: 'POST',
    body: JSON.stringify({ targetType, orderedIds }),
  });
  return unwrap(res);
}

export async function archiveBehaviorTag(id: string): Promise<{ tag: BehaviorTag }> {
  const res = await apiFetch(`/behavior-tags/${id}`, {
    method: 'DELETE',
  });
  return unwrap(res);
}

export async function getYellowCardAlerts() {
  const res = await apiFetch('/cards/alerts');
  return unwrap<any[]>(res);
}

export async function getClassCards(classId: number) {
  const res = await apiFetch(`/cards/class/${classId}`);
  return unwrap(res);
}

// --- Conferences ------------------------------------------------------------

export async function getConferenceSummary(classId: number): Promise<ConferenceSummaryResponse> {
  const res = await apiFetch(`/conferences/${classId}/summary`);
  return unwrap<ConferenceSummaryResponse>(res);
}

/**
 * Records a conference decision for one pupil.
 *
 * There is deliberately no `votesNo` parameter. It used to be a number the administrator
 * typed into a stepper, and the server turned it into "yes = everyone else in the class",
 * which counted teachers who never voted as agreeing. The tally is now derived from the
 * evaluations that were actually submitted; a confirmation records only the rank, who
 * confirmed it, and when.
 */
export async function voteConference(
  classId: number,
  pupilId: number,
  rank: string | undefined,
  overrideReason?: string,
  action: 'confirm' | 'unconfirm' = 'confirm'
) {
  const res = await apiFetch(`/conferences/${classId}/vote`, {
    method: 'POST',
    body: JSON.stringify({ pupilId, rank, overrideReason, action }),
  });
  return unwrap(res);
}

export async function voteAllConference(
  classId: number,
  items: Array<{ pupilId: number; rank: string }>
) {
  const res = await apiFetch(`/conferences/${classId}/vote-all`, {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
  return unwrap(res);
}

// --- Evaluations ------------------------------------------------------------

/**
 * Autosave for the conference comment alone - no rank, no next step.
 *
 * `/evaluations/status` is the one write route that does not enforce
 * `config.submissionDeadline`, and that asymmetry is deliberate: a teacher may
 * still annotate a justification for the Notenkonferenz after the ratings are
 * closed. Every field beyond `comment` must gain a deadline check (roadmap
 * Phase D) - do not widen this payload.
 *
 * `keepalive` because this write can be the last thing a closing tab does: the
 * grid flushes the pending comment on unmount, and without it the browser may
 * abort the in-flight request together with the document. The body is a few
 * hundred bytes, well under keepalive's 64 KiB cap. Residual: a comment typed
 * inside the debounce window is still best-effort if the tab is closed outright,
 * because closing the page never runs a React cleanup.
 */
export async function saveEvaluationComment(
  pupilId: number, classId: number, subjectCode: string, comment: string,
): Promise<void> {
  const res = await apiFetch('/evaluations/status', {
    method: 'POST',
    body: JSON.stringify({ pupilId, classId, subjectCode, comment }),
    keepalive: true,
  });
  // unwrap, not a bare throw: the server's structured rejection (German
  // message + `code`, e.g. CLASS_CONFERENCE_LOCKED) must reach callers so the
  // teacher is told the class is locked instead of being asked to retry.
  return unwrap<void>(res);
}

export async function submitEvaluation(
  pupilId: number,
  classId: number,
  subjectCode: string,
  proposedStatus?: string,
  nextStep?: string,
  comment?: string
) {
  const res = await apiFetch('/evaluations/submit', {
    method: 'POST',
    body: JSON.stringify({ pupilId, classId, subjectCode, proposedStatus, nextStep, comment }),
  });
  return unwrap(res);
}

export async function reopenEvaluation(pupilId: number, classId: number, subjectCode: string) {
  const res = await apiFetch('/evaluations/reopen', {
    method: 'POST',
    body: JSON.stringify({ pupilId, classId, subjectCode }),
  });
  return unwrap(res);
}

/**
 * `criterionId` is still sent so an older server understands the payload, but the
 * server ignores it and derives the criterion from `itemKey` — accepting the
 * client-supplied value is what made ranks forgeable.
 */
export async function batchUpdateItems(
  pupilId: number,
  classId: number,
  subjectCode: string,
  items: Array<{ criterionId: string; itemKey: string; rating: string; version: number }>
) {
  const res = await apiFetch('/evaluations/batch-items', {
    method: 'POST',
    body: JSON.stringify({ pupilId, classId, subjectCode, items }),
  });
  return unwrap(res);
}

// --- Statistics & timetable -------------------------------------------------

export interface StatisticsDateRangeParams {
  startDate?: string | null;
  endDate?: string | null;
  includeEvaluations?: boolean;
}

export async function getStatistics(
  classId?: string | number,
  options?: StatisticsDateRangeParams,
) {
  const params = new URLSearchParams();
  if (classId !== undefined) params.set('classId', String(classId));
  if (options?.startDate) params.set('startDate', options.startDate);
  if (options?.endDate) params.set('endDate', options.endDate);
  if (options?.includeEvaluations !== true) params.set('includeEvaluations', 'false');
  const qs = params.toString();
  const res = await apiFetch(`/statistics/overview${qs ? `?${qs}` : ''}`);
  return unwrap(res);
}

export interface StatisticsIncidentsParams {
  classId?: string | number;
  startDate?: string | null;
  endDate?: string | null;
  cardType?: string | null;
  tagId?: string | null;
  weekday?: number | null;
  period?: number | null;
  q?: string | null;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}

export interface StatisticsIncidentItem {
  id: string;
  source: 'card' | 'timeout' | 'action';
  type: 'green' | 'yellow' | 'red' | 'timeout' | 'cooldown' | 'stage_action';
  pupilId: number;
  pupilName: string;
  classId: number;
  className: string;
  teacherShort: string | null;
  tagId: string | null;
  tagLabel: string | null;
  stageTitle?: string;
  note: string | null;
  timestamp: string;
  weekday: number | null;
  period: number | null;
  status?: string;
}

export interface StatisticsIncidentsResponse {
  items: StatisticsIncidentItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export async function getStatisticsIncidents(
  query: StatisticsIncidentsParams = {},
): Promise<StatisticsIncidentsResponse> {
  const params = new URLSearchParams();
  if (query.classId !== undefined && query.classId !== 'all') {
    params.set('classId', String(query.classId));
  }
  if (query.startDate) params.set('startDate', query.startDate);
  if (query.endDate) params.set('endDate', query.endDate);
  if (query.cardType) params.set('cardType', query.cardType);
  if (query.tagId) params.set('tagId', query.tagId);
  if (query.weekday != null) params.set('weekday', String(query.weekday));
  if (query.period != null) params.set('period', String(query.period));
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.limit != null) params.set('limit', String(query.limit));
  if (query.offset != null) params.set('offset', String(query.offset));
  const qs = params.toString();
  const res = await apiFetch(
    `/statistics/incidents${qs ? `?${qs}` : ''}`,
    query.signal ? { signal: query.signal } : undefined,
  );
  return unwrap(res);
}

// --- School-wide behaviour overview ("Alle Klassen") ----------------------

export interface BehaviorOverviewCounts {
  green: number;
  yellow: number;
  red: number;
  timeout: number;
  cooldown: number;
}

export interface BehaviorOverviewPupil {
  id: number;
  fullName: string;
  classId: number;
  className: string;
  grade: number;
  rank: 'Lehrling' | 'Geselle' | 'Meister' | null;
  stage: {
    level: number;
    title: string;
    type: 'green' | 'neutral' | 'red';
    behaviorGrade: string;
  } | null;
  counts: BehaviorOverviewCounts;
  activeIncident: {
    id: string;
    kind: 'timeout' | 'cooldown';
    sentAt: string;
    taskAssignment: string;
  } | null;
  canRecord: boolean;
}

export interface BehaviorOverview {
  schoolWide: boolean;
  classes: Array<{ id: number; name: string; grade: number }>;
  pupils: BehaviorOverviewPupil[];
}

/** Every class's pupils with the status needed to give a behaviour consequence. */
export async function getBehaviorOverview(): Promise<BehaviorOverview> {
  const res = await apiFetch('/behavior/overview');
  return unwrap(res);
}

export async function getCurrentTimetable(day?: number, period?: number) {
  const params = new URLSearchParams();
  if (day !== undefined) params.append('day', String(day));
  if (period !== undefined) params.append('period', String(period));
  const query = params.toString() ? `?${params.toString()}` : '';
  const res = await apiFetch(`/timetable/current${query}`);
  return unwrap(res);
}

// --- Time-outs --------------------------------------------------------------

export interface TimeoutIntakePupil {
  id: number;
  fullName: string;
  classId: number;
  className: string;
}

export interface TimeoutIntakeTeacher {
  id: number;
  shortName: string;
  fullName: string;
}

export interface TimeoutIntakeLesson {
  classId: number;
  period: number;
  teacherId: number;
  teacherShort: string;
  subjectCode: string;
  subjectName: string;
  room: string | null;
}

export interface TimeoutIntakeContext {
  date: string;
  dayOfWeek: number;
  period: number;
  periodInfo: { period: number; start: string; end: string };
  isSchoolHours: boolean;
  canSelectSender: boolean;
  pupils: TimeoutIntakePupil[];
  teachers: TimeoutIntakeTeacher[];
  dayLessons: TimeoutIntakeLesson[];
}

export interface SameDayTimeoutIncident {
  id: string;
  pupilId: number;
  classId: number;
  status: string;
  sentAt: string;
  retroactive: boolean;
  taskAssignment: string | null;
  sentByTeacherId: number;
  sentByTeacherShort: string | null;
  sentByTeacherName: string | null;
}

export interface PupilDayTimeoutsResponse {
  date: string;
  pupilId: number;
  incidents: SameDayTimeoutIncident[];
}

export interface TimeoutSendOptions {
  sentByTeacherId?: number;
  arrived?: boolean;
  confirmDuplicateDay?: boolean;
}

export async function getTimeoutIntakeContext(): Promise<TimeoutIntakeContext> {
  const res = await apiFetch('/timeouts/intake-context');
  return unwrap(res);
}

export async function getPupilDayTimeouts(
  pupilId: number,
  date?: string,
): Promise<PupilDayTimeoutsResponse> {
  const params = new URLSearchParams({ pupilId: String(pupilId) });
  if (date) params.append('date', date);
  const res = await apiFetch(`/timeouts/day-incidents?${params.toString()}`);
  return unwrap(res);
}

export async function sendToTimeout(
  pupilId: number,
  classId: number,
  taskAssignment: string,
  retroactive?: { date: string; period: number },
  tagId?: string | null,
  options?: TimeoutSendOptions,
) {
  const res = await apiFetch('/timeouts', {
    method: 'POST',
    body: JSON.stringify({
      pupilId,
      classId,
      kind: 'timeout',
      taskAssignment,
      ...(tagId !== undefined ? { tagId } : {}),
      ...(options?.sentByTeacherId !== undefined
        ? { sentByTeacherId: options.sentByTeacherId }
        : {}),
      ...(options?.arrived !== undefined ? { arrived: options.arrived } : {}),
      ...(options?.confirmDuplicateDay !== undefined
        ? { confirmDuplicateDay: options.confirmDuplicateDay }
        : {}),
      ...(retroactive
        ? {
            retroactive: true,
            retroactiveDate: retroactive.date,
            retroactivePeriod: retroactive.period,
          }
        : {}),
    }),
  });
  return unwrap(res);
}

/**
 * Consequence-free Lernwerkstatt referral. It records a note-only Cool-Down card
 * and an active LW incident, but no red card and no rank/behaviour consequence.
 */
export async function sendToCooldown(
  pupilId: number,
  classId: number,
  note?: string,
  tagId?: string | null,
  options?: Pick<TimeoutSendOptions, 'sentByTeacherId' | 'arrived'>,
) {
  const res = await apiFetch('/timeouts', {
    method: 'POST',
    body: JSON.stringify({
      pupilId,
      classId,
      kind: 'cooldown',
      taskAssignment: note,
      ...(tagId !== undefined ? { tagId } : {}),
      ...(options?.sentByTeacherId !== undefined
        ? { sentByTeacherId: options.sentByTeacherId }
        : {}),
      ...(options?.arrived !== undefined ? { arrived: options.arrived } : {}),
    }),
  });
  return unwrap(res);
}

export async function getActiveTimeouts() {
  const res = await apiFetch('/timeouts/active');
  return unwrap(res);
}

export async function resolveTimeout(id: string, resolutionNote?: string) {
  const res = await apiFetch(`/timeouts/${id}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ resolutionNote }),
  });
  return unwrap(res);
}

export async function checkInTimeout(id: string) {
  const res = await apiFetch(`/timeouts/${id}/check-in`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return unwrap(res);
}

export async function noShowTimeout(id: string, resolutionNote?: string) {
  const res = await apiFetch(`/timeouts/${id}/no-show`, {
    method: 'POST',
    body: JSON.stringify({ resolutionNote }),
  });
  return unwrap(res);
}

export async function deleteTimeout(id: string) {
  const res = await apiFetch(`/timeouts/${id}`, { method: 'DELETE' });
  return unwrap(res);
}

export interface TimeoutHistoryParams {
  q?: string;
  classId?: number;
  kind?: 'timeout' | 'cooldown';
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
  includeMeta?: boolean;
}

export interface TimeoutHistoryPageResponse<T = any> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export type TimeoutHistoryExportParams = Omit<
  TimeoutHistoryParams,
  'limit' | 'offset' | 'includeMeta'
>;

export interface TimeoutHistoryCsvExportResult {
  blob: Blob;
  filename: string;
  truncated: boolean;
}

function buildTimeoutHistorySearchParams(params?: TimeoutHistoryParams): URLSearchParams {
  const qs = new URLSearchParams();
  if (params) {
    if (params.q && params.q.trim()) qs.set('q', params.q.trim());
    if (params.classId !== undefined) qs.set('classId', String(params.classId));
    if (params.kind) qs.set('kind', params.kind);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    if (params.includeMeta) qs.set('includeMeta', 'true');
  }
  return qs;
}

export async function getTimeoutHistory(params?: TimeoutHistoryParams) {
  const suffix = buildTimeoutHistorySearchParams(params).toString();
  const res = await apiFetch(suffix ? `/timeouts/history?${suffix}` : '/timeouts/history');
  return unwrap(res);
}

export async function exportTimeoutHistoryCsv(
  params?: TimeoutHistoryExportParams,
): Promise<TimeoutHistoryCsvExportResult> {
  const suffix = buildTimeoutHistorySearchParams(params).toString();
  const res = await apiFetch(
    suffix ? `/timeouts/history/export?${suffix}` : '/timeouts/history/export',
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
    throw new ApiError(
      body?.error || 'CSV-Export konnte nicht erstellt werden.',
      res.status,
      body?.code,
    );
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const filenameMatch = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = filenameMatch?.[1] ?? '';
  const truncated = res.headers.get('x-export-truncated') === 'true';
  return { blob, filename, truncated };
}

export async function getClassTimeouts(classId: number): Promise<any[]> {
  const res = await apiFetch('/timeouts/class/' + classId);
  return unwrap(res);
}

export type EscalationStatus = 'open' | 'contact_pending' | 'scheduled' | 'completed';
export type EscalationContactChannel = 'phone' | 'email' | 'in_person' | 'other';

export interface TimeoutHistoryItem {
  id: string;
  pupilId?: number;
  sentAt: string;
  taskAssignment: string;
  status: string;
  resolvedAt?: string | null;
  sentByShort: string | null;
}

export interface EscalationLifecycleFields {
  id?: string | null;
  classId?: number;
  status?: EscalationStatus;
  handledAt?: string | null;
  handledByShort?: string | null;
  handledByName?: string | null;
  notes?: string | null;
  parentContactedAt?: string | null;
  contactChannel?: EscalationContactChannel | null;
  contactAttempts?: number;
  scheduledFor?: string | null;
  completedAt?: string | null;
  reopenedAt?: string | null;
  reopenedBy?: number | null;
  reopenedByShort?: string | null;
  reopenReason?: string | null;
  updatedAt?: string | null;
}

export interface PendingEscalation extends EscalationLifecycleFields {
  pupilId: number;
  pupilName: string;
  classId: number;
  className: string;
  milestoneCount: number;
  totalTimeouts: number;
  timeoutsHistory: TimeoutHistoryItem[];
  handledEscalations?: Array<{
    pupilId: number;
    milestoneCount: number;
    handledAt: string;
    handledByShort: string | null;
    handledByName: string | null;
    notes?: string | null;
  }>;
}

export interface HandledEscalation extends EscalationLifecycleFields {
  pupilId: number;
  pupilName: string;
  className: string;
  milestoneCount: number;
  handledAt: string | null;
  handledByShort: string | null;
  handledByName: string | null;
  notes?: string | null;
  totalTimeouts: number;
  timeoutsHistory?: TimeoutHistoryItem[];
}

export interface TimeoutEscalationsResponse {
  pendingEscalations: PendingEscalation[];
  handledEscalations: HandledEscalation[];
  totalPendingCount: number;
}

export interface UpdateTimeoutEscalationPayload {
  pupilId: number;
  milestoneCount: number;
  status?: EscalationStatus;
  contactChannel?: EscalationContactChannel | null;
  parentContactedAt?: string | null;
  logContactAttempt?: boolean;
  contactAttempts?: number;
  scheduledFor?: string | null;
  notes?: string | null;
  reopenReason?: string | null;
}

export async function getTimeoutEscalations(): Promise<TimeoutEscalationsResponse> {
  const res = await apiFetch('/timeouts/escalations');
  return unwrap<TimeoutEscalationsResponse>(res);
}

export async function updateTimeoutEscalation(payload: UpdateTimeoutEscalationPayload) {
  const res = await apiFetch('/timeouts/escalations', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return unwrap(res);
}

// --- Backup -----------------------------------------------------------------

export interface BackupFileItem {
  id: string;
  filename: string;
  timestamp: string;
  sizeBytes: number;
  sizeFormatted: string;
  isSafetySnapshot?: boolean;
  isEncrypted?: boolean;
}

export async function listBackups(): Promise<{ backups: BackupFileItem[] }> {
  const res = await apiFetch('/backup/list');
  return unwrap(res);
}

export async function restoreBackup(backupId: string): Promise<{
  success: boolean;
  message: string;
  preRestoreBackup?: string;
  restoredAt?: string;
}> {
  const res = await apiFetch('/backup/restore', {
    method: 'POST',
    body: JSON.stringify({ backupId }),
  });
  return unwrap(res);
}

/** Administrator only. Returns the complete data bundle including the full audit log. */
export async function exportBackup() {
  const res = await apiFetch('/backup/export-json');
  return unwrap(res);
}

// --- Behavior Profile & Stages ----------------------------------------------

export async function getPupilBehaviorProfile(pupilId: number): Promise<PupilBehaviorProfile> {
  const res = await apiFetch(`/pupils/${pupilId}/behavior-profile`);
  return unwrap(res);
}

export async function savePupilBehaviorAction(
  pupilId: number,
  data: { stageLevel: number; stageTitle: string; notes?: string; status?: string; tagId?: string | null }
): Promise<PupilBehaviorAction> {
  const res = await apiFetch(`/pupils/${pupilId}/behavior-actions`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
  return unwrap(res);
}

export async function deletePupilBehaviorAction(
  pupilId: number,
  actionId: string
): Promise<{ success: boolean }> {
  const res = await apiFetch(`/pupils/${pupilId}/behavior-actions/${actionId}`, {
    method: 'DELETE',
  });
  return unwrap(res);
}

// --- E-mail notification subscriptions --------------------------------------

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  const res = await apiFetch('/notifications/preferences');
  return unwrap(res);
}

export async function saveNotificationPreferences(data: {
  email: string;
  subscriptions: Array<
    Pick<NotificationClassSubscription, 'classId'> &
      Partial<
        Pick<
          NotificationClassSubscription,
          'green' | 'yellow' | 'red' | 'timeout' | 'cooldown' | 'weeklyDigest'
        >
      >
  >;
}): Promise<{ success: boolean }> {
  const res = await apiFetch('/notifications/preferences', {
    method: 'PUT',
    body: JSON.stringify(data),
  });
  return unwrap(res);
}

// --- WebUntis Integration ---------------------------------------------------

export interface WebUntisStatus {
  connected: boolean;
  environment: 'production' | 'playground';
  server: string;
  school: string;
  /** Which credential answered: the caller's own link, the leadership service account, or none. */
  account: 'personal' | 'service' | 'none';
  teacherShort?: string;
  error?: string;
}

export interface WebUntisLessonItem {
  id: number;
  date: number;
  startTime: number;
  endTime: number;
  classes: Array<{ id: number; name: string }>;
  teachers: Array<{ id: number; name: string }>;
  subjects: Array<{ id: number; name: string }>;
  rooms: Array<{ id: number; name: string }>;
  lessonText?: string;
  status?: string;
  hasTeachingContent?: boolean;
  missingTeachingContent?: boolean;
  missingAttendance?: boolean;
  /** `null` means WebUntis did not report an attendance state. */
  attendanceChecked?: boolean | null;
  absenceCount?: number;
  isDuty?: boolean;
  dutyType?: 'lunch' | 'office_hour' | 'supervision' | 'duty';
}

export interface WebUntisAbsenceItem {
  id: number;
  studentId: number;
  studentName?: string;
  classId?: number;
  className?: string;
  startTime: string;
  endTime: string;
  startDate: string;
  endDate: string;
  reason?: string;
  excused: boolean;
  text?: string;
}

export interface WebUntisEventItem {
  id: number;
  studentId: number;
  studentName?: string;
  classId?: number;
  className?: string;
  categoryId: number;
  categoryName?: string;
  teacherId?: number;
  teacherName?: string;
  date: number;
  time: number;
  text: string;
  syncedFromSmile?: boolean;
}

export async function getWebUntisStatus(): Promise<WebUntisStatus> {
  const res = await apiFetch('/webuntis/status');
  return unwrap(res);
}

export async function getWebUntisTimetable(
  dateOrParams?: { date?: string; startDate?: string; endDate?: string; classId?: number } | string,
  classId?: number,
): Promise<{ lessons: WebUntisLessonItem[] }> {
  const params = new URLSearchParams();
  if (typeof dateOrParams === 'string') {
    params.append('date', dateOrParams);
    if (classId) params.append('classId', String(classId));
  } else if (dateOrParams) {
    if (dateOrParams.startDate) params.append('startDate', dateOrParams.startDate);
    if (dateOrParams.endDate) params.append('endDate', dateOrParams.endDate);
    if (dateOrParams.date && !dateOrParams.startDate) params.append('date', dateOrParams.date);
    if (dateOrParams.classId) params.append('classId', String(dateOrParams.classId));
  }
  const qs = params.toString() ? '?' + params.toString() : '';
  const res = await apiFetch('/webuntis/timetable' + qs);
  return unwrap(res);
}

export async function saveWebUntisTeachingContent(
  lessonId: number,
  classId: number,
  date: string,
  text: string,
): Promise<{ success: boolean }> {
  const res = await apiFetch('/webuntis/teaching-content', {
    method: 'POST',
    body: JSON.stringify({ lessonId, classId, date, text }),
  });
  return unwrap(res);
}

export async function getWebUntisAbsences(date?: string, classId?: number): Promise<{ absences: WebUntisAbsenceItem[] }> {
  const params = new URLSearchParams();
  if (date) params.append('date', date);
  if (classId) params.append('classId', String(classId));
  const qs = params.toString() ? '?' + params.toString() : '';
  const res = await apiFetch('/webuntis/absences' + qs);
  return unwrap(res);
}

export async function getWebUntisEvents(classId?: number, categoryId?: number): Promise<{ events: WebUntisEventItem[] }> {
  const params = new URLSearchParams();
  if (classId) params.append('classId', String(classId));
  if (categoryId) params.append('categoryId', String(categoryId));
  const qs = params.toString() ? '?' + params.toString() : '';
  const res = await apiFetch('/webuntis/events' + qs);
  return unwrap(res);
}

export async function createWebUntisEvent(params: {
  studentId: number;
  classId: number;
  text: string;
  categoryId?: number;
  date?: string;
  time?: string;
}): Promise<{ success: boolean; eventId?: number }> {
  const res = await apiFetch('/webuntis/events', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return unwrap(res);
}

export async function setWebUntisAutoSyncCards(
  enabled: boolean,
): Promise<{ success: boolean; webuntisAutoSyncCards: boolean }> {
  const res = await apiFetch('/webuntis/auto-sync-cards', {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  });
  return unwrap(res);
}

export interface WebUntisAccountStatus {
  connected: boolean;
  account?: {
    username: string;
    teacherShort: string;
    school: string;
    server: string;
    authMethod: string;
    lastVerifiedAt: string;
  };
}

export async function getWebUntisAccount(): Promise<WebUntisAccountStatus> {
  const res = await apiFetch('/webuntis/account');
  return unwrap(res);
}

export async function connectWebUntisAccount(params: {
  username: string;
  secret: string;
  server?: string;
  school?: string;
}): Promise<{ success: boolean; teacherShort: string; teacherName?: string; personId?: number }> {
  const res = await apiFetch('/webuntis/account/connect', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return unwrap(res);
}

export async function disconnectWebUntisAccount(): Promise<{ success: boolean }> {
  const res = await apiFetch('/webuntis/account/disconnect', {
    method: 'POST',
  });
  return unwrap(res);
}

export interface WebUntisOutboxItem {
  id: string;
  kind: string;
  status: 'pending' | 'processing' | 'failed';
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
  date: string | null;
  time: string | null;
  eventKind: string | null;
  text: string | null;
  pupilName?: string | null;
  className?: string | null;
  canRetry?: boolean;
  deliveryMode?: 'personal' | 'service';
}

export interface WebUntisOutboxResponse {
  items: WebUntisOutboxItem[];
  pendingCount: number;
  failedCount: number;
  canRetryAny?: boolean;
  serviceAccountAvailable?: boolean;
}

export async function getWebUntisOutbox(): Promise<WebUntisOutboxResponse> {
  const res = await apiFetch('/webuntis/outbox');
  return unwrap(res);
}

export interface WebUntisOutboxRetryResponse {
  success: boolean;
  queued?: boolean;
  requeued: number;
  result?: { processed: number; succeeded: number; retried: number; failed: number };
}

export async function retryWebUntisOutbox(): Promise<WebUntisOutboxRetryResponse> {
  const res = await apiFetch('/webuntis/outbox/retry', {
    method: 'POST',
  });
  return unwrap(res);
}

export async function retryWebUntisOutboxItem(id: string): Promise<WebUntisOutboxRetryResponse> {
  const res = await apiFetch(`/webuntis/outbox/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
  });
  return unwrap(res);
}

export async function discardWebUntisOutboxItem(
  id: string,
): Promise<{ success: boolean; deleted: number }> {
  const res = await apiFetch(`/webuntis/outbox/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return unwrap(res);
}

export async function clearFailedWebUntisOutbox(): Promise<{ success: boolean; deleted: number }> {
  const res = await apiFetch('/webuntis/outbox/failed', {
    method: 'DELETE',
  });
  return unwrap(res);
}
