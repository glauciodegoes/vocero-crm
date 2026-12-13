-- Rollback da 0042: remove a tabela de medição de uso de LLM (e seus índices/FKs).
-- Perde o histórico de custo registrado; nenhuma outra tabela é tocada.
DROP TABLE IF EXISTS "llm_usage";
