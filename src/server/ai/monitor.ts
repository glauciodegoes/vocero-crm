import { getAiCredentialSecret } from "@/server/ai/credentials";

/**
 * GD5 AI Monitor: consumo do provedor de IA da organização.
 * Fonte oficial primeiro (OpenRouter `/api/v1/key`), com cache no servidor.
 * Nunca gera chamada de IA só para atualizar contadores.
 */

export type NivelUso = "verde" | "amarelo" | "laranja" | "vermelho" | "esgotado" | "sem_limite";

/** Faixas aprovadas: verde <70%, amarelo 70–89%, laranja 90–99%, vermelho ≥100% (esgotado). */
export function classificarUso(usado: number, limite: number): { percentual: number; nivel: NivelUso } {
  if (!Number.isFinite(limite) || limite <= 0) return { percentual: 0, nivel: "sem_limite" };
  const percentual = Math.min(100, Math.round((usado / limite) * 100));
  if (usado >= limite) return { percentual: 100, nivel: "esgotado" };
  if (percentual >= 90) return { percentual, nivel: "laranja" };
  if (percentual >= 70) return { percentual, nivel: "amarelo" };
  return { percentual, nivel: "verde" };
}

export type MonitorIa = {
  provedor: string;
  modelo: string;
  fonte: "openrouter";
  periodo: "dia_utc";
  usado: number | null;
  limite: number | null;
  restante: number | null;
  percentual: number;
  nivel: NivelUso;
  atualizadoEm: string;
};

const CACHE_MS = 60_000;
const cache = new Map<string, { ate: number; dados: MonitorIa }>();

/** Extrai o contador do modelo gratuito da resposta de `/api/v1/key`. */
export function lerRespostaOpenRouter(json: unknown, modelo: string): Omit<MonitorIa, "provedor" | "fonte" | "periodo" | "atualizadoEm"> {
  const data = (json as { data?: Record<string, unknown> })?.data ?? {};
  const free = data.free_model_daily_requests as { used?: unknown; limit?: unknown; remaining?: unknown } | undefined;
  const usado = typeof free?.used === "number" ? free.used : null;
  const limite = typeof free?.limit === "number" ? free.limit : null;
  const restante = typeof free?.remaining === "number" ? free.remaining : null;
  if (usado === null || limite === null) {
    return { modelo, usado: null, limite: null, restante: null, percentual: 0, nivel: "sem_limite" };
  }
  return { modelo, usado, limite, restante, ...classificarUso(usado, limite) };
}

export async function lerMonitorIa(organizationId: string): Promise<MonitorIa | null> {
  const agora = Date.now();
  const emCache = cache.get(organizationId);
  if (emCache && emCache.ate > agora) return emCache.dados;

  const credencial = await getAiCredentialSecret(organizationId);
  if (!credencial || credencial.provider !== "openrouter" || credencial.status !== "active") return null;

  const res = await fetch("https://openrouter.ai/api/v1/key", {
    headers: { Authorization: `Bearer ${credencial.token}` },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`openrouter_key_${res.status}`);
  const json = (await res.json()) as unknown;

  const dados: MonitorIa = {
    provedor: "OpenRouter",
    fonte: "openrouter",
    periodo: "dia_utc",
    atualizadoEm: new Date(agora).toISOString(),
    ...lerRespostaOpenRouter(json, credencial.model),
  };
  cache.set(organizationId, { ate: agora + CACHE_MS, dados });
  return dados;
}
