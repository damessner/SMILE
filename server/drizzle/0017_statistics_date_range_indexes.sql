-- Composite indexes to accelerate date-range filtered statistics queries.
CREATE INDEX IF NOT EXISTS "behavior_cards_class_created_idx"
  ON "behavior_cards" ("class_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "timeout_incidents_class_sent_idx"
  ON "timeout_incidents" ("class_id", "sent_at");
