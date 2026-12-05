-- 0040 — P0.5: entrega confiável de conversões.
-- custom_data: valor original da conversão (ex.: Purchase com valor), gravado na linha para que o reenvio use o mesmo dado.
-- event_id: identificador estável da conversão (mesmo valor em retries, timeouts e recuperação); enviado ao Meta.
-- lease_until: claim de reenvio; linha pending com lease vencido é órfã e pode ser reclamada.
-- Aditiva. Linhas anteriores ficam com NULL: o reenvio NÃO inventa valor nem identificador para elas.
ALTER TABLE "conversion_event" ADD COLUMN IF NOT EXISTS "custom_data" jsonb;--> statement-breakpoint
ALTER TABLE "conversion_event" ADD COLUMN IF NOT EXISTS "event_id" text;--> statement-breakpoint
ALTER TABLE "conversion_event" ADD COLUMN IF NOT EXISTS "lease_until" timestamp;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversion_event_org_event_id_uq"
  ON "conversion_event" ("organization_id", "event_id") WHERE "event_id" IS NOT NULL;
