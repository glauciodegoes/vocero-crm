-- 0039 — P0.5: identificador do evento do navegador persistido na submissão do formulário.
-- Escopo mínimo: apenas lead_submission. Aditiva e reversível (ver rollback/0039_event_id_submissao.down.sql).
-- event_id é único por organização quando informado (deduplicação do evento, não da oportunidade).
ALTER TABLE "lead_submission" ADD COLUMN IF NOT EXISTS "event_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_submission_org_event_uq"
  ON "lead_submission" ("organization_id", "event_id") WHERE "event_id" IS NOT NULL;
