import { apiRoot } from "@/lib/ai/presets";
import { resolveAiProvider } from "@/lib/ai/provider";
import { marcarEstadoPorRespuesta } from "@/server/ai/credentials";
import {
  parseModeloPedido,
  parseUsoResposta,
  registrarUsoLlm,
} from "@/server/ai/usage";
import {
  bloqueioActivo,
  bloqueioDesde,
  bloqueioVigente,
  registrarBloqueo,
  segundosHasta,
} from "@/server/bot/limite-gate";

/**
 * 036 — El CRM piensa por el cerebro (`POST /api/bot/llm/{ruta}`).
 *
 * Puerto de `/api/brains/llm` de la edición cloud. La llave de IA se pone una
 * vez, en Ajustes → IA, y no sale del CRM: el cerebro (Nea) apunta el
 * `base_url` de su SDK de OpenAI aquí y el CRM le pone la llave al reenviar.
 * Así quien instala no la copia a dos lugares, una filtrada no viaja, y
 * cuando el proveedor la rechaza (401, o 402 sin saldo) es el CRM quien se
 * entera y la pausa en la pantalla, igual que con el agente que traía.
 *
 * No interpreta el cuerpo: se reenvía como llegó. Entenderlo convertiría al
 * CRM en un mini-OpenRouter que hay que actualizar cada vez que un proveedor
 * agrega un campo.
 *
 * Sin lista de modelos permitidos, a diferencia de cloud (spec 036, D4): allá
 * el cerebro puede ser de un tercero; aquí lo pone quien instala y entra con
 * la misma `BOT_API_KEY` que ya escribe en la bandeja. El perfil le dice qué
 * modelo eligió el negocio (`llm.model`).
 */

/** Cuánto se espera a que el proveedor piense antes de rendirse. */
export const LLM_PROXY_TIMEOUT_MS = 120_000;

export type ResultadoProxy =
  | { ok: true; status: number; cuerpo: string; contentType: string; cabeceras?: Record<string, string> }
  | { ok: false; status: number; code: string; message: string };

/** Clasificación de un 429 del proveedor: cuota diaria agotada o limitación temporal. */
export type LimiteProveedor =
  | { categoria: "cuota_diaria_agotada"; reintentarTrasSegundos: null }
  | { categoria: "limite_temporal"; reintentarTrasSegundos: number }
  | { categoria: "no_es_limite"; reintentarTrasSegundos: null };

const PATRONES_CUOTA_DIARIA = [/per[-_ ]?day/i, /daily/i, /por d[ií]a/i, /diari/i, /quota.*exceeded/i];

/**
 * Clasifica una respuesta 429 del proveedor. Cuota diaria agotada: no reintentar
 * hasta el siguiente día. Limitación temporal: respetar Retry-After (segundos o
 * fecha HTTP) y, si no existe, usar 60 s. Puro: no depende de red ni de base de datos.
 */
export function clasificarLimiteProveedor(
  status: number,
  cuerpo: string,
  retryAfter: string | null,
  ahora: number = Date.now()
): LimiteProveedor {
  if (status !== 429) return { categoria: "no_es_limite", reintentarTrasSegundos: null };
  if (PATRONES_CUOTA_DIARIA.some((p) => p.test(cuerpo))) {
    return { categoria: "cuota_diaria_agotada", reintentarTrasSegundos: null };
  }
  let segundos = 60;
  if (retryAfter !== null) {
    const n = Number(retryAfter.trim());
    if (Number.isFinite(n) && n >= 0) segundos = Math.ceil(n);
    else {
      const fecha = Date.parse(retryAfter);
      if (!Number.isNaN(fecha)) segundos = Math.max(0, Math.ceil((fecha - ahora) / 1000));
    }
  }
  return { categoria: "limite_temporal", reintentarTrasSegundos: Math.min(segundos, 3600) };
}

