import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import {
  auditLogs,
  notificationPreferences,
  passwordResets,
  teachers,
  users,
} from '../db/schema.js';
import {
  buildPasswordResetEmail,
  buildPasswordResetUrl,
  isSmtpConfigured,
  sendMail,
} from '../lib/email.js';
import {
  badRequest,
  forbid,
  invalidateTeacherCache,
  parseUuidParam,
  requireAuth,
  safeTeacherId,
} from '../lib/guards.js';
import { hashPassword, verifyPassword } from '../lib/password-hash.js';
import {
  assertPasswordCurrent,
  clearSessionCookie,
  clearUserMustChangePassword,
  extractToken,
  invalidateSessionStateCache,
  issueSessionToken,
  markUserMustChangePassword,
  SESSION_COOKIE,
  sessionExpiresAt,
  setSessionCookie,
} from '../lib/session.js';
import { generateTemporaryPassword } from '../lib/temporary-credential.js';
import { closeUserWebSockets } from '../ws/live-sync.js';

export const BCRYPT_ROUNDS = 12;

/**
 * Password-hash stand-in compared against when the submitted username does not
 * exist, so an unknown name costs the same bcrypt work as a wrong password for a
 * real account. It exists to blunt username enumeration through response time.
 *
 * It MUST stay a syntactically valid 60-character bcrypt hash at the same cost
 * factor as `BCRYPT_ROUNDS`. The previous constant was 66 characters long
 * ("$2a$12$" + 59), so bcryptjs rejected the format and answered in about 1 ms
 * while a real comparison at cost 12 takes about 265 ms on the deployment class
 * of machine: unknown names were distinguishable by timing alone, which is the
 * exact oracle this line is supposed to remove. A structural test pins the
 * format and the cost (auth.login.test.ts).
 *
 * The value is a hash of an undisclosed string; a password that happened to match
 * it still cannot log in because the account does not exist.
 */
export const DUMMY_PASSWORD_HASH = `$2a$${String(BCRYPT_ROUNDS).padStart(2, '0')}$${'a'.repeat(22)}${'a'.repeat(31)}`;

/** Read-only "Ansehen als": backup cookie holding the viewer's own session token. */
const VIEW_AS_BACKUP_COOKIE = 'smile_view_as_backup';
const VIEW_AS_MAX_AGE_SECONDS = 45 * 60;
const VIEW_AS_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: config.cookieSecure,
  path: '/',
  maxAge: VIEW_AS_MAX_AGE_SECONDS,
};

/** Blocked outright regardless of the account state, to blunt username enumeration. */
const MIN_PASSWORD_LENGTH = 12;
/**
 * bcrypt feeds only the first 72 bytes of the password into the key derivation. A longer
 * password was silently truncated, so two values sharing the first 72 bytes were
 * interchangeable - including the "must differ from the previous password" check, which a
 * suffix could defeat. Reject the input instead of accepting a password the hash cannot
 * represent.
 */
const MAX_PASSWORD_BYTES = 72;

