-- Partial composite index for active per-teacher outbox queries (polling, retry, clear)
-- so PostgreSQL reads only active rows instead of scanning lifetime done history.
CREATE INDEX IF NOT EXISTS "webuntis_sync_outbox_active_user_created_idx"
  ON "webuntis_sync_outbox" ("user_id", "created_at" DESC)
  WHERE status IN ('pending', 'processing', 'failed');
