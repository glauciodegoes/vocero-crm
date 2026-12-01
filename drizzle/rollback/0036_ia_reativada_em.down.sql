-- Rollback da 0036: remove apenas a coluna criada por ela.
ALTER TABLE "conversation" DROP COLUMN IF EXISTS "ia_reativada_em";
