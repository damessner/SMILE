-- Partial index to accelerate weekly digest EXISTS lookups excluding timeout-linked red cards.
CREATE INDEX IF NOT EXISTS "timeout_incidents_red_card_id_idx"
  ON "timeout_incidents" ("red_card_id")
  WHERE red_card_id IS NOT NULL;
