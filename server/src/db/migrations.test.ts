import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Schema must be owned by the committed migrations, and only by them.
 *
 * Why this file exists: `POST /api/pupils` allocates ids with `nextval('pupil_id_seq')`,
 * but that sequence was declared in schema.ts and never created by any migration — only
 * present on databases where somebody had once run `drizzle-kit push`. Meanwhile
 * `pupil_behavior_actions` was created by hand-written DDL inside `runMigrations()`,
 * *after* the Drizzle migrator had run. Because the PostgreSQL integration suite builds
 * its schema by calling `runMigrations()`, that out-of-band DDL hid the missing sequence
 * from CI: the suite went green against a schema the migrations could not reproduce.
 *
 * These are structural assertions over the migration files, not behaviour tests. They
 * cannot prove a migration executes; they prove the far more common failure — that an
 * object the runtime depends on is absent from migration history — cannot come back
 * unnoticed. `db:generate` and the integration suite cover the rest.
 */

// Same anchor db/index.ts uses to locate the migration folder, so the test cannot
// drift away from where the application actually looks.
const here = import.meta.dirname;
const drizzleDir = path.resolve(here, '../../drizzle');
const serverRoot = path.resolve(here, '../..');
const schemaPath = path.join(serverRoot, 'src', 'db', 'schema.ts');

const migrationSql = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql'))
  .map((f) => readFileSync(path.join(drizzleDir, f), 'utf-8'))
  .join('\n');

const schemaSource = readFileSync(schemaPath, 'utf-8');

/** `pgTable('name', ...)` / `pgSequence('name', ...)` as declared in schema.ts. */
function declaredObjects(kind: 'pgTable' | 'pgSequence'): string[] {
  return [...schemaSource.matchAll(new RegExp(`${kind}\\(\\s*'([a-z0-9_]+)'`, 'g'))].map((m) => m[1]!);
}

const declaredTables = declaredObjects('pgTable');
const declaredSequences = declaredObjects('pgSequence');

