/**
 * Suspensão temporária do Laboratório (interruptor de operação).
 * Enquanto `LAB_SUSPENSO` for "1", novas execuções são recusadas. A funcionalidade
 * continua no sistema; apenas não consome a cota compartilhada com a Sophia em produção.
 */
export function laboratorioSuspenso(env: Record<string, string | undefined> = process.env): boolean {
  return (env.LAB_SUSPENSO ?? "").trim() === "1";
}
