-- Targeted B-tree and partial indexes for hot-path timetable, timeout history,
-- and yellow-card alert queries.
CREATE INDEX IF NOT EXISTS "timetable_lessons_class_day_period_idx"
  ON "timetable_lessons" ("class_id", "day_of_week", "period");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "timeout_incidents_recorded_sent_idx"
  ON "timeout_incidents" ("recorded_at" DESC, "sent_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "timeout_incidents_sent_at_idx"
  ON "timeout_incidents" ("sent_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "behavior_cards_active_type_created_idx"
  ON "behavior_cards" ("card_type", "created_at")
  WHERE revoked_at IS NULL;
