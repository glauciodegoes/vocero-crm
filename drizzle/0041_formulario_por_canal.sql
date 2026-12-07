-- Permite uma conversa de formulário separada sem alterar conversas existentes de outros canais.
DROP INDEX IF EXISTS "conversation_org_contact_real_uq";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversation_org_contact_channel_real_uq"
  ON "conversation" USING btree ("organization_id", "contact_id", "channel")
  WHERE "is_test" = false;
