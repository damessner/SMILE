# Security Notes — SMILE

This records the vulnerabilities found in the pre-hardening codebase, the fixes applied,
and the **manual steps still required**.

The secrets named below were committed to this repository and documented in `README.md`.
Treat them as compromised regardless of whether version control was ever enabled — the
secrets are known from this file, from git history, and from the application bundle.

---

## Action required before the next deployment

These cannot be fixed in code — someone has to perform them.

### 1. Rotate the JWT signing secret

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Put the result in `JWT_SECRET`. Every existing session is invalidated, which is the point.

The server refuses to start if `JWT_SECRET` is unset, shorter than 32 characters, or
equal to the leaked value. See `server/src/config.ts`.

### 2. Rotate the PostgreSQL password

The old password was in `.env` and in a source-code fallback. On the database server:

```sql
ALTER ROLE smile_user WITH PASSWORD '<new password>';
```

Then update `DATABASE_URL`. `databaseUrl()` refuses to start if the URL still contains
the leaked password.

### 3. Reset every account password

All teacher accounts shared one password, and the admin used a second published one. Any
teacher could sign in as any other teacher or as the administrator.

- `npm run seed` creates new accounts with one shared start password taken from
  `INITIAL_USER_PASSWORD` and sets `must_change_password = true` on each.
- Re-running the seed **does not** overwrite an existing account's password.
- Distribute the start password out of band. Each user must set their own at first
  login before they can write anything. The start password expires 14 days after it is
  issued; an account that has not changed it by then is refused at login (403) until an
  administrator resets it.
- If the old shared passwords were in use, assume they were and rotate regardless.

For an existing deployment, rotate directly:

```sql
UPDATE users SET password_hash = '<bcrypt hash>', must_change_password = true, password_issued_at = now();
```

`password_issued_at = now()` is not optional here: without it the fresh start password
inherits the old issue date, and the account is refused at the next login once that date
is more than 14 days old.

### 4. Enable version control

This repository was **not** a git repository and had no `.gitignore`. There is no way to
review, revert, or attribute a change to the `audit_logs` the system claims. A
`.gitignore` now exists and excludes `.env`, `node_modules/`, build output, and the backup
archives (which contain the full pupil database).

Initialise the repository **after** rotating the secrets above, so history never contains
them.

### 5. Move the backup archives out of the working tree — **RESOLVED (2026-10-12)**

`backup_date_time.zip` and `backup_2026-10-01_17-39-50.zip` were byte-identical (both 403,162
bytes, both dated 2026-10-01); `backup.zip` (31,863,901 bytes) held the full dump. All three
were moved out of the working tree on 2026-10-12 to owner-controlled storage outside the synced
folder, and `node scripts/verify-env.mjs` now exits 0. The archives remain git-ignored
(`.gitignore` covers `backup_*` and `*.zip`), so `git status` alone will not show a new one.

Before the move, `npm install` **failed** on a developer workstation: running the guard directly
(`node scripts/verify-env.mjs`) exited 1, and `.env` was clean, so the archives were the sole
cause. The guard reported them by name and size and pointed here — kept as the historical example:

```
[verify-env] Problems found:
  - backup_date_time.zip (394 KB) is in the working tree. It contains pupil data - move it to controlled storage.
  - backup_2026-10-01_17-39-50.zip (394 KB) is in the working tree. It contains pupil data - move it to controlled storage.
See docs/SECURITY.md.
```

Everything up to that point installed fine, so the failure surfaced as an unrelated `postinstall`
error. Moving the archives is **not** a code change and was deliberately left to the owner of
that data; it was completed on 2026-10-12. Note that this item is also why a clean checkout on
another machine could not reproduce the failure — the archives are not in version control, so a
fresh clone has nothing to remove.

The guard (`scripts/verify-env.mjs`) has been updated to perform a directory-wide scan for any
backup files matching `backup*.zip`, `*.dump`, or `*.sql.gz`. All three files (`backup.zip`,
`backup_date_time.zip`, `backup_2026-10-01_17-39-50.zip`) are now caught by the guard.

### 6. Pin SSH known-hosts for deployment scripts

All Python deployment and inspection scripts under `scripts/` (`deploy.py`,
`lxc-inspect.py`, `lxc-migration-check.py`, `lxc-predeploy.py`) enforce `paramiko.RejectPolicy()`.
They will refuse to connect to unverified SSH servers to prevent man-in-the-middle attacks.

**Operator setup:**
Before running any deployment script, obtain the target host-key fingerprint from a trusted
out-of-band source (for example, the provider console or an administrator) and compare it with
the key collected from the network. `ssh-keyscan` alone is not authentication and must never be
treated as proof of identity:
```bash
# Collect the candidate key without trusting it yet:
ssh-keyscan -t ed25519 <PROXMOX_HOST> > /tmp/smile-host-key-candidate

# Compare the displayed SHA256 fingerprint with the independently verified fingerprint.
ssh-keygen -lf /tmp/smile-host-key-candidate -E sha256

# Only after the fingerprints match, install the candidate:
cat /tmp/smile-host-key-candidate >> ~/.ssh/known_hosts

# Or specify a custom pinned known_hosts file:
export SSH_KNOWN_HOSTS=/path/to/pinned_known_hosts
```

---

## What was fixed

### Critical

| Issue | Fix |
|---|---|
| `/ws` had **no authentication** — anyone on the LAN could connect, read all live broadcasts, and write ratings | Handshake requires a valid session, authenticated in a `preHandler` so an unauthenticated upgrade is refused with 401 before the socket opens. `server/src/index.ts` |
| WS authorization was `if (client.teacherId)`, where `teacherId` came from the client's own `SUBSCRIBE_CLASS` payload — omissible and forgeable | Identity comes exclusively from the verified JWT; the guard is now `getClassAccess(user, classId).canRate`. `server/src/ws/live-sync.ts` |
| JWT secret hardcoded as a fallback identical to the real `.env` value | No fallback. Validated at boot; rejects the leaked value and short secrets. `server/src/config.ts` |
| DB connection string hardcoded as fallback in two places, including `drizzle.config.ts` | Resolved from `DATABASE_URL` with no fallback; the leaked password is rejected |
| All teachers shared one password; admin used a second published one | Published shared defaults removed and banned. New accounts get one operator-supplied start password (`INITIAL_USER_PASSWORD`) with `must_change_password`; the server rejects writes until changed. Residual shared-start-password risk is an accepted item (see Known limitations) |

