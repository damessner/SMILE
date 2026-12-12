ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'completed' NOT NULL;
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "parent_contacted_at" timestamp;
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "contact_channel" text;
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "contact_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "scheduled_for" timestamp;
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "completed_at" timestamp;
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "reopened_at" timestamp;
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "reopened_by" integer REFERENCES "teachers"("id");
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "reopen_reason" text;
--> statement-breakpoint
ALTER TABLE "timeout_escalations"
  ADD COLUMN IF NOT EXISTS "updated_at" timestamp DEFAULT now() NOT NULL;
--> statement-breakpoint
UPDATE "timeout_escalations"
  SET "completed_at" = "handled_at"
  WHERE "status" = 'completed' AND "completed_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "timeout_escalations_status_idx"
  ON "timeout_escalations" USING btree ("status");
