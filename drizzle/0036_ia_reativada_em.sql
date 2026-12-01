-- Migracao aditiva: instante em que a IA foi reativada pelo visitante (sem alterar dados existentes).
ALTER TABLE "conversation" ADD COLUMN IF NOT EXISTS "ia_reativada_em" timestamp;