### High

| Issue | Fix |
|---|---|
| Pupil create/edit/archive required only a valid token — any teacher could modify any class's roster | `canManagePupils` (admin or homeroom head of that class); moving a pupil requires rights in **both** classes |
| Any teacher could issue red cards (instant rank loss) in classes they do not teach | `canRecord` class check plus pupil-must-belong-to-class validation |
| Any user could revoke any teacher's card by id | Restricted to the issuing teacher, that class's homeroom heads, or school leadership |
| `pupilId` and `classId` were never cross-validated | `findPupilInClass()` on every write path; mismatches return 400 |
| A KV could confirm a conference rank for a pupil in a *different* class | `pupil.classId !== cid` is rejected in `/vote` and `/vote-all` |
| School-wide data readable by any teacher (statistics, card alerts, timeout history) | Scoped to caller's classes via `getGlobalAccess()` and `lw-duty.ts`; `/timeouts/escalations` restricted to school leadership; `/timeouts/active` scoped to duty teacher or own classes |
| `head_teacher` (~20 accounts) could download a full database dump | Backup export restricted to `admin`; audit log no longer truncated to 500 rows |
| KV matching used `field.includes(shortName)` — substring false positives granted homeroom rights | `kvFieldMatches()` with exact / parenthesised-code / separator / trailing-token matching. Covered by tests |
| Schema drift: `seed.ts` never created `timeout_incidents`, `timeout_escalations`, `timetable_lessons`, or several used columns | Schema owned by generated Drizzle migrations; hand-written DDL deleted |
| Re-running the seed reset the admin password to the published default | Existing accounts are left untouched; only new ones are created |
| `cors: { origin: true, credentials: true }` reflected any Origin | Explicit allowlist, empty by default (same-origin) |

### Endpoint visibility: how each read is scoped

**Correction (2026-10-08).** An earlier revision of this file carried a section headed *"Known
gap: `GET /api/timeouts/active` is not scoped"*, which asserted that the endpoint had no
`role === 'pupil'` guard, no `LIMIT`, and that `getGlobalAccess` returned `classIds: null` for any
account without a `teacherId`. It then prescribed a three-step remediation. **All three steps are
already implemented.** The description was stale, and acting on it would have been wrong twice
over: adding a `getGlobalAccess` guard to a route that already refuses pupils narrows nothing, and
the quoted `guards.ts` branch no longer reads that way.

Current state, verified against the code:

| Endpoint | Scoped? | Evidence |
|---|---|---|
| `GET /api/statistics/overview` | Only when `STATISTICS_SCHOOL_WIDE=false` | The shipped default is **school-wide**: `config.ts` defaults `statisticsSchoolWide` to `true`, and `statistics.ts` then passes `classIds: null` without calling `getGlobalAccess`. Set the flag to `false` and it scopes normally. `pupil`-role accounts are refused outright, ahead of any scoping. **Both policy toggles are now documented in `.env.example`** — they were previously absent, which made the most consequential privacy switch in the system undiscoverable for operators. |
| `GET /api/cards/alerts` | Yes | Calls `getGlobalAccess(user)`, short-circuits an empty scope, filters by `global.classIds` |
| `GET /api/timeouts/history` | Yes | Calls `getGlobalAccess(user)`, short-circuits an empty scope, filters by `global.classIds`, `LIMIT 50` |
| `GET /api/timeouts/active` | Yes — **fixed 2026-10-09** | Scoped via `lib/lw-duty.ts`: duty teacher & school leadership get school-wide view; other teachers see only their assigned classes in SQL before `LIMIT 100`; filters `expires_at > NOW()`. |
| `GET /api/conferences/:classId/summary` | **Yes — fixed 2026-10-08** | See below. |

**Two of these were live defects and are now closed.**

1. **`GET /api/conferences/:classId/summary` read every class in the school.** The gate was
   `!access.canRead && !user.teacherId && user.role !== 'admin'` — a three-way `&&` whose second
   conjunct is false for *every* teacher, so it never refused anyone with a `teacherId`. Any
   teacher could read any class's full summary: every pupil, every behaviour card and its note,
   every other teacher's `comment` and `nextStep`, and every final rank. It was the only endpoint in
   the codebase using that shape; every sibling uses a plain `if (!access.canRead)`. Now gated by
   the extracted, unit-tested predicate `canReadConferenceSummary(user, access)` in
   `conferences.ts`, covered by `conferences.test.ts`. The route's own comment had claimed this was
   already fixed.

2. **`GET /api/backup/export-json` wrote no audit record.** The one action that can move the entire
   school record out of the system in a single request left only a pino line, which is precisely the
   history that does not survive an incident. It now writes a `FULL_DATA_EXPORTED` row carrying the
   actor and row counts — counts only, because copying pupil names into the one table every
   administrator can read would reproduce the exposure.

**Resolved (2026-10-09).** `/api/timeouts/active` and `/:id/resolve` are now unified under one shared authorization rule (`lib/lw-duty.ts`):

