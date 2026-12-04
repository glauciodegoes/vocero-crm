-- Rollback da 0038: restaura a deduplicação por conversa. Execute somente se não houver eventos com ciclo que precisem ser preservados.
DROP INDEX IF EXISTS "conversion_event_org_cycle_name_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "conversion_event_org_conv_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "conversion_event_org_conv_name_uq" ON "conversion_event" ("organization_id","conversation_id","event_name");--> statement-breakpoint
ALTER TABLE "conversion_event" DROP COLUMN IF EXISTS "commercial_cycle_id";
