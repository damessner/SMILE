-- Track Lernwerkstatt arrival check-in and no-show outcome on timeout_incidents.
-- Both columns are nullable so existing active/resolved and retroactive rows remain valid.
ALTER TABLE "timeout_incidents"
  ADD COLUMN IF NOT EXISTS "arrived_at" timestamp;
--> statement-breakpoint
ALTER TABLE "timeout_incidents"
  ADD COLUMN IF NOT EXISTS "checked_in_by" integer REFERENCES "teachers"("id");