1. **Duty roster derived from timetable**: The on-duty teacher is resolved from `timetable_lessons` (class 999, period matching `currentPeriod()`). Duty teachers and school leadership receive unrestricted visibility of the active Lernwerkstatt board.
2. **Class-scoped for other teachers**: Teachers not on duty see only active timeouts for their own assigned classes, filtered in SQL before `LIMIT 100` (`($1::bool OR sc.id = ANY($2::int[]))`). Teachers with no classes receive `[]` immediately without querying. Pupils are refused with 403.
3. **Resolve parity**: Resolving an incident uses the identical predicate (`canActOnTimeout`), eliminating the previous 403 defect that prevented the on-duty supervisor from releasing pupils from other classes.
4. **LiveSync room 999 symmetry**: `getClassAccess(user, 999).canRead` is true for the duty teacher and leadership. `useLiveSync` supports room arrays (`[selectedClassId, 999]`), enabling live updates for the duty supervisor. Non-duty teachers attempting room 999 are safely ignored rather than disconnected.
5. **Release at the bell**: Timeouts receive an `expires_at` timestamp (end of current period, or end of next period if issued during a break, or the next period's end when the computed one is already past; `null` outside school hours). A background sweeper (`lib/timeout-sweeper.ts`) auto-resolves expired timeouts with `resolved_by = null` and audit action `TIME_OUT_AUTO_RESOLVED`. The `/active` query additionally filters `(expires_at IS NULL OR expires_at > NOW())`, which drops stale *expired* rows after a missed tick. It does **not** drop `null`-expiry rows: an incident recorded outside the bell schedule has no automatic release and stays "active" until a human resolves it (see the 2026-11-30 open item below). Auto-resolved timeouts continue to count toward milestone escalations (milestones 3, 6, 9...).

### Confirmed functional bug

`server/src/routes/classes.ts` filtered cards with `eq(behaviorCards.revokedAt, null)`.
Drizzle compiles that to `revoked_at = $1` bound to `NULL`, which in PostgreSQL is never
true — so the cards array was **always empty** and the green/yellow counters in
`BeobachtungsGrid.tsx` and `ClassOverview.tsx` always rendered 0.

Verified by compiling the query rather than assuming:

```
eq(col, null)  ->  where  = $1   [ null ]      # never matches
isNull(col)    ->  where  is null              # correct
```

Now uses `isNull()`. An earlier revision of this note also claimed cards filed by the
administrator (with no `teacher_id`) were dropped by an `INNER JOIN teachers`. That part was
wrong: `behavior_cards.teacher_id` is `NOT NULL`, so no card can exist without one. The join
is a `LEFT JOIN` and the only real cause of the always-empty array was `eq(..., null)`. The
wrong half is recorded here rather than deleted because a future reader has already been told
to look for it.

### Medium

| Issue | Fix |
|---|---|
| `authenticate` decorator typed `any`; every handler cast `request.user as {...}` | Typed `preHandler`, `request.authUser` populated in one place, `requireAuth()` helper |
| No rate limiting on login | `@fastify/rate-limit`, **per username + IP** on login (so one shared NAT does not exhaust the school's budget), per-user globally. The route-level bucket replaces the global one for that route, so there is no aggregate per-IP ceiling across distinct usernames |
| JWT in `localStorage`, no CSP | httpOnly `SameSite=Strict` cookie; strict CSP; `X-Frame-Options: DENY`; `nosniff`; CSRF Origin check on state-changing requests |
| `POST /evaluations/batch-default` only broadcast a message and returned success — it **never wrote anything** | Now a transactional bulk upsert; returns the number of items written |
| `api.ts` `conferenceOverride()` posted to `/api/conferences/:id/override`, which does not exist | Repointed to the real `/vote` endpoint |
| Hardcoded dates (`2026-10-30`, `2026-11-03`) in route handlers, inconsistent local vs UTC | `SUBMISSION_DEADLINE` / `OFFICIAL_CONFERENCE_DATE` in config, both UTC |
| Rank thresholds (14/8) duplicated in two routes; seeded `grade_boundaries` read by nothing | Single implementation in `lib/ranking.ts`; seed derives its config from the same source |
| N+1 loops without transactions (`batch-items`, `vote-all`); application-side `version + 1` could lose-update against a WS write | Both wrapped in transactions; version increment now evaluated by Postgres |
| Round selection used `.where(isLocked=false).limit(1)` with no `ORDER BY` | Deterministic `ORDER BY created_at DESC` everywhere |
| New pupil IDs from `MAX(id)+1` — racy, and could collide with a future WebUntis import | Dedicated `pupil_id_seq` sequence starting at 9,000,000 |
| `@fastify/static` ≤10.1.1 path-traversal / route-guard bypass (high) | Upgraded to 10.1.5 |
| `fast-jwt` ≤6.2.3 — **critical** JWT auth bypass with an empty HMAC secret, plus cache confusion | Upgraded to `@fastify/jwt` 10.2.2, algorithm pinned to HS256 |
| `drizzle-orm` <0.45.2 — SQL injection via unescaped identifiers (high) | Upgraded to 0.45.3 |
| Log redaction absent — passwords and cookies could reach the log stream | `logger.redact` covers `authorization`, `cookie`, `set-cookie`, and password fields |
| No request body limit | `bodyLimit` configured |
| WS room unbounded; dead sockets leaked; relied on a global `WebSocket` class absent on Node 20 | Room cap, heartbeat reaper, hardcoded `WS_OPEN = 1` |
| `NaN` from route params reached SQL via `/timetable/teacher/:teacherId` | Strict `parseIdParam()`; that endpoint also scoped to self / shared classes / leadership |
| Unique-constraint gaps allowed duplicate evaluations and items under concurrent writes | Unique indexes on `(round, pupil, class, subject)`, `(evaluation, item)`, `(round, pupil)`, `(pupil, milestone)` |
| Missing indexes on hot lookup paths | Added for teaching assignments, cards, timeouts, timetable, final ranks |
| Security headers plugin was encapsulated, so its hooks applied to no routes | Wrapped in `fastify-plugin` to break encapsulation — caught by the header test |
| The leaked-credential check on `DATABASE_URL` was a plain substring scan, so a percent-encoded password (`%21` for `!`) slipped past it | `databaseUrl()` now also compares the percent-decoded parsed password; tests cover both the bypass and the non-bypass |
| Evaluation writes accepted `teacherId: 0` as a real actor, and `/reopen` skipped the actor check entirely | Shared `hasPersistedTeacherActor` predicate rejects non-positive/non-integer ids; `/reopen` now calls `requireEvaluationActor` like every other rating write; nullable actor columns collapse sentinels to `null` via `safeTeacherId` |
| `POST /submit` mapped *any* unrecognised `proposedStatus` to `Geselle`, silently downgrading a pupil | `resolveProposedRank` keeps an omitted rank as the neutral default but rejects a present-but-invalid one with 400 |
| A single-cell conflict with nothing to reconcile left the stale value on screen (WebSocket and HTTP batch alike) | Both paths now require a usable version before patching a cell, and otherwise request an authoritative class reload; a vanished item row is reported as an explicit version-`0` tombstone |
| Conference tallies counted uncast votes as agreement: "yes" was the class roster minus a counter an administrator typed | Tally removed entirely. Participation is measured from submitted evaluations (`submittedTeachers`/`eligibleTeachers`/`teachersMissing`) and the split shown is the hours-weighted one the code already computed. The `votesNo` stepper and its API field are gone |
| An administrator rating a pupil had no valid `teacher_id` — the column is `NOT NULL` — so the old code wrote the sentinel `0` | Migration `0002` creates one `active: false` teacher row per admin account in the reserved 9000000 range and links it, so attribution is truthful. Refuses to run if that range is occupied. Run [`PREFLIGHT-admin-actor.sql`](PREFLIGHT-admin-actor.sql) first |

---

## 2026-11-03 hardening pass

The following were changed and covered by the local suite:

- Admin login no longer treats the deliberate `active: false` placeholder teacher
  row as a deactivated account. Migration `0009` moves old placeholders (the live
  database had `ADM-315`) into the reserved `9,000,000+` range and repoints every
  foreign key.
- Logout revokes the caller's own session by
  incrementing `session_version`, invalidating caches and closing WebSockets. It does not
  revoke the *observed* account when the caller is inside read-only "Ansehen als": that
  token carries the target's id, so revoking it would sign the teacher out of every device.
  The parked viewer token is revoked instead (2026-11-30).
- The session guard resolves role/teacher/pupil identity from the durable user row,
  so a demotion or reassignment takes effect on the next request.
- A headmaster can no longer mint credentials for, or force-reset, the `admin`
  account. `request-reset` now records `requested_by`.
- Restore keeps the maintenance gate closed when the safety rollback fails, and
  invalidates sessions/caches after a successful restore. Failed-rollback
  responses report `maintenanceMode: true`.
- Rating writes re-check the class conference lock under a transaction-scoped
  advisory lock; submitted ballots cannot be changed without `/reopen`.
- Group-scoped subjects enforce `pupil_subject_teachers` on the server, not only in
  the grid filter.
- Backup fixes: login rate limit is per username+IP; M365 report dependencies are
  preflighted/installed; the 19:10–19:50 runs no longer masquerade as daily
  archives; dumps are `0600`; the M365 passphrase is escrowed on the host; the
  GDrive `cryptcheck` call takes both remotes; the restore drill uses
  `--exit-on-error`.
- Client fixes: class switches no longer render the previous roster; conference
  approvals use the hours-weighted suggestion instead of `null`; all-class export
  is blocked when a class failed to load; logout failure keeps the user signed in
  rather than showing a false logout; modal state is reset on identity changes.

Residual items intentionally not changed in this pass: plain HTTP on port 3000
during the HTTPS transition, AES-CBC (not authenticated) at rest for the M365
payload, and the stale Drizzle meta snapshots for migrations `0002`–`0009`.
Treat those as follow-up work, not silently accepted.

**HTTPS (2026-11-03):** Caddy now terminates TLS on LXC 115 for
`https://172.16.1.11` and `https://smile.schule.intern` using an internal CA.
Port 3000 remains reachable during the transition; `COOKIE_SECURE` stays false
until it is retired. See [`docs/HTTPS.md`](HTTPS.md) for the client CA
installation and cut-over steps.

## 2026-11-09 review pass

Full review: [`CRITICAL_REVIEW_2026-11-09.md`](CRITICAL_REVIEW_2026-11-09.md). Summary of the security-relevant changes:

- **Unknown-username login timing (fixed).** The dummy bcrypt hash for a missing account was 66 characters long. bcrypt hashes are 60; bcryptjs rejected it without running the key derivation, so an unknown username answered in about 1 ms while a wrong password for an existing account took about 265 ms. The dummy is now a valid 60-character hash derived from `BCRYPT_ROUNDS`, pinned by a structural test.
- **Stale role claim (fixed).** The admin/leadership gates run in `preValidation` and decide on the token's role; the durable role was only applied in the later `preHandler` guard, and the admin-only handlers do not re-check it. A demoted administrator could keep reaching backup export/restore, the audit log and credential minting with the stale claim. A durable-role mismatch now ends the session with 401.
- **Raster writes after submission (fixed for `/batch-items` and WS `UPDATE_RATING`).** Both paths now refuse with `EVALUATION_SUBMITTED`; a submitted ballot's items can no longer be rewritten without `/reopen`. `/batch-default` is still an explicit force-overwrite (`forceOverwrite: true`) and remains unguarded - see the review document, remaining limits.
- **Conference unconfirm (fixed).** A revocation that matches no `final_ranks` row now answers 404 instead of writing a `CONFERENCE_VOTE_REVOKED` audit row and broadcasting a withdrawal.
- **Still open:** the WebSocket rating path checks the class conference lock once and writes outside any transaction, so it is not serialized with the chair's lock the way every HTTP rating route is. Fix recipe in the review document §2.1.

## 2026-11-12 school-wide behaviour access ("Alle Klassen")

**School decision, enabled by default:** every staff account (teacher, head_teacher, admin; never pupils) may open the "Alle Klassen" view, see every active pupil's behaviour status, and record behaviour consequences (green/yellow/red card, Time-Out, Cool-Down) in any class - not only the classes the account teaches. The capability exists for supervision and break duty; the requirements were stated by the school owner.

Safeguards that remain in force:

- `BEHAVIOUR_SCHOOL_WIDE=false` disables the capability (the overview falls back to the caller's own classes and the cross-class writes answer 403).
- Every cross-class write is attributable (`teacher_id` on the card/incident) and audited: `CROSS_CLASS_BEHAVIOUR_CARD`, and `crossClass: true` in the `TIMEOUT_ISSUED`/`COOLDOWN_ISSUED` audit payload.
- The pupil-in-class check still runs on every write; a forged `pupilId`/`classId` pair is rejected.
"Alle Klassen" does **not** widen ratings, conference rights, roster/pupil management or WebUntis scope; those remain class-scoped through `getClassAccess`/`getGlobalAccess`.

## 2026-11-24 review pass

Full re-review of `main` at `911d26f` (server security/correctness, client
state/live-sync, seed/import scripts, deploy tooling) after the 2026-11-09
review. The items that review had left open were verified against the current
code first: the WebSocket `UPDATE_RATING` write now runs inside one transaction
that takes `acquireClassRoundLock` and re-reads the lock (the §2.1 race is
closed), the retroactive Time-Out duplicate is backed by the partial unique
index `timeout_incidents_retroactive_slot_uidx` plus an in-transaction advisory
lock (the §2.2 TOCTOU is closed), `/batch-default` refuses submitted ballots
inside its transaction, and the deferred client items (WebUntisView request
generation guards and event-modal class match, `useClassData` auto-detect
yank, conference-modal a11y) are all present. No change was made to those.

Fixed in this pass:

- **Seed homeroom roles used a substring match.** `db/seed.ts` decided the
  `head_teacher` role with `field.includes(t.shortName)` — the exact bug class
  `kvFieldMatches()` was written to kill at runtime — so a teacher whose short
  name occurs inside an unrelated homeroom field (short name `Z` inside
  "Karin Ziegler") was seeded as `head_teacher`. The seed now matches with
  `kvFieldMatches()`, the same predicate `getClassAccess` uses, pinned by a
  source test in `seed.test.ts`.
- **`GET /api/classes/999/pupils` answered any authenticated caller before any
  access check.** The Lernwerkstatt room shell (class row, deadline, rubric
  config) is now gated by `getClassAccess(user, 999).canRead` — the same rule
  the WebSocket room 999 already enforced — so only the duty teacher for the
  running period and school leadership get it. Behavioral test in
  `classes.test.ts`.
- **Stale authorization copy.** The conference lock/vote 403 messages still
  named "Klassenvorstände" as permitted callers although `canRunConference`
  has been leadership-plus-admin only since 2026-10-12; a future edit trusting
  the message could re-widen the gate. Messages and the summary doc comment
  now state the actual rule (same fix for the conference button title in
  `AppHeader.tsx`), and the stale `schema.ts` comment claiming no write path
  validates subject codes was corrected.

Verification: `npm run typecheck` clean (server + client); server suite 818
passed / 32 skipped and client suite 317 passed under
`SKIP_POSTGRES_INTEGRATION=true` (the skipped set is the PostgreSQL integration
suite, still owed a CI run with `TEST_DATABASE_URL`).

## 2026-11-30 critical review pass

Full re-review of `main` after the 2026-11-24 pass, covering the auth/session surface, the
evaluation and conference write paths, behaviour/time-outs, WebSocket live-sync, the client
API layer and deployment configuration. Fixed in this pass:

- **Shipped placeholder secrets were accepted as real ones.** `jwtSecret()`,
  `initialBootstrapPassword()`, `adminBootstrapPassword()` and the WebUntis credential key
  rejected the historical leaked values and short strings, but not the placeholders in
  `.env.example`. `cp .env.example .env && npm run seed` therefore booted with a published
  signing key and created accounts - the `admin` account included - on a published start
  password, which is a full takeover inside the 14-day start-password window. Any value
  still matching the placeholder pattern is now refused at boot. `config.test.ts` pins all
  four entries and that a real random value is still accepted.
- **A Time-Out issued in a bell minute was born expired.** `currentPeriod` counts the end
  minute as part of the lesson, so `timeoutExpiry` stamped a release equal to the current
  minute: `/api/timeouts/active` filtered the pupil out immediately and the sweeper
  auto-resolved the incident within a minute, after every one of the ten bells, while it
  still counted toward the 3/6/9 escalation. A release that is not in the future now rolls
  forward to the next period's end, the same rule the break case already used.
- **`/reopen` withdrew nothing but audited everything.** The UPDATE had no `isSubmitted`
  predicate, so any evaluation row satisfied it and the handler wrote a
  `PUPIL_RANKING_REOPENED` row and broadcast for a pupil who had never submitted.
- **`/submit` overwrote a stored rank with a fabricated one.** An omitted `proposedStatus`
  was written as the neutral `Geselle` on every re-submission, silently downgrading an
  already recorded `Meister` proposal (invariant E13).
- **A confirmed conference rank could disappear after a pupil moved class.**
  `final_ranks` is unique on `(round, pupil)` but `/summary` filters `class_id`, and the
  upsert never refreshed `class_id` on conflict; the confirmation stayed attached to the old
  class and the chair's screen showed the pupil as unconfirmed for ever.
- **WebSocket sessions never re-checked the durable role or teacher link.**
  `ensureLiveSession` compared only the deactivation flag, the password flag and the
  session version, so a socket kept the identity frozen at handshake time and went on
  authorizing `SUBSCRIBE_CLASS` / `UPDATE_RATING` from it. The HTTP guard already ended the
  session on a role mismatch; the socket now does the same.
- **A re-linked teacher kept the account-administration capability.** That gate runs in
  `preValidation` and resolves SLC/MED from the token's `teacherId`; the session guard only
  401'd on a role mismatch and refreshed `teacherId` in place. A `teacherId` mismatch now
  ends the session as well, so the handlers and the gate always agree on one identity.
- **A pupil account linked to an SLC/MED teacher row was school leadership.** The
  leadership branch ran before the pupil rejection in `getGlobalAccess`/`getClassAccess`,
  so such a row received school-wide reads, ratings, conference rights and credential
  minting. `isHeadmasterUser()` now fails closed on `role === 'pupil'`.
- **A refused logout was reported as success.** `logout()` discarded the response, so the
  protective "keep the user signed in" path never ran for the 503 a restore returns (or the
  429 the limiter returns) and the still-valid cookie signed the same account back in on
  reload. A deactivated account also never ended the SPA session: neither the WebSocket
  close reason (`account deactivated`) nor the HTTP `ACCOUNT_DEACTIVATED` code was handled.
- **Logging out of "Ansehen als" revoked the observed teacher's session.** The view-as token
  carries the target's `id`, and `/logout` revoked every presented token, so a headmaster
  closing the read-only view signed that teacher out of every device. View-as tokens are now
  skipped and the parked viewer token is revoked instead; login clears a stale backup cookie.
- **The live-sync contract guards did not scan every producer.** The sibling test listed
  five producer files by hand (`routes/pupils.ts` missing, six broadcasts) and the doc
  contract read only `ws/live-sync.ts` plus `routes/*.ts` (`lib/timeout-sweeper.ts`
  missing). Both now discover producers by scanning the server tree for
  `broadcastToClass(`, so a new event cannot be added outside the invariant.
- **Smaller correctness fixes.** A roster write could place a pupil in class `999`
  (`LW`), where it disappears from every roster while keeping its card and time-out rows.
  The card/time-out/behaviour-action UUID checks accepted 36 hyphens, which PostgreSQL
  rejected with a 500 instead of a 400. `/api/timetable/current` parsed `day`/`period` with
  `Number.parseInt`, so `day=6` reported `isSchoolHours: true` and an oversized value
  reached an integer column. The login password schema allowed 256 characters although
  bcrypt truncates at 72 bytes. The WebUntis outbox and the weekly digest ignored the
  restore gate and committed rows into a database being replaced.
- **Visibility.** Boot now warns when `SUBMISSION_DEADLINE` is already in the past, because
  every rating route fails closed after it and the shipped default is the 2026 semester
  date: a deployment that never overrides it loses grading with no signal beyond a toast.
- **A Time-Out recorded outside the bell schedule was "current" for ever.** Such an incident
  has no `expires_at` on purpose (no lesson end can release it), but both read paths
  (`GET /api/timeouts/active` and the Alle-Klassen overview) treated a missing expiry as
  "still in the room" without any age check, so a pupil recorded at 17:10 stayed on the
  board every following day until somebody remembered to release them. A null-expiry
  incident is now current only for the rest of its own local calendar day
  ([`lib/timeout-activity.ts`](../server/src/lib/timeout-activity.ts), mirrored by
  `date_trunc('day', NOW())` in the SQL). The row itself stays `status = 'active'`: clearing
  it is a human decision on the official record, and the sweeper deliberately does not
  invent a `TIME_OUT_AUTO_RESOLVED` for a release nobody observed.
- **The 3/6/9 escalation was counted pupil-wide but displayed per class.** `POST
  /api/timeouts`, the escalation mail and the `timeout_escalations` key
  `(pupil_id, milestone_count)` are all pupil-wide, while `GET /api/timeouts/escalations`
  grouped by `pupils × class`. A pupil with 2 Time-Outs in 2A and 1 in 2B therefore
  triggered the milestone-3 mail while the leadership dashboard showed nothing pending; once
  both classes individually reached 3, one milestone produced two "pending" rows that share
  a single acknowledge key. The overview now groups pupil-wide and shows the pupil's current
  class for context, and its history reads are bounded to the candidate pupils instead of
  loading the whole school's incident table.

Behaviour left unchanged deliberately, because it is a product decision rather than a
defect:

- **A submitted ballot can be re-submitted.** `/submit` upserts without an `isSubmitted`
  predicate and the grid offers "Erneut einreichen", while `/status` and `/batch-items`
  refuse a submitted ballot. Re-submission is therefore last-writer-wins on an official
  rank, with a second `PUPIL_RANKING_SUBMITTED` audit row. If the rank should be immutable
  until `/reopen`, the upsert needs `setWhere: eq(evaluations.isSubmitted, false)` and the
  button has to go; that changes a workflow and needs the school's decision.
- **A leadership account cannot rate in the grid without an assigned subject.** The grid no
  longer invents `D` for it. A leader who genuinely needs to rate a class they do not teach
  needs a subject picker fed by the class's subjects, which the roster endpoint does not
  deliver yet.
- **`STATISTICS_SHOW_FOREIGN_COMMENTS` blanks evaluation comments but not behaviour-card
  notes.** Whether a colleague's card note is part of the shared professional record is a
  school decision.
- **The login limiter is per username+IP, not per IP.** `@fastify/rate-limit` applies the
  route-level bucket *instead of* the global one, so one address can spray many usernames;
  the in-memory per-username lockout is the only aggregate bound. A second per-IP bucket is
  the fix if password spraying becomes a concern. **Updated 2026-12-09:** a per-IP failure
  lockout now bounds spraying across usernames (see the 2026-12-09 pass below); the
  rate-limit bucket itself remains per username+IP.

## 2026-12-09 critical review pass

Full re-review of `main` after the 2026-11-30 pass, covering the server write paths, the
client live-sync/rank display, the new Android app and demo harness (HEAD), and the
backup/deploy scripts. The previously-fixed classes were re-verified clean first (no
body-trusted identity, no `eq(col, null)`, no Node-side `version + 1`, no server `'D'`
fallbacks, WS type symmetry exact, subject alias tables identical). Fixed in this pass:

- **Archived pupils accepted new official writes.** `findPupilInClass()` selected
  `isArchived` but never rejected it, so cards, time-outs, ratings, conference
  confirmations and behaviour actions could be filed on pupils who are invisible on every
  roster (and cannot be unarchived) while still counting in pupil-wide aggregates and
  notifications. The lookup now rejects archived pupils by default; correction paths that
  must keep working on already-filed records (card-note edit, time-out delete) pass
  `{ allowArchived: true }` explicitly. Conference confirm (not unconfirm) rejects them too.
- **A pupil-role account linked to a teacher row kept KV/issuer privileges.** The
  2026-11-30 pupil fail-closed covered leadership, but `getClassAccess` still derived
  `isKv`/`teaches` before the pupil return, and the card/time-out issuer shortcuts had no
  role check. The pupil refusal now runs before any derivation, and issuer checks fail
  closed on `role === 'pupil'`.
- **Audit gaps on official-record writes.** `/evaluations/status` upserted with no audit
  row (including post-deadline comment edits on submitted ballots); it now writes an
  `EVALUATION_STATUS_UPDATED` row in the same transaction when the ballot changes or a
  submitted row is touched (field names only, never values). `/submit` recorded the raw
  request rank instead of the stored one. Bulk conference confirmation recorded only a
  count; it now includes the per-pupil decisions. Temporary-password issuance,
  request-reset and WebUntis outbox retry now write audit rows in-transaction.
- **WebUntis outbox retry processed other users' entries.** The retry route requeued only
  the caller's failed rows, then processed the whole school queue under each row owner's
  account. Processing is now scoped to the caller on that path (the background worker
  remains school-wide by design). The timetable range was unbounded; reversed or
  over-31-day ranges are now refused before reaching WebUntis.
- **Password spraying across usernames was unbounded.** The login limiter is per
  username+IP and the lockout per username, so one address could try one password against
  every account. A per-IP failure counter (same 15-minute window, correct-password bypass,
  cleared by any success from that IP so a shared school NAT is not punished) now bounds
  aggregate guessing. Pinned in `auth.login.test.ts`.
- **Submitted rank could differ from the displayed selection.** `handleSubmitPupil`
  preferred the calculated rank for core subjects but the manual proposal for non-core
  ones, and never re-synced the QuickGrade selection after submitting. One precedence now
  applies everywhere (invariant E13: calculated rank wins, proposal fills unrated
  subjects), and the selection syncs to the stored rank after a successful submit. The
  grid's submitted check also used first-match semantics while the folder tabs used
  `.some()`; both now agree, and alias-duplicate evaluations resolve newest-wins through
  one shared `evaluationForSubject()` helper (also used by the KEL/teacher reports, whose
  fallback subject lists now dedupe alias spellings instead of rendering `SD` and `D`
  sections twice; Schulalltag's pupil tile votes once per canonical subject).
- **WebSocket revocation handling.** `CLASS_ACCESS_REVOKED` frames now carry `classId`;
  the client drops that room's `canRate`, reloads the class (surfacing the 403 state)
  instead of leaving a stale writable grid, and acts on `ACCOUNT_DEACTIVATED` ERROR codes
  directly instead of only via the following close reason. The live-sync patcher no longer
  fabricates an evaluation shell (`subjectCode || 'D'`, teacher `0`) for malformed rating
  frames — it reloads authoritatively — and no longer mutates the previous state tree.
- **Client session edges.** Boot-time `/auth/me` failures other than 401 no longer look
  like a plain logged-out screen (retryable alert instead); a 401 from logout no longer
  double-signals after the session-expired handler has already signed the user out; the
  time-out escalation badge clears when the session is no longer leadership. The client
  leadership predicate now mirrors the server exactly (admin role or linked SLC/MED
  teacher row, pupil fail-closed) instead of trusting the username.
- **Secrets in backup script argv.** `pg_dump`/`psql`/`pg_restore` received the full
  `DATABASE_URL` (password included) in argv, readable via `/proc/<pid>/cmdline` by local
  users, and the restore drill passed `-pass pass:<passphrase>` to openssl — the exact
  pattern the encrypt side already forbids. Both scripts now pass passwordless conninfo
  plus `PGPASSWORD` via the environment, and openssl via `env:`. `backup_m365.py` also
  sets `umask 077` before writing dumps instead of chmodding afterwards. The unauthenticated
  AES-CBC layer itself is unchanged (see Known limitations).
- **Android biometric fallback.** The unlock prompt allowed `DEVICE_CREDENTIAL`, so a
  shared device PIN could unlock the stored password despite the Keystore key requiring
  strong biometry. The prompt is now `BIOMETRIC_STRONG` only, matching the documented
  `biometryCurrentSet` equivalence.
- **Demo harness footguns.** `client/dist-demo/` is now gitignored (a full fake-data MED
  app could otherwise be committed), and the demo's `/ws` proxy targets a dedicated stub
  port (3100) whose stub now answers `SYNCED`/`RATING_ACK` — previously it shared port
  3000 with any real dev server, so demo frames (soft locks, rating attempts) could reach
  a real database. Verified: no demo code reaches the production bundle (the prod entry
  never imports `src/demo/*`), and the Android demo account contacts no server.
- **Production npm advisories had re-accumulated.** `npm audit --omit=dev` was no longer
  clean (fastify, ws, fast-jwt, fast-uri, glob/minimatch). Lockfile-only patch updates
  within the declared ranges (including `@fastify/static` for the glob fix) restore a
  clean production audit; remaining advisories are dev-only (test-runner and
  drizzle-kit build-tool chains) and need breaking majors, so they are left documented
  rather than forced.
- **Housekeeping.** Deleted an untracked stray file (`-w`, an accidentally redirected
  build chunk) from the repo root; corrected the stale `expectedVersion: 1` exception
  note in `docs/history/invariants-history.md` (the literals are gone; both branches use
  `itemVersionForSubject`). `GET /api/timeouts/class/:classId` gained a `LIMIT 1000`
  (newest first) instead of returning the class's entire incident history unbounded.

Verified unchanged and still owner decisions, not defects: `/submit` re-submission stays
last-writer-wins until `/reopen`; `STATISTICS_SHOW_FOREIGN_COMMENTS` does not blank
behaviour-card notes; `STATISTICS_SCHOOL_WIDE` / `BEHAVIOUR_SCHOOL_WIDE` default on;
no conference quorum; plain HTTP on port 3000 during the HTTPS transition (the Android
app's explicit-HTTP DDNS allowance is the same transition, with a warning); headmaster
non-admin accounts still cannot manage pupils (`canManagePupils` is admin-or-KV as
documented at the top of this file, while two handler messages say "Schulleitung oder
Klassenvorstand" — aligning those messages or the gate needs the owner's decision);
unauthenticated AES-CBC at rest for backup payloads; the Android session cookie remains
in plaintext preferences (mitigated by `allowBackup=false` and extraction rules, but not
encrypted like the stored password).

## Known limitations

- **HTTP port 3000 during transition.** TLS is available through Caddy on port 443
  (see [`docs/HTTPS.md`](HTTPS.md)), but the app still listens on port 3000 so
  existing bookmarks keep working. The session cookie therefore remains non-Secure
  until the cut-over: bind the app to `127.0.0.1`, set `COOKIE_SECURE=true`, and use
  HTTPS only. While `COOKIE_SECURE` is false the server logs a boot warning
  (`insecureConfigWarnings` in `server/src/config.ts`).
- ~~**No automated backup schedule.**~~ Resolved: hourly encrypted `pg_dump` to Google
  Drive with tiered retention, `cryptcheck` verification, a restore script, and a weekly
  unattended restore drill. See [`docs/BACKUP.md`](BACKUP.md). (A stale note here claimed
  `README.md` §8 referenced `python scratch/create_backup.py`; checked on 2026-10-12, no
  such reference exists.)
- ~~**Restore is not implemented.**~~ Resolved: `restore-from-gdrive.sh` restores into a
  scratch database by default and refuses to overwrite the live database without
  `--force`.
- **Remaining npm advisories.** Production dependencies audit clean again after the
  2026-12-09 lockfile refresh (`npm audit --omit=dev` → no vulnerabilities). The remaining
  advisories are dev-only: `esbuild` via `drizzle-kit` at build time, and the vitest
  test-runner chain (`@vitest/mocker`, `tinypool`), whose fixes require breaking major
  upgrades. Revisit when those majors are adopted deliberately.
- **`docs/archive/PLAN.md` describes the old stack** (React 18 / Fastify 4 / Node 20, shared
  default passwords). It is archived history; do not treat it as current guidance.
- **CI workflow.** `.github/workflows/ci.yml` runs workspace typechecks, server/client tests,
  the PostgreSQL integration suite against a fresh restricted test database, Python SSH
  security tests, and the production build. Local PostgreSQL tests require the explicit
  `TEST_DATABASE_URL`; a local opt-out does not count as integration-test evidence.
- ~~**Backup caveat: one destination.**~~ Resolved: A 3-2-1 backup architecture is now enforced:
  1. Primary cloud destination: 10-minute daytime backups with AES-256-CBC encryption to Microsoft 365 OneDrive (`scripts/backup_m365.py`, triggered by `smile-m365-backup.timer`).
  2. Independent off-host copy: Asymmetric 4096-bit RSA public key encryption (`scripts/backup_independent.py`, triggered by `smile-independent-backup.timer`). The private key is stored exclusively off-host on the Proxmox host (`/etc/smile-security/independent_backup_private.key`, mode 0600) and never touches LXC 115. A total compromise of LXC 115 cannot decrypt historical independent copies. Synced daily to Proxmox host storage (`/var/backups/smile-independent/`).
  3. Automated restore drill: Weekly scheduled restore verification into an isolated scratch database (`scripts/restore_drill.py`, triggered by `smile-restore-drill.timer`). Verifies table counts against live data, verifies pupil count (>= 100), proves 0 data loss, writes status receipt, and cleanly drops the isolated database without touching live data.
- **Shared start password for new accounts (accepted risk, decided 2026-10-13).** Every
  account created by `npm run seed` starts with the one operator-supplied
  `INITIAL_USER_PASSWORD` (minimum 12 characters; `smile2026` is banned) and is flagged
  `must_change_password`. Per-account random seed passwords were considered and not adopted.
  Until an account logs in once, anyone who knows the start password can sign in as that
  account. Mitigations:
  - Forced change at first login: writes are refused until the password is changed.
  - 14-day expiry: a start password not changed within 14 days is refused at login (403)
    until an administrator resets the account.
  - Login lockout: 5 failed logins within 15 minutes lock that username for 15 minutes.
    The lockout is in memory and resets on restart.
  - The Konten panel's administrator reset (`POST /api/auth/admin/temporary-password`)
    generates a fresh random one-time credential (`server/src/lib/temporary-credential.ts`),
    revokes prior sessions and forces a change before the account can mutate data. The value
    is shown once in the reset response, never logged, and not copied to the clipboard, so
    the administrator hands it over out of band.
  Residual risk: the shared start password stays valid until each account has logged in once
  (within the 14-day window).

### Open owner decisions

These are not code defects; each needs a decision from the school's owner before it can be
implemented honestly.

- **Conference quorum.** A rank can still be confirmed when most teachers have not voted.
  Whether that requires a quorum is school policy: if a teacher is ill, does that block the
  conference? Current behaviour is unchanged — confirmation is an administrative act, and
  the screen now states plainly how much input there was.
- **MED holding two logins.** MED gets school-wide authority through the headmaster
  short-name rule, and `users.role` is a single value, so MED cannot be both teacher and
  admin in one account. Whether the teacher login and the admin login should be merged
  into one identity changes what each sees, so it was left alone.

---

## Test coverage

The root `npm test` command runs the server and client workspaces (with `PORT` set). Pass counts
are not recorded in documentation; read them from the runner output. `server/src/docs/contract.test.ts`
fails if any document hand-types a total.

Run it as `npm test` from the repository root. There is no root vitest config, so invoking
`npx vitest` directly at the root collects both workspaces under the server's environment and
produces spurious failures — the workspace scripts are the only supported entry point. `python -m unittest discover -s scripts/test -p "test_*.py"` ran 2 SSH security tests.
Workspace typechecks and the production build also passed in that run.

A local run must either set `TEST_DATABASE_URL` (a throwaway, loopback, empty `smile_db_test`
with a restricted role) or set `SKIP_POSTGRES_INTEGRATION=true` explicitly. The guard rejects the
skipped run as evidence: the integration suite fails loudly rather than silently reporting green.

The 27 skipped tests are guarded PostgreSQL behavioral cases (including writes, session revocation,
and cleanup isolation). They were not run locally: Docker is unavailable, and the ignored scratch
database was intentionally not used. The CI workflow provisions a fresh restricted test database;
its zero-skip run remains the required proof for those cases. A local opt-out is not integration
evidence.

### Remaining verification limits

- Conference vote/co-teaching semantics, lock scope, rank aggregation, comment ownership, and
  post-deadline comment policy are product-gated in [`bugfix.md`](archive/bugfix.md); no outcome is
  inferred here.
- The administrator actor strategy is now implemented (placeholder `teachers` row per admin
  account, `active: false`, reserved id range), but **the production preflight has not been
  run** — nobody has executed [`PREFLIGHT-admin-actor.sql`](PREFLIGHT-admin-actor.sql) against
  the live database. Until its output is known, it is unknown whether any row already carries
  the `teacher_id = 0` sentinel. Migration `0002` refuses to run if the reserved id range is
  occupied, but the data question needs a human answer.
- The nullable `votes_yes`/`votes_no`/`total_voters` columns on `final_ranks` are left in
  place for reversibility. No code reads them, but a deployment still running older code
  would. Drop them once no deployment does.
- Every newly seeded teacher shares the operator-supplied `INITIAL_USER_PASSWORD` (each is
  flagged `mustChangePassword`). This is the only shared-password path left. It is an accepted
  risk with the 14-day expiry and login lockout described in Known limitations. The
  administrator reset issues a fresh random one-time credential per handover.
- A conflict with no current version to reconcile (the item row disappeared, or no evaluation
  survived) now triggers an authoritative class reload on both the WebSocket and HTTP paths instead
  of leaving a stale cell on screen. The behaviour is unit-tested, but the resulting database state
  behind those paths is only exercised by the PostgreSQL suite.
- WebSocket sessions are rechecked before inbound actions and class broadcasts, but the database
  check and socket send are not held under a shared revocation lock. The cross-worker reset race
  still requires a concurrency test and an ordered revocation fence before claiming atomic delivery.
- Operator tasks (credential rotation, verified restore/archive relocation, TLS rollout, and live
  data preflight) were not performed.
