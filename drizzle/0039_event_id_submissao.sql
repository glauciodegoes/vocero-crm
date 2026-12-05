-- 0039 — P0.5: identificador do evento do navegador e oportunidade comercial na submissão do formulário.
-- Escopo mínimo: apenas lead_submission. Aditiva e reversível (ver rollback/0039_event_id_submissao.down.sql).
-- event_id é único por organização quando informado (deduplicação do evento, não da oportunidade).
ALTER TABLE "lead_submission" ADD COLUMN IF NOT EXISTS "event_id" text;--> statement-breakpoint
ALTER TABLE "lead_submission" ADD COLUMN IF NOT EXISTS "commercial_cycle_id" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lead_submission" ADD CONSTRAINT "lead_submission_commercial_cycle_id_fk"
    FOREIGN KEY ("commercial_cycle_id") REFERENCES "public"."commercial_cycle"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_submission_org_event_uq"
  ON "lead_submission" ("organization_id", "event_id") WHERE "event_id" IS NOT NULL;
