/** Regras puras das proteções do webchat (testáveis sem banco). */

/** Intervalo mínimo entre duas mensagens do mesmo visitante. */
export const INTERVALO_MIN_MS = Number(process.env.WEBCHAT_MIN_INTERVAL_MS ?? 2000);

/** Cota diária de respostas da IA em todos os canais (abaixo do limite do OpenRouter gratuito). */
export const COTA_IA_DIA = Number(process.env.WEBCHAT_AI_DAILY_CAP ?? 40);

/** Retenção do histórico do webchat, em dias (configurável; revisão de privacidade pendente). */
export const RETENCAO_DIAS = Number(process.env.WEBCHAT_RETENTION_DAYS ?? 90);

export function intervaloSuficiente(ultimaEntrada: Date | null, agora: Date, minMs = INTERVALO_MIN_MS): boolean {
  if (!ultimaEntrada) return true;
  return agora.getTime() - ultimaEntrada.getTime() >= minMs;
}

export function cotaIAEsgotada(usadasHoje: number, cota = COTA_IA_DIA): boolean {
  return usadasHoje >= cota;
}

/** Data de corte: tudo anterior a ela sai do histórico do webchat. */
export function limiteRetencao(agora: Date, dias = RETENCAO_DIAS): Date {
  return new Date(agora.getTime() - dias * 24 * 60 * 60 * 1000);
}
