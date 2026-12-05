-- Rollback da 0039: remove o índice e a coluna de event_id (somente após confirmar que nada depende dela).
DROP INDEX IF EXISTS "lead_submission_org_event_uq";--> statement-breakpoint
ALTER TABLE "lead_submission" DROP COLUMN IF EXISTS "event_id";