describe('schema is owned by the committed migrations', () => {
  it('finds the schema and the migration folder (guard against a silent no-op)', () => {
    expect(declaredTables.length).toBeGreaterThan(10);
    expect(declaredSequences.length).toBeGreaterThan(0);
    expect(migrationSql.length).toBeGreaterThan(0);
  });

  it.each(declaredTables)('migration history creates table %s', (table) => {
    const created = new RegExp(`CREATE\\s+TABLE\\s+(IF\\s+NOT\\s+EXISTS\\s+)?"?${table}"?\\b`, 'i');
    expect(created.test(migrationSql)).toBe(true);
  });

  it.each(declaredSequences)('migration history creates sequence %s', (sequence) => {
    const created = new RegExp(`CREATE\\s+SEQUENCE\\s+(IF\\s+NOT\\s+EXISTS\\s+)?"?${sequence}"?\\b`, 'i');
    expect(created.test(migrationSql)).toBe(true);
  });

  it('runMigrations() issues no DDL of its own', () => {
    const dbIndex = readFileSync(path.join(serverRoot, 'src', 'db', 'index.ts'), 'utf-8');
    // Slice the function body out of the module: hand-written schema statements here are
    // invisible to drizzle-kit and outside the migration history.
    const start = dbIndex.indexOf('export async function runMigrations');
    expect(start).toBeGreaterThan(-1);
    const body = dbIndex.slice(start, dbIndex.indexOf('\n}', start));
    expect(body).not.toMatch(/CREATE\s+(TABLE|SEQUENCE|INDEX|ALTER)/i);
  });

  it('every migration journal entry points at a file that exists', () => {
    const journal = JSON.parse(readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf-8'));
    expect(Array.isArray(journal.entries)).toBe(true);
    expect(journal.entries.length).toBeGreaterThan(0);
    for (const entry of journal.entries) {
      expect(readdirSync(drizzleDir)).toContain(`${entry.tag}.sql`);
    }
  });

  it('migration history creates the Lernwerkstatt room row (id 999)', () => {
    // The Time-Out broadcasts and the duty lookup assume school_classes 999 exists,
    // but no seed or import ever created it. Without a migration owning this row, a
    // fresh database answers every room-999 subscribe with 'Klasse nicht gefunden'.
    expect(migrationSql).toMatch(/school_classes[\s\S]*999[\s\S]*'LW'/i);
  });

  it('migration history creates class_round_locks with unique (round_id, class_id)', () => {
    expect(migrationSql).toMatch(/CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?"?class_round_locks"?/i);
    expect(migrationSql).toMatch(/UNIQUE\s*\(\s*round_id\s*,\s*class_id\s*\)/i);
  });

  it('migration history adds users.password_issued_at as NOT NULL with a default', () => {
    // The start-password expiry at login reads this column; existing rows get now().
    expect(migrationSql).toMatch(
      /ALTER\s+TABLE\s+users\s+ADD\s+COLUMN\s+(IF\s+NOT\s+EXISTS\s+)?password_issued_at\s+TIMESTAMP[^;]*DEFAULT\s+now\(\)\s+NOT\s+NULL/i,
    );
    expect(schemaSource).toMatch(/passwordIssuedAt: timestamp\('password_issued_at'\)\.defaultNow\(\)\.notNull\(\)/);
  });

  it('pgTable extraConfig callbacks use array syntax instead of deprecated object syntax', () => {
    const deprecatedObjectCallback = /\},\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*(?:\(\s*\{|\{\s*return\s*\{)/;
    expect(schemaSource).not.toMatch(deprecatedObjectCallback);
    const arrayCallbacks = [...schemaSource.matchAll(/\},\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\[/g)];
    expect(arrayCallbacks.length).toBeGreaterThan(0);
  });

  it('migration history creates composite indexes for statistics date-range queries', () => {
    expect(migrationSql).toMatch(
      /CREATE\s+INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"?behavior_cards_class_created_idx"?\s+ON\s+"?behavior_cards"?\s*\(\s*"?class_id"?\s*,\s*"?created_at"?\s*\)/i,
    );
    expect(migrationSql).toMatch(
      /CREATE\s+INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"?timeout_incidents_class_sent_idx"?\s+ON\s+"?timeout_incidents"?\s*\(\s*"?class_id"?\s*,\s*"?sent_at"?\s*\)/i,
    );
    expect(schemaSource).toContain("index('behavior_cards_class_created_idx').on(t.classId, t.createdAt)");
    expect(schemaSource).toContain("index('timeout_incidents_class_sent_idx').on(t.classId, t.sentAt)");
  });

  it('every behavior-tag index in the migration is also declared in schema.ts', () => {
    // schema.ts is the documented source of truth. An index that exists only in SQL drifts
    // silently: the next `drizzle-kit generate` would want to drop it.
    for (const [indexName, table] of [
      ['behavior_cards_tag_idx', 'behavior_cards'],
      ['timeout_incidents_tag_idx', 'timeout_incidents'],
      ['pupil_behavior_actions_tag_idx', 'pupil_behavior_actions'],
    ] as const) {
      expect(migrationSql, indexName).toMatch(
        new RegExp(
          `CREATE\\s+INDEX\\s+(IF\\s+NOT\\s+EXISTS\\s+)?"?${indexName}"?\\s+ON\\s+"?${table}"?[\\s\\S]{0,80}?\\("?tag_id"?\\)`,
          'i',
        ),
      );
      expect(schemaSource, indexName).toContain(`index('${indexName}').on(t.tagId)`);
    }
  });

  it('migration history and schema.ts both declare the four hot-path indexes', () => {
    expect(migrationSql).toMatch(
      /CREATE\s+INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"?timetable_lessons_class_day_period_idx"?\s+ON\s+"?timetable_lessons"?\s*\(\s*"?class_id"?\s*,\s*"?day_of_week"?\s*,\s*"?period"?\s*\)/i,
    );
    expect(migrationSql).toMatch(
      /CREATE\s+INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"?timeout_incidents_recorded_sent_idx"?\s+ON\s+"?timeout_incidents"?\s*\(\s*"?recorded_at"?\s+DESC\s*,\s*"?sent_at"?\s+DESC\s*\)/i,
    );
    expect(migrationSql).toMatch(
      /CREATE\s+INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"?timeout_incidents_sent_at_idx"?\s+ON\s+"?timeout_incidents"?\s*\(\s*"?sent_at"?\s*\)/i,
    );
    expect(migrationSql).toMatch(
      /CREATE\s+INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"?behavior_cards_active_type_created_idx"?\s+ON\s+"?behavior_cards"?\s*\(\s*"?card_type"?\s*,\s*"?created_at"?\s*\)\s+WHERE\s+revoked_at\s+IS\s+NULL/i,
    );

    expect(schemaSource).toMatch(
      /index\('timetable_lessons_class_day_period_idx'\)\.on\(\s*t\.classId,\s*t\.dayOfWeek,\s*t\.period,?\s*\)/,
    );
    expect(schemaSource).toMatch(
      /index\('timeout_incidents_recorded_sent_idx'\)\.on\(\s*t\.recordedAt\.desc\(\),\s*t\.sentAt\.desc\(\),?\s*\)/,
    );
    expect(schemaSource).toContain("index('timeout_incidents_sent_at_idx').on(t.sentAt)");
    expect(schemaSource).toMatch(
      /index\('behavior_cards_active_type_created_idx'\)\s*\.on\(\s*t\.cardType,\s*t\.createdAt,?\s*\)\s*\.where\(sql`revoked_at IS NULL`\)/,
    );
  });

  it('migration history adds arrived_at and checked_in_by to timeout_incidents', () => {
    expect(migrationSql).toMatch(
      /ALTER\s+TABLE\s+"?timeout_incidents"?\s+ADD\s+COLUMN\s+(IF\s+NOT\s+EXISTS\s+)?"?arrived_at"?\s+TIMESTAMP/i,
    );
    expect(migrationSql).toMatch(
      /ALTER\s+TABLE\s+"?timeout_incidents"?\s+ADD\s+COLUMN\s+(IF\s+NOT\s+EXISTS\s+)?"?checked_in_by"?\s+INTEGER/i,
    );
    expect(schemaSource).toContain("arrivedAt: timestamp('arrived_at')");
    expect(schemaSource).toContain("checkedInBy: integer('checked_in_by')");
  });

  it('migration history adds webuntis_auto_sync_cards to users', () => {
    expect(migrationSql).toMatch(
      /ALTER\s+TABLE\s+"?users"?\s+ADD\s+COLUMN\s+(IF\s+NOT\s+EXISTS\s+)?"?webuntis_auto_sync_cards"?\s+BOOLEAN/i,
    );
    expect(schemaSource).toContain("webuntisAutoSyncCards: boolean('webuntis_auto_sync_cards')");
  });

  it('migration history and schema.ts both declare timeout_incidents_red_card_id_idx', () => {
    expect(migrationSql).toMatch(
      /CREATE\s+INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"?timeout_incidents_red_card_id_idx"?\s+ON\s+"?timeout_incidents"?\s*\(\s*"?red_card_id"?\s*\)\s+WHERE\s+red_card_id\s+IS\s+NOT\s+NULL/i,
    );
    expect(schemaSource).toMatch(
      /index\('timeout_incidents_red_card_id_idx'\)\s*\.on\(\s*t\.redCardId,?\s*\)\s*\.where\(sql`red_card_id IS NOT NULL`\)/,
    );
  });

  it('migration history adds request_hash to idempotency_keys', () => {
    expect(migrationSql).toMatch(
      /ALTER\s+TABLE\s+"?idempotency_keys"?\s+ADD\s+COLUMN\s+(IF\s+NOT\s+EXISTS\s+)?"?request_hash"?\s+TEXT/i,
    );
    expect(schemaSource).toContain("requestHash: text('request_hash')");
  });

  it('migration history and schema.ts both declare webuntis_sync_outbox_active_user_created_idx', () => {
    expect(migrationSql).toMatch(
      /CREATE\s+INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"?webuntis_sync_outbox_active_user_created_idx"?\s+ON\s+"?webuntis_sync_outbox"?\s*\(\s*"?user_id"?\s*,\s*"?created_at"?\s+DESC\s*\)\s+WHERE\s+status\s+IN\s*\(\s*'pending'\s*,\s*'processing'\s*,\s*'failed'\s*\)/i,
    );
    expect(schemaSource).toMatch(
      /index\('webuntis_sync_outbox_active_user_created_idx'\)\s*\.on\(\s*t\.userId,\s*t\.createdAt\.desc\(\),?\s*\)\s*\.where\(sql`status IN \('pending', 'processing', 'failed'\)`\)/,
    );
  });
});