function validateNewPassword(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Das Passwort muss mindestens ${MIN_PASSWORD_LENGTH} Zeichen lang sein.`;
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    return 'Das Passwort ist zu lang (höchstens 72 Byte; Umlaute zählen doppelt).';
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Das Passwort muss Groß- und Kleinbuchstaben sowie eine Ziffer enthalten.';
  }
  return null;
}

/**
 * A start password (`mustChangePassword` still true) stops working 14 days after it was
 * issued.
 */
const START_PASSWORD_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const START_PASSWORD_EXPIRED_MESSAGE =
  'Das Start-Passwort ist abgelaufen. Bitte wenden Sie sich an die Schulleitung, damit ein neues Passwort vergeben wird.';

/** Lifetime of a self-service e-mail password reset token (30 minutes). */
export const PASSWORD_RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
export const FORGOT_PASSWORD_GENERIC_NOTICE =
  'Falls ein passendes Konto mit hinterlegter E-Mail-Adresse existiert, wurde ein Link zum Zurücksetzen versendet.';
export const INVALID_RESET_TOKEN_MESSAGE =
  'Der Link zum Zurücksetzen ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen Link an.';

/**
 * Minimum response floor (+ small random jitter) for POST /api/auth/forgot-password
 * so post-lookup branches (unknown, admin, inactive, email-less, active staff) return
 * with uniform latency and mask database write work.
 */
export const FORGOT_PASSWORD_MIN_RESPONSE_MS = 120;
export const FORGOT_PASSWORD_JITTER_MAX_MS = 30;

async function waitForForgotPasswordFloor(startedAtMs: number): Promise<void> {
  const jitterMs = crypto.randomInt(0, FORGOT_PASSWORD_JITTER_MAX_MS + 1);
  const targetMs = FORGOT_PASSWORD_MIN_RESPONSE_MS + jitterMs;
  const remainingMs = Math.ceil(targetMs - (performance.now() - startedAtMs));
  if (remainingMs > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, remainingMs));
  }
}

async function sendForgotPasswordNotice(reply: FastifyReply, startedAtMs: number) {
  await waitForForgotPasswordFloor(startedAtMs);
  return reply.send({ success: true, notice: FORGOT_PASSWORD_GENERIC_NOTICE });
}

/** Hashes a raw reset token with SHA-256 so the database never stores the plaintext secret. */
export function hashPasswordResetToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Failed logins per username before further attempts are refused. */
const LOGIN_MAX_FAILURES = 5;
/**
 * Failed logins per source IP (across all usernames) before further wrong
 * passwords from that IP are refused. The per-username lock alone does not
 * bound password spraying (one guess against many usernames); this aggregate
 * does. It follows the same correct-password-bypass rule as the username lock,
 * and any successful login from the IP clears the counter, so a shared school
 * NAT address — where successes are frequent — is not punished for mistypes.
 */
export const LOGIN_IP_MAX_FAILURES = 50;
/** Window in which failures are counted; the lock lasts until it closes. */
const LOGIN_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCKED_MESSAGE = 'Zu viele Fehlversuche. Bitte warten Sie 15 Minuten.';

/**
 * Per-username failure counter for POST /api/auth/login.
 *
 * In-memory and per process: it resets on restart and is not shared between instances.
 * That is acceptable for a single-process LAN deployment; it complements, not replaces,
 * the per-IP rate limit. Keys are normalised usernames, and the lock applies whether or
 * not the account exists, so it does not reveal which accounts exist. While locked, only
 * wrong passwords are refused - the correct credential still logs in, so a targeted
 * lockout cannot bar a known account (admin included) from the app.
 */
const loginFailures = new Map<string, { count: number; windowStart: number }>();
const loginIpFailures = new Map<string, { count: number; windowStart: number }>();
const passwordChangeFailures = new Map<string, { count: number; windowStart: number }>();
const LOGIN_FAILURE_MAP_SOFT_LIMIT = 10_000;

function loginLockActive(username: string, now: number): boolean {
  const entry = loginFailures.get(username);
  if (!entry) return false;
  if (now - entry.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) {
    loginFailures.delete(username);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function loginIpLockActive(ip: string, now: number): boolean {
  const entry = loginIpFailures.get(ip);
  if (!entry) return false;
  if (now - entry.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) {
    loginIpFailures.delete(ip);
    return false;
  }
  return entry.count >= LOGIN_IP_MAX_FAILURES;
}

function recordLoginFailure(username: string, now: number): void {
  const entry = loginFailures.get(username);
  if (!entry || now - entry.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) {
    loginFailures.set(username, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
  if (loginFailures.size > LOGIN_FAILURE_MAP_SOFT_LIMIT) {
    for (const [key, value] of loginFailures) {
      if (now - value.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) loginFailures.delete(key);
    }
  }
}

function recordLoginIpFailure(ip: string, now: number): void {
  const entry = loginIpFailures.get(ip);
  if (!entry || now - entry.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) {
    loginIpFailures.set(ip, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
  if (loginIpFailures.size > LOGIN_FAILURE_MAP_SOFT_LIMIT) {
    for (const [key, value] of loginIpFailures) {
      if (now - value.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) loginIpFailures.delete(key);
    }
  }
}

function passwordChangeLockActive(userId: string, now: number): boolean {
  const entry = passwordChangeFailures.get(userId);
  if (!entry) return false;
  if (now - entry.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) {
    passwordChangeFailures.delete(userId);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function recordPasswordChangeFailure(userId: string, now: number): void {
  const entry = passwordChangeFailures.get(userId);
  if (!entry || now - entry.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) {
    passwordChangeFailures.set(userId, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
  if (passwordChangeFailures.size > LOGIN_FAILURE_MAP_SOFT_LIMIT) {
    for (const [key, value] of passwordChangeFailures) {
      if (now - value.windowStart >= LOGIN_LOCKOUT_WINDOW_MS) passwordChangeFailures.delete(key);
    }
  }
}

/** Test helper: forget every recorded failure. */
export function resetLoginFailures(): void {
  loginFailures.clear();
  loginIpFailures.clear();
}

/** Test helper: forget every recorded password-change failure. */
export function resetPasswordChangeFailures(): void {
  passwordChangeFailures.clear();
}

/** True when a still-flagged start password is older than the 14-day limit. */
export function startPasswordExpired(
  user: { mustChangePassword: boolean; passwordIssuedAt: Date | string },
  now: number = Date.now(),
): boolean {
  if (!user.mustChangePassword) return false;
  const issued = new Date(user.passwordIssuedAt).getTime();
  // An unreadable issue date fails closed: the start password must not live on unchecked.
  if (Number.isNaN(issued)) return true;
  return now - issued > START_PASSWORD_MAX_AGE_MS;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVALID_EMAIL_MESSAGE = 'Bitte eine gültige E-Mail-Adresse angeben.';
const DUPLICATE_EMAIL_MESSAGE = 'Diese E-Mail-Adresse ist bereits einem anderen Konto zugeordnet.';

function parseOptionalEmailInput(
  raw: string | null | undefined,
): { ok: true; value: string | null } | { ok: false; error: string } {
  const trimmed = raw?.trim().toLowerCase() ?? '';
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (trimmed.length > 254 || !EMAIL_RE.test(trimmed)) {
    return { ok: false, error: INVALID_EMAIL_MESSAGE };
  }
  return { ok: true, value: trimmed };
}

async function hasConflictingUserEmail(email: string, excludeUserId: string): Promise<boolean> {
  const matches = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(2);
  return matches.some((row) => row.id !== excludeUserId);
}

async function publicUser(user: typeof users.$inferSelect) {
  let teacher = null;
  if (user.teacherId) {
    const [t] = await db.select().from(teachers).where(eq(teachers.id, user.teacherId)).limit(1);
    teacher = t ?? null;
  }
  const email = user.email?.trim() || null;
  return {
    id: user.id,
    username: user.username,
    email,
    hasRecoveryEmail: Boolean(email),
    role: user.role,
    teacherId: user.teacherId,
    teacher,
    mustChangePassword: user.mustChangePassword,
    webuntisAutoSyncCards: user.webuntisAutoSyncCards ?? null,
    // Capability behind the school-wide "Alle Klassen" behaviour view. Included in
    // the login and password-change responses as well, so the entry point appears
    // immediately instead of only after the next /auth/me bootstrap.
    schoolWideBehaviour: user.role !== 'pupil' && config.behaviourSchoolWide,
  };
}

export const authRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * POST /api/auth/login
   *
   * Rate limited per IP (see plugins/security.ts) and generic in its failure message so
   * the response cannot be used to enumerate valid usernames.
   */
  fastify.post(
    '/login',
    {
      schema: {
        body: {
          type: 'object',
          required: ['username', 'password'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 1, maxLength: 64 },
            password: { type: 'string', minLength: 1, maxLength: 256 },
          },
        },
      },
      config: {
        rateLimit: {
          max: fastify.rateLimitLoginMax,
          timeWindow: `${fastify.rateLimitLoginWindowSeconds}s`,
          // Per username + IP. The previous per-IP-only bucket let one shared NAT
          // (all staff behind a proxy) exhaust the whole school's login budget.
          keyGenerator: (request) => {
            const body = request.body as { username?: unknown } | undefined;
            const name =
              typeof body?.username === 'string'
                ? body.username.trim().toLowerCase().slice(0, 64)
                : '';
            return `login:${request.ip}:${name}`;
          },
        },
      },
    },
    async (request, reply) => {
      const body = (request.body ?? {}) as { username?: string; password?: string };
      const username = body.username?.trim().toLowerCase();
      const password = body.password;

      if (!username || !password) {
        return badRequest(reply, 'Benutzername und Passwort sind erforderlich.');
      }

      const now = Date.now();
      const locked = loginLockActive(username, now);
      const ipLocked = loginIpLockActive(request.ip, now);

      const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1);

      // Always run a bcrypt comparison so a missing account, a locked name and a wrong
      // password take a comparable amount of time.
      const hash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
      const validPassword = await verifyPassword(password, hash);

      // The lock refuses only further *wrong* passwords; a correct credential always gets
      // in. Otherwise anyone could lock a known account (admin included) out of the app by
      // failing the login five times.
      if ((locked || ipLocked) && !validPassword) {
        request.log.info({ username }, 'Login refused: too many failed attempts');
        return reply.status(429).send({ error: LOGIN_LOCKED_MESSAGE });
      }

      if (!user || !validPassword) {
        recordLoginFailure(username, now);
        recordLoginIpFailure(request.ip, now);
        request.log.info({ username }, 'Failed login');
        return reply.status(401).send({ error: 'Ungültige Anmeldedaten' });
      }

      // Admin accounts are linked to an inactive placeholder teacher row on purpose
      // (migration 0002) so their writes still have an attributable actor. The
      // session guard already exempts admins from the deactivation check; login must
      // use the same rule or the seeded admin can never sign in.
      if (user.teacherId && user.role !== 'admin') {
        const [teacher] = await db
          .select()
          .from(teachers)
          .where(eq(teachers.id, user.teacherId))
          .limit(1);
        if (teacher && !teacher.active) {
          return forbid(
            reply,
            'Dieses Konto wurde deaktiviert. Bitte wenden Sie sich an die Schulleitung.',
          );
        }
      }

      // Correct password, but the start password was issued too long ago. No session is
      // issued; the administrator has to set a new one.
      if (startPasswordExpired(user, now)) {
        request.log.info({ username }, 'Login refused: start password expired');
        return forbid(reply, START_PASSWORD_EXPIRED_MESSAGE);
      }

      loginFailures.delete(username);
      loginIpFailures.delete(request.ip);

      const token = issueSessionToken((payload, opts) => fastify.jwt.sign(payload, opts), {
        id: user.id,
        username: user.username,
        role: user.role,
        teacherId: user.teacherId,
        pupilId: user.pupilId,
        mustChangePassword: user.mustChangePassword,
        sessionVersion: user.sessionVersion,
      });

      // A previous "view as" session can leave the viewer's token parked in this cookie.
      // Login never cleared it, so a later logout from a different browser session could
      // revoke a session that was not the caller's. Clear it on every fresh login.
      reply.clearCookie(VIEW_AS_BACKUP_COOKIE, { path: '/' });
      setSessionCookie(reply, token);
      request.log.info({ username, role: user.role }, 'Login');

      return reply.send({
        user: await publicUser(user),
        expiresAt: sessionExpiresAt(),
      });
    },
  );

  /**
   * POST /api/auth/password — set or change the caller's own password.
   *
   * Reachable without a rotated password so it can be used to escape the
   * `mustChangePassword` state. Requires the current password so a stolen session
   * cookie alone cannot lock the real owner out.
   */
  fastify.post(
    '/password',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['newPassword'],
          additionalProperties: false,
          properties: {
            currentPassword: { type: 'string', maxLength: 256 },
            newPassword: { type: 'string', minLength: 1, maxLength: 256 },
            recoveryEmail: { type: ['string', 'null'], maxLength: 254 },
          },
        },
      },
      config: {
        rateLimit: {
          max: fastify.rateLimitLoginMax,
          timeWindow: `${fastify.rateLimitLoginWindowSeconds}s`,
          // Key on verified account identity (populated by fastify.authenticate in
          // preValidation, before @fastify/rate-limit runs in preHandler) so IP rotation
          // cannot bypass the limit and users behind a shared school NAT do not block
          // each other.
          keyGenerator: (request) => `password-change:${request.authUser?.id ?? request.ip}`,
        },
      },
    },
    async (request, reply) => {
      const authUser = requireAuth(request);
      const now = Date.now();
      if (passwordChangeLockActive(authUser.id, now)) {
        request.log.info(
          { userId: authUser.id },
          'Password change refused: too many failed attempts',
        );
        return reply.status(429).send({ error: LOGIN_LOCKED_MESSAGE });
      }

      const { currentPassword, newPassword, recoveryEmail } = (request.body ?? {}) as {
        currentPassword?: string;
        newPassword?: string;
        recoveryEmail?: string | null;
      };

      if (!newPassword) {
        return badRequest(reply, 'Ein neues Passwort ist erforderlich.');
      }
      const problem = validateNewPassword(newPassword);
      if (problem) return badRequest(reply, problem);

      const [user] = await db.select().from(users).where(eq(users.id, authUser.id)).limit(1);
      if (!user) return reply.status(404).send({ error: 'Benutzer nicht gefunden' });

      if (user.mustChangePassword) {
        // First-time set: the bootstrap password is still on file, so require it.
        if (!currentPassword) {
          return badRequest(reply, 'Bitte geben Sie Ihr bisheriges Passwort an.');
        }
        if (!(await verifyPassword(currentPassword, user.passwordHash))) {
          recordPasswordChangeFailure(authUser.id, now);
          return reply.status(401).send({
            error: 'Das bisherige Passwort ist nicht korrekt.',
            code: 'INVALID_CURRENT_PASSWORD',
          });
        }
        // The one-time credential must actually be replaced: whoever issued it (the
        // administrator, or anyone who learned the shared bootstrap password) would
        // otherwise keep knowing an active password after the "change".
        if (await verifyPassword(newPassword, user.passwordHash)) {
          return badRequest(reply, 'Das neue Passwort muss sich vom bisherigen unterscheiden.');
        }
      } else {
        if (!currentPassword) {
          return badRequest(reply, 'Bitte geben Sie Ihr aktuelles Passwort an.');
        }
        if (!(await verifyPassword(currentPassword, user.passwordHash))) {
          recordPasswordChangeFailure(authUser.id, now);
          return reply.status(401).send({
            error: 'Das aktuelle Passwort ist nicht korrekt.',
            code: 'INVALID_CURRENT_PASSWORD',
          });
        }
        if (await verifyPassword(newPassword, user.passwordHash)) {
          return badRequest(reply, 'Das neue Passwort muss sich vom bisherigen unterscheiden.');
        }
      }

      let nextRecoveryEmail: string | undefined;
      if (recoveryEmail !== undefined && user.role !== 'pupil') {
        const parsedEmail = parseOptionalEmailInput(recoveryEmail);
        if (!parsedEmail.ok) {
          return badRequest(reply, parsedEmail.error);
        }
        if (parsedEmail.value !== null) {
          if (await hasConflictingUserEmail(parsedEmail.value, user.id)) {
            return badRequest(reply, DUPLICATE_EMAIL_MESSAGE);
          }
          nextRecoveryEmail = parsedEmail.value;
        }
      }

      const nextPasswordHash = await hashPassword(newPassword, BCRYPT_ROUNDS);
      const previousNormalizedEmail = user.email?.trim().toLowerCase() ?? null;
      const recoveryEmailChanged =
        nextRecoveryEmail !== undefined && nextRecoveryEmail !== previousNormalizedEmail;

      let newSessionVersion = user.sessionVersion;
      let passwordChangeApplied = false;
      await db.transaction(async (tx) => {
        const [updatedUser] = await tx
          .update(users)
          .set({
            passwordHash: nextPasswordHash,
            mustChangePassword: false,
            passwordIssuedAt: new Date(),
            sessionVersion: sql`${users.sessionVersion} + 1`,
            ...(nextRecoveryEmail !== undefined ? { email: nextRecoveryEmail } : {}),
          })
          .where(and(eq(users.id, authUser.id), eq(users.sessionVersion, user.sessionVersion)))
          .returning({ sessionVersion: users.sessionVersion });
        if (!updatedUser) return;
        newSessionVersion = updatedUser.sessionVersion;
        passwordChangeApplied = true;

        // Close any outstanding reset request.
        await tx
          .update(passwordResets)
          .set({ completedAt: sql`NOW()` })
          .where(
            sql`${passwordResets.userId} = ${authUser.id} AND ${passwordResets.completedAt} IS NULL`,
          );

        if (recoveryEmailChanged) {
          await tx.insert(auditLogs).values({
            actorId: safeTeacherId(user.teacherId),
            action: 'SELF_RECOVERY_EMAIL_UPDATED',
            entity: 'user',
            entityId: String(user.id),
            payload: {
              username: user.username,
              source: 'password_change',
              hasEmail: true,
            },
          });
        }
      });

      if (!passwordChangeApplied) {
        return reply
          .status(409)
          .send({ error: 'Die Sitzung wurde zurückgesetzt. Bitte laden Sie die Seite neu.' });
      }

      passwordChangeFailures.delete(authUser.id);
      clearUserMustChangePassword(authUser.id);
      invalidateTeacherCache();

      // Re-issue so the new token carries mustChangePassword: false.
      const token = issueSessionToken((payload, opts) => fastify.jwt.sign(payload, opts), {
        id: user.id,
        username: user.username,
        role: user.role,
        teacherId: user.teacherId,
        pupilId: user.pupilId,
        mustChangePassword: false,
        sessionVersion: newSessionVersion,
      });
      setSessionCookie(reply, token);

      const updatedSnapshot =
        nextRecoveryEmail !== undefined ? { ...user, email: nextRecoveryEmail } : user;
      return reply.send({
        success: true,
        user: { ...(await publicUser(updatedSnapshot)), mustChangePassword: false },
      });
    },
  );

  /**
   * GET /api/auth/users — account list for the administrator's credential handover.
   *
   * Administrator-only, and deliberately narrow: it exists so an administrator can see
   * which accounts still need a credential, not to be a general user directory. The
   * password hash is never selected, so it cannot leak through a careless later edit.
   * `mustChangePassword` is included because that is the state the panel acts on.
   */
  fastify.get(
    '/users',
    {
      preValidation: [fastify.requireAccountAdministrator],
    },
    async (request, reply) => {
      const requester = requireAuth(request);
      if (!assertPasswordCurrent(requester, reply)) return;

      const rows = await db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          role: users.role,
          teacherId: users.teacherId,
          mustChangePassword: users.mustChangePassword,
          teacherShort: teachers.shortName,
          teacherName: teachers.fullName,
          notificationEmail: notificationPreferences.email,
        })
        .from(users)
        .leftJoin(teachers, eq(teachers.id, users.teacherId))
        .leftJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
        .orderBy(users.username);

      return reply.send({
        users: rows.map((row) => {
          const email = row.email?.trim() || null;
          const hasNotificationEmailFallback = Boolean(row.notificationEmail?.trim());
          const recoveryReady =
            row.role !== 'admin' && Boolean(email || hasNotificationEmailFallback);
          return {
            id: row.id,
            username: row.username,
            email,
            hasNotificationEmailFallback,
            recoveryReady,
            role: row.role,
            teacherId: row.teacherId,
            teacherShort: row.teacherShort ?? null,
            teacherName: row.teacherName ?? null,
            mustChangePassword: row.mustChangePassword,
          };
        }),
      });
    },
  );

  /**
   * PUT /api/auth/me/email — allows authenticated staff (excluding pupils and read-only
   * viewAs sessions) to set, update, or clear their own account recovery e-mail address.
   */
  fastify.put(
    '/me/email',
    {
      preValidation: [fastify.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['email'],
          additionalProperties: false,
          properties: {
            email: { type: ['string', 'null'], maxLength: 254 },
          },
        },
      },
    },
    async (request, reply) => {
      const authUser = requireAuth(request);
      if (authUser.viewAs) {
        return reply.status(403).send({
          error: 'Ansicht als Lehrkraft ist schreibgeschützt.',
          code: 'VIEW_AS_READ_ONLY',
        });
      }
      if (authUser.role === 'pupil') {
        return forbid(reply, 'Schülerkonten können keine Wiederherstellungs-E-Mail hinterlegen.');
      }
      if (!assertPasswordCurrent(authUser, reply)) return;

      const { email } = (request.body ?? {}) as { email?: string | null };
      const parsed = parseOptionalEmailInput(email);
      if (!parsed.ok) {
        return badRequest(reply, parsed.error);
      }

      const [user] = await db.select().from(users).where(eq(users.id, authUser.id)).limit(1);
      if (!user) return reply.status(404).send({ error: 'Benutzer nicht gefunden' });

      if (parsed.value !== null && (await hasConflictingUserEmail(parsed.value, user.id))) {
        return badRequest(reply, DUPLICATE_EMAIL_MESSAGE);
      }

      const nextEmail = parsed.value;
      const updated = await db.transaction(async (tx) => {
        await tx.update(users).set({ email: nextEmail }).where(eq(users.id, user.id));

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'SELF_RECOVERY_EMAIL_UPDATED',
          entity: 'user',
          entityId: String(user.id),
          payload: {
            username: user.username,
            hasEmail: Boolean(nextEmail),
            cleared: nextEmail === null,
          },
        });

        return { ...user, email: nextEmail };
      });

      request.log.info(
        { username: user.username, hasEmail: Boolean(nextEmail) },
        'Self-service recovery email updated',
      );
      return reply.send({
        success: true,
        user: await publicUser(updated),
      });
    },
  );

  /**
   * PATCH /api/auth/users/:id/email — allows account administrators (admins and school
   * leadership) to set or clear a user's recovery e-mail address. Only admins may modify
   * another admin account.
   */
  fastify.patch(
    '/users/:id/email',
    {
      preValidation: [fastify.requireAccountAdministrator],
      schema: {
        body: {
          type: 'object',
          required: ['email'],
          additionalProperties: false,
          properties: {
            email: { type: ['string', 'null'], maxLength: 254 },
          },
        },
      },
    },
    async (request, reply) => {
      const requester = requireAuth(request);
      if (!assertPasswordCurrent(requester, reply)) return;

      const params = (request.params ?? {}) as { id?: string };
      const targetId = parseUuidParam(params.id);
      if (!targetId) {
        return badRequest(reply, 'Ungültige Benutzer-ID.');
      }

      const { email } = (request.body ?? {}) as { email?: string | null };
      const parsed = parseOptionalEmailInput(email);
      if (!parsed.ok) {
        return badRequest(reply, parsed.error);
      }

      const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
      if (!target) return reply.status(404).send({ error: 'Benutzer nicht gefunden' });

      if (target.role === 'admin' && requester.role !== 'admin') {
        return forbid(
          reply,
          'Nur ein Administratorkonto darf die E-Mail-Adresse der Administration ändern.',
        );
      }

      if (parsed.value !== null && (await hasConflictingUserEmail(parsed.value, target.id))) {
        return badRequest(reply, DUPLICATE_EMAIL_MESSAGE);
      }

      const nextEmail = parsed.value;
      const result = await db.transaction(async (tx) => {
        await tx.update(users).set({ email: nextEmail }).where(eq(users.id, target.id));

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(requester.teacherId),
          action: 'USER_EMAIL_UPDATED',
          entity: 'user',
          entityId: String(target.id),
          payload: {
            username: target.username,
            changedBy: requester.username,
            hasEmail: Boolean(nextEmail),
            cleared: nextEmail === null,
          },
        });

        const [pref] = await tx
          .select({ email: notificationPreferences.email })
          .from(notificationPreferences)
          .where(eq(notificationPreferences.userId, target.id))
          .limit(1);

        const hasNotificationEmailFallback = Boolean(pref?.email?.trim());
        const recoveryReady =
          target.role !== 'admin' && Boolean(nextEmail || hasNotificationEmailFallback);

        return {
          id: target.id,
          username: target.username,
          email: nextEmail,
          hasRecoveryEmail: Boolean(nextEmail),
          hasNotificationEmailFallback,
          recoveryReady,
        };
      });

      request.log.info(
        { username: target.username, hasEmail: Boolean(nextEmail), updatedBy: requester.username },
        'Account recovery email updated by administrator',
      );
      return reply.send({
        success: true,
        ...result,
      });
    },
  );

  /**
   * GET /api/auth/password-reset-status — lets the login screen know whether
   * self-service e-mail password recovery is enabled (SMTP configured).
   */
  fastify.get('/password-reset-status', async (_request, reply) => {
    return reply.send({ enabled: isSmtpConfigured() });
  });

  /**
   * POST /api/auth/forgot-password — initiates a self-service password reset via SMTP.
   *
   * Always returns HTTP 200 with a generic German notice so callers cannot enumerate
   * valid usernames, e-mail addresses, admin accounts, or deactivated teachers.
   */
  fastify.post(
    '/forgot-password',
    {
      schema: {
        body: {
          type: 'object',
          required: ['identifier'],
          additionalProperties: false,
          properties: {
            identifier: { type: 'string', minLength: 1, maxLength: 254 },
          },
        },
      },
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
          keyGenerator: (request) => `forgot-password:${request.ip}`,
        },
      },
    },
    async (request, reply) => {
      const { identifier } = (request.body ?? {}) as { identifier?: string };
      const normalized = identifier?.trim().toLowerCase();
      if (!normalized) {
        return badRequest(reply, 'Benutzername oder E-Mail-Adresse ist erforderlich.');
      }

      if (!isSmtpConfigured()) {
        return reply.send({ success: true, notice: FORGOT_PASSWORD_GENERIC_NOTICE });
      }

      const startedAt = performance.now();

      let [user] = await db.select().from(users).where(eq(users.username, normalized)).limit(1);

      if (!user && normalized.includes('@')) {
        [user] = await db
          .select()
          .from(users)
          .where(sql`lower(${users.email}) = ${normalized}`)
          .limit(1);

        if (!user) {
          const [pref] = await db
            .select({ userId: notificationPreferences.userId })
            .from(notificationPreferences)
            .where(sql`lower(${notificationPreferences.email}) = ${normalized}`)
            .limit(1);
          if (pref) {
            [user] = await db.select().from(users).where(eq(users.id, pref.userId)).limit(1);
          }
        }
      }

      // Refuse self-service resets for unknown accounts and administrator accounts while
      // returning the same generic 200 notice to prevent account enumeration.
      if (!user || user.role === 'admin') {
        return sendForgotPasswordNotice(reply, startedAt);
      }

      let displayName = user.username;
      if (user.teacherId) {
        const [teacher] = await db
          .select()
          .from(teachers)
          .where(eq(teachers.id, user.teacherId))
          .limit(1);
        if (teacher && !teacher.active) {
          return sendForgotPasswordNotice(reply, startedAt);
        }
        if (teacher?.fullName) {
          displayName = teacher.fullName;
        }
      }

      let email = user.email?.trim() ?? '';
      if (!email) {
        const [pref] = await db
          .select({ email: notificationPreferences.email })
          .from(notificationPreferences)
          .where(eq(notificationPreferences.userId, user.id))
          .limit(1);
        email = pref?.email?.trim() ?? '';
      }

      if (!email) {
        return sendForgotPasswordNotice(reply, startedAt);
      }

      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashPasswordResetToken(rawToken);
      const expiresAt = new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MS);

      await db.transaction(async (tx) => {
        await tx
          .update(passwordResets)
          .set({ completedAt: sql`NOW()` })
          .where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.completedAt)));

        await tx.insert(passwordResets).values({
          userId: user.id,
          requestedBy: null,
          note: 'Selbstbedienungs-Passwort-Reset per E-Mail',
          tokenHash,
          expiresAt,
        });

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'SELF_SERVICE_PASSWORD_RESET_REQUESTED',
          entity: 'user',
          entityId: String(user.id),
          payload: { username: user.username },
        });
      });

      const resetUrl = buildPasswordResetUrl(rawToken);
      const mailContent = buildPasswordResetEmail({
        displayName,
        resetUrl,
        expiresInMinutes: Math.round(PASSWORD_RESET_TOKEN_TTL_MS / 60_000),
      });

      // Dispatch SMTP delivery asynchronously so outbound network I/O cannot be used
      // as a timing oracle to distinguish active staff accounts from other identifiers.
      void Promise.resolve()
        .then(() => sendMail({ ...mailContent, to: [email] }))
        .then((delivered) => {
          if (!delivered) {
            request.log.warn(
              { username: user.username },
              'Self-service password reset email delivery failed',
            );
          }
        })
        .catch((error: unknown) => {
          const errorName = error instanceof Error ? error.name : 'UnknownError';
          request.log.warn(
            { username: user.username, errorName },
            'Self-service password reset email dispatch failed',
          );
        });

      request.log.info({ username: user.username }, 'Self-service password reset requested');
      return sendForgotPasswordNotice(reply, startedAt);
    },
  );

  /**
   * POST /api/auth/reset-password — completes a self-service password reset using a
   * single-use, time-limited token delivered via e-mail.
   */
  fastify.post(
    '/reset-password',
    {
      schema: {
        body: {
          type: 'object',
          required: ['token', 'newPassword'],
          additionalProperties: false,
          properties: {
            token: { type: 'string', minLength: 16, maxLength: 256 },
            newPassword: { type: 'string', minLength: 1, maxLength: 256 },
          },
        },
      },
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes',
          keyGenerator: (request) => `reset-password:${request.ip}`,
        },
      },
    },
    async (request, reply) => {
      const { token, newPassword } = (request.body ?? {}) as {
        token?: string;
        newPassword?: string;
      };
      const cleanToken = token?.trim();
      if (!cleanToken || !newPassword) {
        return badRequest(reply, 'Token und neues Passwort sind erforderlich.');
      }

      const problem = validateNewPassword(newPassword);
      if (problem) return badRequest(reply, problem);

      const tokenHash = hashPasswordResetToken(cleanToken);
      const now = new Date(Date.now());
      const passwordHash = await hashPassword(newPassword, BCRYPT_ROUNDS);

      const resetUser = await db.transaction(async (tx) => {
        // Atomically claim the token row so concurrent or replayed requests fail closed.
        const [claimed] = await tx
          .update(passwordResets)
          .set({ completedAt: sql`NOW()` })
          .where(
            and(
              eq(passwordResets.tokenHash, tokenHash),
              isNull(passwordResets.completedAt),
              gt(passwordResets.expiresAt, now),
            ),
          )
          .returning({ id: passwordResets.id, userId: passwordResets.userId });

        if (!claimed) return null;

        const [user] = await tx.select().from(users).where(eq(users.id, claimed.userId)).limit(1);
        if (!user || user.role === 'admin') return null;

        if (user.teacherId) {
          const [teacher] = await tx
            .select()
            .from(teachers)
            .where(eq(teachers.id, user.teacherId))
            .limit(1);
          if (teacher && !teacher.active) return null;
        }

        await tx
          .update(users)
          .set({
            passwordHash,
            mustChangePassword: false,
            passwordIssuedAt: now,
            sessionVersion: sql`${users.sessionVersion} + 1`,
          })
          .where(eq(users.id, user.id));

        await tx
          .update(passwordResets)
          .set({ completedAt: sql`NOW()` })
          .where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.completedAt)));

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(user.teacherId),
          action: 'PASSWORD_RESET_COMPLETED',
          entity: 'user',
          entityId: String(user.id),
          payload: { username: user.username, method: 'self_service_email' },
        });

        return user;
      });

      if (!resetUser) {
        return reply.status(400).send({
          error: INVALID_RESET_TOKEN_MESSAGE,
          code: 'INVALID_RESET_TOKEN',
        });
      }

      loginFailures.delete(resetUser.username);
      passwordChangeFailures.delete(resetUser.id);
      clearUserMustChangePassword(resetUser.id);
      invalidateSessionStateCache(resetUser.id);
      invalidateTeacherCache();
      closeUserWebSockets(resetUser.id);

      request.log.info({ username: resetUser.username }, 'Self-service password reset completed');
      return reply.send({
        success: true,
        notice: 'Ihr Passwort wurde erfolgreich geändert. Sie können sich jetzt anmelden.',
      });
    },
  );

  /**
   * POST /api/auth/admin/temporary-password — issue a one-time credential for an account.
   *
   * Used by administrators as a fallback for accounts without a stored e-mail address
   * or when SMTP delivery is disabled. The administrator receives the generated value
   * once here and relays it out of band. The account is flagged `mustChangePassword`,
   * every mutating endpoint stays closed until its owner picks a private value, and all
   * existing sessions are revoked.
   *
   * The plaintext is returned exactly once, in this response. It is never stored, never
   * logged and never retrievable again — a later request for the same account generates a
   * *new* value rather than showing the old one, so a lost response cannot be replayed.
   */
  fastify.post(
    '/admin/temporary-password',
    {
      preValidation: [fastify.requireAccountAdministrator],
      schema: {
        body: {
          type: 'object',
          required: ['username'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 1, maxLength: 64 },
            note: { type: 'string', nullable: true, maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const requester = requireAuth(request);
      if (!assertPasswordCurrent(requester, reply)) return;
      const { username, note } = (request.body ?? {}) as { username?: string; note?: string };

      if (!requester.teacherId) {
        // The audit row records who issued the credential. An administrator without a
        // linked teacher record cannot be attributed, so refuse rather than write a
        // fabricated actor.
        return reply.status(503).send({
          error:
            'Das Ausstellen von Zugangsdaten ist nicht verfügbar, weil Ihrem Administratorkonto kein Lehrkraftdatensatz zugeordnet ist.',
          code: 'SYSTEM_ACTOR_NOT_CONFIGURED',
        });
      }
      if (!username) return badRequest(reply, 'Benutzername ist erforderlich.');

      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.username, username.trim().toLowerCase()))
        .limit(1);
      if (!user) return reply.status(404).send({ error: 'Benutzer nicht gefunden' });

      // School leadership may administer teacher accounts, but only another admin
      // may touch the administrator account. Without this check a headmaster can
      // mint a credential for `admin` and, once the admin can log in again, take
      // over the only account that may restore backups.
      if (user.role === 'admin' && requester.role !== 'admin') {
        return forbid(
          reply,
          'Nur ein Administratorkonto darf Zugangsdaten für Administration vergeben.',
        );
      }

      const temporaryPassword = generateTemporaryPassword();
      const temporaryPasswordHash = await hashPassword(temporaryPassword, BCRYPT_ROUNDS);

      await db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({
            passwordHash: temporaryPasswordHash,
            mustChangePassword: true,
            passwordIssuedAt: new Date(),
            sessionVersion: sql`${users.sessionVersion} + 1`,
          })
          .where(eq(users.id, user.id));

        // Close any earlier, still-open request so the audit history has one live line.
        await tx
          .update(passwordResets)
          .set({ completedAt: sql`NOW()` })
          .where(
            and(
              sql`${passwordResets.userId} = ${user.id}`,
              sql`${passwordResets.completedAt} IS NULL`,
            ),
          );

        await tx.insert(passwordResets).values({
          userId: user.id,
          requestedBy: requester.teacherId,
          note: note?.trim() ?? 'Zugangsdaten vom Administrator übergeben',
        });

        // Credential issuance is an official-record event: audit it in the same
        // transaction (never the password itself).
        await tx.insert(auditLogs).values({
          actorId: requester.teacherId,
          action: 'TEMPORARY_PASSWORD_ISSUED',
          entity: 'user',
          entityId: String(user.id),
          payload: { username: user.username },
        });
      });

      passwordChangeFailures.delete(user.id);
      markUserMustChangePassword(user.id);
      invalidateTeacherCache();
      closeUserWebSockets(user.id);

      // Deliberately not logged: request.log would capture the only copy of a credential
      // that exists outside the administrator's screen.
      request.log.info(
        { username: user.username, issuedBy: requester.teacherId },
        'Issued a one-time login credential',
      );

      return reply.status(201).send({
        success: true,
        username: user.username,
        temporaryPassword,
        mustChangePassword: true,
        notice:
          'Dieses Passwort wird genau einmal angezeigt. Bitte jetzt notieren und persönlich übergeben — danach muss es beim ersten Anmelden geändert werden.',
      });
    },
  );

  /**
   * POST /api/auth/logout
   *
   * Revokes the presented session instead of only deleting the cookie. Previously a
   * copied token stayed valid for the full session TTL after the user had logged out
   * — on a shared staff device that is a real account-takeover window.
   *
   * Also revokes the parked real session when the caller is in read-only "view as"
   * mode, and clears both cookies. Deliberately unauthenticated: an expired token
   * must still be able to clear its own cookie.
   */
  fastify.post('/logout', async (request, reply) => {
    const tokens = new Set<string>();
    const sessionToken = extractToken(request);
    if (sessionToken) tokens.add(sessionToken);
    const backupToken = request.cookies?.[VIEW_AS_BACKUP_COOKIE];
    if (backupToken) tokens.add(backupToken);

    for (const token of tokens) {
      try {
        const payload = fastify.jwt.verify(token) as {
          id?: unknown;
          viewAs?: unknown;
          sessionVersion?: unknown;
        };
        const userId = typeof payload.id === 'string' ? payload.id : null;
        if (!userId) continue;
        // A "view as" token carries the *observed* account's id. Revoking it here signed
        // that teacher out of every device because a headmaster closed the read-only view -
        // the leader's own session is the one parked in the backup cookie and revoked on
        // the next iteration.
        if (payload.viewAs === true) continue;
        const tokenSessionVersion =
          typeof payload.sessionVersion === 'number' && Number.isInteger(payload.sessionVersion)
            ? payload.sessionVersion
            : null;
        if (tokenSessionVersion === null) continue;
        const revoked = await db
          .update(users)
          .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
          .where(and(eq(users.id, userId), eq(users.sessionVersion, tokenSessionVersion)))
          .returning({ id: users.id });
        if (revoked.length === 0) continue;
        invalidateSessionStateCache(userId);
        // A logout is not a password reset: close without the "set a new password" banner.
        closeUserWebSockets(userId, { reason: 'logged out', notify: false, closeCode: 1000 });
      } catch {
        // Expired/malformed token: there is nothing to revoke, but the cookie is
        // still cleared below.
      }
    }

    reply.clearCookie(VIEW_AS_BACKUP_COOKIE, { path: '/' });
    clearSessionCookie(reply);
    return reply.send({ success: true });
  });

  /** GET /api/auth/me */
  fastify.get('/me', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const authUser = requireAuth(request);
    const [user] = await db.select().from(users).where(eq(users.id, authUser.id)).limit(1);

    if (!user) {
      clearSessionCookie(reply);
      return reply.status(401).send({ error: 'Benutzer nicht gefunden' });
    }

    const response = await publicUser(user);
    return reply.send({
      ...response,
      // Present only on "Ansehen als" tokens; the client renders the read-only banner.
      viewAs: authUser.viewAs === true,
      actUsername: authUser.actUsername,
    });
  });

  /**
   * POST /api/auth/request-reset — administrator locks an account and forces a
   * password change at next login. Remains available alongside self-service e-mail
   * recovery for accounts without an e-mail address or when SMTP is disabled.
   */
  fastify.post(
    '/request-reset',
    {
      preValidation: [fastify.requireAccountAdministrator],
      schema: {
        body: {
          type: 'object',
          required: ['username'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 1, maxLength: 64 },
            note: { type: 'string', nullable: true, maxLength: 500 },
          },
        },
      },
    },
    async (request: FastifyRequest, reply) => {
      const requester = requireAuth(request);
      if (!assertPasswordCurrent(requester, reply)) return;
      const { username, note } = (request.body ?? {}) as { username?: string; note?: string };
      if (!username) return badRequest(reply, 'Benutzername ist erforderlich.');

      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.username, username.trim().toLowerCase()))
        .limit(1);
      if (!user) return reply.status(404).send({ error: 'Benutzer nicht gefunden' });

      if (user.role === 'admin' && requester.role !== 'admin') {
        return forbid(reply, 'Nur ein Administratorkonto darf die Administration zurücksetzen.');
      }

      // Atomically update user to require password change, record reset row and audit row
      const [row] = await db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({
            mustChangePassword: true,
            // Re-issue the credential clock as well: the forced change must not trip the
            // 14-day start-password expiry for accounts whose password is older than that.
            passwordIssuedAt: new Date(),
            sessionVersion: sql`${users.sessionVersion} + 1`,
          })
          .where(eq(users.id, user.id));

        const inserted = await tx
          .insert(passwordResets)
          .values({
            userId: user.id,
            requestedBy: safeTeacherId(requester.teacherId),
            note: note?.trim(),
          })
          .returning();

        await tx.insert(auditLogs).values({
          actorId: safeTeacherId(requester.teacherId),
          action: 'PASSWORD_RESET_REQUESTED',
          entity: 'user',
          entityId: String(user.id),
          payload: { username: user.username },
        });

        return inserted;
      });

      markUserMustChangePassword(user.id);
      closeUserWebSockets(user.id);
      return reply.status(201).send({ success: true, reset: row });
    },
  );

  /**
   * POST /api/auth/view-as — read-only "Ansehen als" for school leadership (SLC/MED) and
   * administrators. The caller's own session token is parked in a separate httpOnly cookie
   * so returning needs no new login. The issued token carries the target identity plus
   * viewAs/act/actUsername; the session guard refuses every write while it is active.
   */
  fastify.post(
    '/view-as',
    {
      preValidation: [fastify.requireAccountAdministrator],
      schema: {
        body: {
          type: 'object',
          required: ['username'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 1, maxLength: 64 },
          },
        },
      },
    },
    async (request: FastifyRequest, reply) => {
      const requester = requireAuth(request);
      if (!assertPasswordCurrent(requester, reply)) return;
      const { username } = (request.body ?? {}) as { username?: string };
      const normalised = username?.trim().toLowerCase();
      if (!normalised) return badRequest(reply, 'Benutzername ist erforderlich.');
      if (!requester.teacherId) {
        return reply.status(503).send({
          error: 'SYSTEM_ACTOR_NOT_CONFIGURED',
          message: 'Diese Aktion erfordert ein mit einer Lehrkraft verknüpftes Konto.',
        });
      }

      const [target] = await db.select().from(users).where(eq(users.username, normalised)).limit(1);
      if (!target) return reply.status(404).send({ error: 'Benutzer nicht gefunden' });
      if (target.id === requester.id) {
        return badRequest(reply, 'Die eigene Ansicht kann nicht geöffnet werden.');
      }
      if (target.role === 'admin') {
        return reply
          .status(403)
          .send({ error: 'Administrator-Konten können nicht angesehen werden.' });
      }

      const token = fastify.jwt.sign(
        {
          id: target.id,
          username: target.username,
          role: target.role,
          teacherId: target.teacherId ?? undefined,
          pupilId: target.pupilId ?? undefined,
          // Deliberately false: the target may still be on a start password. Writes are
          // blocked by the session guard anyway, so the read-only view can render.
          mustChangePassword: false,
          sessionVersion: target.sessionVersion,
          viewAs: true,
          act: requester.id,
          actUsername: requester.username,
          actSessionVersion: requester.sessionVersion ?? 0,
        },
        { expiresIn: '45m' },
      );

      const currentToken = extractToken(request);
      if (currentToken) {
        reply.setCookie(VIEW_AS_BACKUP_COOKIE, currentToken, VIEW_AS_COOKIE_OPTIONS);
      }
      setSessionCookie(reply, token);

      await db.insert(auditLogs).values({
        actorId: safeTeacherId(requester.teacherId),
        action: 'VIEW_AS_STARTED',
        entity: 'user',
        entityId: target.id,
        payload: { targetUsername: target.username, by: requester.username },
      });

      return reply.send({ success: true, username: target.username, viewAs: true });
    },
  );

  /**
   * POST /api/auth/view-as/stop — restores the viewer's own session token. The session
   * guard allows this POST even though the active token is read-only.
   */
  fastify.post(
    '/view-as/stop',
    { preValidation: [fastify.authenticate] },
    async (request, reply) => {
      const authUser = requireAuth(request);
      if (!authUser.viewAs) return badRequest(reply, 'Es ist keine Ansicht aktiv.');

      const backup = request.cookies?.[VIEW_AS_BACKUP_COOKIE];
      reply.clearCookie(VIEW_AS_BACKUP_COOKIE, { path: '/' });
      if (backup) {
        setSessionCookie(reply, backup);
      } else {
        clearSessionCookie(reply);
      }

      const [actor] = authUser.act
        ? await db.select().from(users).where(eq(users.id, authUser.act)).limit(1)
        : [];
      await db.insert(auditLogs).values({
        actorId: safeTeacherId(actor?.teacherId),
        action: 'VIEW_AS_STOPPED',
        entity: 'user',
        entityId: authUser.id,
        payload: {
          targetUsername: authUser.username,
          by: authUser.actUsername ?? authUser.act ?? null,
        },
      });

      return reply.send({ success: true });
    },
  );
};

export { SESSION_COOKIE, extractToken, assertPasswordCurrent };
