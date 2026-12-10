CREATE TABLE IF NOT EXISTS "behavior_tags" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "target_type" text NOT NULL,
  "label" text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "behavior_tags_target_active_sort_idx"
  ON "behavior_tags" USING btree ("target_type", "is_active", "sort_order");
--> statement-breakpoint
ALTER TABLE "behavior_cards"
  ADD COLUMN IF NOT EXISTS "tag_id" uuid REFERENCES "behavior_tags"("id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "behavior_cards_tag_idx"
  ON "behavior_cards" USING btree ("tag_id");
--> statement-breakpoint
ALTER TABLE "timeout_incidents"
  ADD COLUMN IF NOT EXISTS "tag_id" uuid REFERENCES "behavior_tags"("id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "timeout_incidents_tag_idx"
  ON "timeout_incidents" USING btree ("tag_id");
--> statement-breakpoint
ALTER TABLE "pupil_behavior_actions"
  ADD COLUMN IF NOT EXISTS "tag_id" uuid REFERENCES "behavior_tags"("id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pupil_behavior_actions_tag_idx"
  ON "pupil_behavior_actions" USING btree ("tag_id");
--> statement-breakpoint
INSERT INTO "behavior_tags" ("id", "target_type", "label", "is_active", "sort_order") VALUES
  -- Green cards (Lob)
  ('a1000000-0000-4000-8000-000000000001', 'green', 'Vorbildliche Mitarbeit', true, 0),
  ('a1000000-0000-4000-8000-000000000002', 'green', 'Hilfsbereitschaft', true, 1),
  ('a1000000-0000-4000-8000-000000000003', 'green', 'Teamarbeit', true, 2),
  ('a1000000-0000-4000-8000-000000000004', 'green', 'Selbstständigkeit', true, 3),
  ('a1000000-0000-4000-8000-000000000005', 'green', 'Ordnung & Material', true, 4),
  ('a1000000-0000-4000-8000-000000000006', 'green', 'Toller Fortschritt', true, 5),
  -- Yellow cards (Ermahnung)
  ('a2000000-0000-4000-8000-000000000001', 'yellow', 'Unterrichtsstörung', true, 0),
  ('a2000000-0000-4000-8000-000000000002', 'yellow', 'Hausübung fehlt', true, 1),
  ('a2000000-0000-4000-8000-000000000003', 'yellow', 'Arbeitsmaterial fehlt', true, 2),
  ('a2000000-0000-4000-8000-000000000004', 'yellow', 'Unaufmerksamkeit', true, 3),
  ('a2000000-0000-4000-8000-000000000005', 'yellow', 'Regelverstoß', true, 4),
  ('a2000000-0000-4000-8000-000000000006', 'yellow', 'Unpünktlichkeit', true, 5),
  -- Red cards (Rangverlust)
  ('a3000000-0000-4000-8000-000000000001', 'red', 'Schwere Unterrichtsstörung', true, 0),
  ('a3000000-0000-4000-8000-000000000002', 'red', 'Respektloses Verhalten', true, 1),
  ('a3000000-0000-4000-8000-000000000003', 'red', 'Verbale / körperliche Gewalt', true, 2),
  ('a3000000-0000-4000-8000-000000000004', 'red', 'Arbeitsverweigerung', true, 3),
  ('a3000000-0000-4000-8000-000000000005', 'red', 'Sachbeschädigung', true, 4),
  ('a3000000-0000-4000-8000-000000000006', 'red', 'Sicherheitsverstoß', true, 5),
  -- Time-Out (Lernwerkstatt disziplinär)
  ('a4000000-0000-4000-8000-000000000001', 'timeout', 'Anhaltende Unterrichtsstörung', true, 0),
  ('a4000000-0000-4000-8000-000000000002', 'timeout', 'Arbeitsverweigerung', true, 1),
  ('a4000000-0000-4000-8000-000000000003', 'timeout', 'Konflikt in der Klasse', true, 2),
  ('a4000000-0000-4000-8000-000000000004', 'timeout', 'Störung der Mitschüler*innen', true, 3),
  -- Cool-Down (Lernwerkstatt Beruhigung)
  ('a5000000-0000-4000-8000-000000000001', 'cooldown', 'Emotionale Überforderung', true, 0),
  ('a5000000-0000-4000-8000-000000000002', 'cooldown', 'Kurze Auszeit zur Beruhigung', true, 1),
  ('a5000000-0000-4000-8000-000000000003', 'cooldown', 'Konflikt-Deeskalation', true, 2),
  ('a5000000-0000-4000-8000-000000000004', 'cooldown', 'Konzentrationspause', true, 3),
  -- Stage actions (Pädagogische Maßnahmen)
  ('a6000000-0000-4000-8000-000000000001', 'stage_action', 'Fördergespräch', true, 0),
  ('a6000000-0000-4000-8000-000000000002', 'stage_action', 'Elterngespräch', true, 1),
  ('a6000000-0000-4000-8000-000000000003', 'stage_action', 'Mitteilungsheft-Eintrag', true, 2),
  ('a6000000-0000-4000-8000-000000000004', 'stage_action', 'Verhaltensvereinbarung', true, 3),
  ('a6000000-0000-4000-8000-000000000005', 'stage_action', 'Lob / Auszeichnung', true, 4),
  ('a6000000-0000-4000-8000-000000000006', 'stage_action', 'Gespräch mit Schulleitung', true, 5)
ON CONFLICT ("id") DO NOTHING;
