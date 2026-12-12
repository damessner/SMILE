ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "email" text;
--> statement-breakpoint
ALTER TABLE "password_resets"
  ADD COLUMN IF NOT EXISTS "token_hash" text;
--> statement-breakpoint
ALTER TABLE "password_resets"
  ADD COLUMN IF NOT EXISTS "expires_at" timestamp;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "password_resets_token_hash_idx"
  ON "password_resets" USING btree ("token_hash");
