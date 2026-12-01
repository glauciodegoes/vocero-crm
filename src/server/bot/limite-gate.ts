import type { LimiteProveedor } from "@/server/bot/llm-proxy";

/**
 * Freio do proxy de IA. Depois de um 429 que comprova cota esgotada (diária) ou
 * limite temporal (Retry-After), o CRM deixa de chamar o provedor até o instante
 * de renovação. Quem repete (o cerebro) recebe 429 local, sem custo nem chamada
 * ao provedor. Não substitui a decisão do handoff: só impede a repetição.
 */

export type BloqueioProveedor = {
  categoria: "cuota_diaria_agotada" | "limite_temporal";
  /** Epoch em milissegundos em que a chamada volta a ser permitida. */
  hastaMs: number;
};

/** Margem após a renovação, para não tentar exatamente no segundo do reset. */
const MARGEN_MS = 60_000;
/** Limite de sanidade para cabeçalhos de reset (dois dias). */
const MAX_RESET_MS = 2 * 24 * 60 * 60 * 1000;

/** Próxima meia-noite UTC (renovação diária da cota gratuita do OpenRouter). */
export function proximaMedianocheUtc(ahora: number): number {
  const d = new Date(ahora);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

/**
 * Decide o bloqueio a partir de uma resposta 429 já classificada. `resetHeader` é
 * X-RateLimit-Reset (epoch em ms), quando o provedor o informa e é coerente.
 */
export function bloqueioDesde(
  lim: LimiteProveedor,
  ahora: number,
  resetHeader: string | null = null
): BloqueioProveedor | null {
  if (lim.categoria === "no_es_limite") return null;
  if (lim.categoria === "limite_temporal") {
    return { categoria: "limite_temporal", hastaMs: ahora + lim.reintentarTrasSegundos * 1000 };
  }
  let hasta = proximaMedianocheUtc(ahora) + MARGEN_MS;
  const reset = resetHeader === null ? NaN : Number(resetHeader.trim());
  if (Number.isFinite(reset) && reset > ahora && reset - ahora <= MAX_RESET_MS) {
    hasta = reset + MARGEN_MS;
  }
  return { categoria: "cuota_diaria_agotada", hastaMs: hasta };
}

export function bloqueioVigente(b: BloqueioProveedor | null | undefined, ahora: number): boolean {
  return !!b && ahora < b.hastaMs;
}

/** Segundos restantes para o Retry-After de uma resposta bloqueada localmente. */
export function segundosHasta(b: BloqueioProveedor, ahora: number): number {
  return Math.max(1, Math.ceil((b.hastaMs - ahora) / 1000));
}

// Estado em memória do processo, por organização. Reinicia com o container: a
// primeira chamada depois de um deploy confirma o limite (uma chamada, não mais).
type Global = typeof globalThis & { __gd5BloqueiosProveedor?: Map<string, BloqueioProveedor> };
const g = globalThis as Global;
const mapa = (g.__gd5BloqueiosProveedor ??= new Map<string, BloqueioProveedor>());

export function bloqueioActivo(organizationId: string, ahora: number): BloqueioProveedor | null {
  const b = mapa.get(organizationId) ?? null;
  if (b && !bloqueioVigente(b, ahora)) {
    mapa.delete(organizationId);
    return null;
  }
  return b;
}

export function registrarBloqueo(organizationId: string, b: BloqueioProveedor | null): void {
  if (b) mapa.set(organizationId, b);
  else mapa.delete(organizationId);
}

/** Só para testes: zera o estado do freio entre casos. */
export function limparBloqueiosParaTestes(): void {
  mapa.clear();
}
