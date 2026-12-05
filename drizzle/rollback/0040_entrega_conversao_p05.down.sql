-- Rollback da 0040: remove índice e colunas de entrega (custom_data, event_id, lease_until).
DROP INDEX IF EXISTS "conversion_event_org_event_id_uq";--> statement-breakpoint
ALTER TABLE "conversion_event" DROP COLUMN IF EXISTS "lease_until";--> statement-breakpoint
ALTER TABLE "conversion_event" DROP COLUMN IF EXISTS "event_id";--> statement-breakpoint
ALTER TABLE "conversion_event" DROP COLUMN IF EXISTS "custom_data";
