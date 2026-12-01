-- Rollback manual da migracao 0035. Executar somente se nenhuma atividade precisar ser preservada,
-- ou apos exportar: COPY commercial_activity TO '...' (CSV).
DROP TABLE IF EXISTS "commercial_activity";