export async function pensarPorElCerebro(input: {
  organizationId: string;
  /** Lo que viene después de `/api/bot/llm/`: `chat/completions` hoy. */
  ruta: string;
  cuerpoCrudo: string;
  contentType: string | null;
}): Promise<ResultadoProxy> {
  const r = await resolveAiProvider(input.organizationId);
  if (!r.ok) {
    return {
      ok: false,
      status: 402,
      code: "sin_credencial",
      message:
        r.estado.motivo === "sin_configurar"
          ? "Nenhum provedor de IA configurado. Configure em Configurações → IA."
          : "A chave de IA está pausada (o provedor a recusou). Verifique em Configurações → IA.",
    };
  }
  const { provider } = r;

  // Freio: cota comprovadamente esgotada ou Retry-After vigente → não chama o provedor.
  const ahoraFreno = Date.now();
  const freno = bloqueioActivo(input.organizationId, ahoraFreno);
  if (bloqueioVigente(freno, ahoraFreno) && freno) {
    console.warn(JSON.stringify({ evento: "llm_proveedor_bloqueado_local", categoria: freno.categoria, reintentarTras: segundosHasta(freno, ahoraFreno) }));
    return {
      ok: true,
      status: 429,
      cuerpo: JSON.stringify({ error: { message: "Limite do provedor vigente; o provedor não foi chamado.", type: "rate_limit_error", code: 429 } }),
      contentType: "application/json",
      cabeceras: {
        "X-GD5-Limite": freno.categoria,
        "Retry-After": String(segundosHasta(freno, ahoraFreno)),
      },
    };
  }

  const inicio = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_PROXY_TIMEOUT_MS);
  try {
    const res = await fetch(`${apiRoot(provider.baseUrl)}/${input.ruta}`, {
      method: "POST",
      headers: {
        // La llave se pone AQUÍ y solo aquí: no se loguea ni vuelve al cerebro.
        Authorization: `Bearer ${provider.token}`,
        "Content-Type": input.contentType ?? "application/json",
      },
      body: input.cuerpoCrudo,
      signal: controller.signal,
    });
    const cuerpo = await res.text();

    // El estado de la credencial lo dicta quien cobra. El respaldo del
    // entorno no tiene fila que pausar. `.catch`: un fallo al escribir el
    // estado no convierte la respuesta del proveedor en un error.
    if (!res.ok && provider.source === "org") {
      await marcarEstadoPorRespuesta(input.organizationId, res.status, cuerpo.slice(0, 200)).catch(
        () => {}
      );
    }

    // GD5 — medição de custo: uma linha por chamada real ao provedor.
    // Registrar nunca quebra a resposta (registrarUsoLlm engole a falha).
    const uso = parseUsoResposta(cuerpo);
    await registrarUsoLlm({
      organizationId: input.organizationId,
      ruta: input.ruta,
      modelo: uso.modelo ?? parseModeloPedido(input.cuerpoCrudo) ?? provider.model,
      tokensEntrada: uso.tokensEntrada,
      tokensSaida: uso.tokensSaida,
      tokensTotal: uso.tokensTotal,
      httpStatus: res.status,
      latenciaMs: Date.now() - inicio,
    });

    const cabeceras: Record<string, string> = {};
    if (res.ok) {
      // Resposta real do provedor: a cota voltou a responder; libera o freio.
      registrarBloqueo(input.organizationId, null);
    }
    if (!res.ok) {
      const lim = clasificarLimiteProveedor(res.status, cuerpo, res.headers.get("retry-after"));
      const bloqueio = bloqueioDesde(lim, Date.now(), res.headers.get("x-ratelimit-reset"));
      registrarBloqueo(input.organizationId, bloqueio);
      cabeceras["X-GD5-Limite"] = lim.categoria;
      if (lim.reintentarTrasSegundos !== null) cabeceras["Retry-After"] = String(lim.reintentarTrasSegundos);
      if (bloqueio) cabeceras["Retry-After"] = String(segundosHasta(bloqueio, Date.now()));
      // Registro técnico sanitizado: sin cuerpo, sin llave, sin contenido de la conversación.
      console.warn(
        JSON.stringify({ evento: "llm_proveedor_error", http: res.status, categoria: lim.categoria, reintentarTras: lim.reintentarTrasSegundos, ms: Date.now() - inicio })
      );
    }
    return {
      ok: true,
      status: res.status,
      cuerpo,
      contentType: res.headers.get("content-type") ?? "application/json",
      cabeceras,
    };
  } catch (err) {
    // Timeout o red: no fue el proveedor quien rechazó la llave, no se pausa.
    const abortado = err instanceof Error && err.name === "AbortError";
    // Tentativa sem resposta também pode ter consumido cota: registra com
    // httpStatus null. Falha ao registrar não muda o 504.
    await registrarUsoLlm({
      organizationId: input.organizationId,
      ruta: input.ruta,
      modelo: parseModeloPedido(input.cuerpoCrudo) ?? provider.model,
      httpStatus: null,
      latenciaMs: Date.now() - inicio,
    });
    console.warn(JSON.stringify({ evento: "llm_proveedor_sin_respuesta", causa: abortado ? "timeout" : "red", ms: Date.now() - inicio, tiempoLimiteMs: LLM_PROXY_TIMEOUT_MS }));
    return {
      ok: false,
      status: 504,
      code: "proveedor_sin_respuesta",
      message: err instanceof Error && err.name === "AbortError" ? "O provedor não respondeu a tempo" : "Não foi possível falar com o provedor",
    };
  } finally {
    clearTimeout(timer);
  }
}
