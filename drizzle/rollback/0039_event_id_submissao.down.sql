-- Rollback da 0039: remove índice, vínculo e colunas de event_id e commercial_cycle_id.
DROP INDEX IF EXISTS "lead_submission_org_event_uq";--> statement-breakpoint
ALTER TABLE "lead_submission" DROP CONSTRAINT IF EXISTS "lead_submission_commercial_cycle_id_fk";--> statement-breakpoint
ALTER TABLE "lead_submission" DROP COLUMN IF EXISTS "commercial_cycle_id";--> statement-breakpoint
ALTER TABLE "lead_submission" DROP COLUMN IF EXISTS "event_id";
