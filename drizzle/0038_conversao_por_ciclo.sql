-- 0038 — Conversão por oportunidade comercial: a deduplicação passa a ser por ciclo.
-- Escopo mínimo: apenas conversion_event. Filas anteriores (sem ciclo) mantêm a regra por conversa.
ALTER TABLE "conversion_event" ADD COLUMN IF NOT EXISTS "commercial_cycle_id" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "conversion_event" ADD CONSTRAINT "conversion_event_commercial_cycle_id_commercial_cycle_id_fk"
    FOREIGN KEY ("commercial_cycle_id") REFERENCES "public"."commercial_cycle"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DROP INDEX IF EXISTS "conversion_event_org_conv_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversion_event_org_conv_name_uq" ON "conversion_event" ("organization_id","conversation_id","event_name") WHERE "commercial_cycle_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversion_event_org_cycle_name_uq" ON "conversion_event" ("organization_id","commercial_cycle_id","event_name") WHERE "commercial_cycle_id" is not null;
