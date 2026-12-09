-- Targeted B-tree indexes for GET /api/statistics/overview lookups.
CREATE INDEX IF NOT EXISTS "pupils_class_archived_idx"
  ON "pupils" ("class_id", "is_archived");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "timeout_incidents_class_idx"
  ON "timeout_incidents" ("class_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "webuntis_sync_outbox_status_updated_idx"
  ON "webuntis_sync_outbox" ("status", "updated_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pupil_behavior_actions_pupil_action_date_created_idx"
  ON "pupil_behavior_actions" ("pupil_id", "action_date" DESC, "created_at" DESC);
