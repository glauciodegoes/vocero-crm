import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import type { MonitorIa } from "@/server/ai/monitor";

/**
 * GD5 — Medição de custo da Sophia por atendimento (`llm_usage`).
 *
 * Uma linha por chamada REAL ao provedor de IA (proxy do cérebro ou
 * `chatJson` interno). É o que faltava para responder "quanto a Sophia
 * custa por conversa/lead": antes só existia a cota da conta no AI Monitor.
 *
 * Origens (as reais do código, nada inventado):
 * - `sophia`: turno do agente via proxy `/api/bot/llm/*` em conversa real.
 * - `transcricao`: rota de transcrição de áudio do mesmo proxy (áudio
 *   consome requisição extra da cota).
 * - `laboratorio`: qualquer chamada do proxy atribuída a conversa
 *   `is_test` — separada na contagem, nunca mistura com atendimento.
 * - `juiz`: avaliação do Laboratório via `chatJson({ judge: true })`.
 *
 * Atribuição de conversa: o proxy não recebe o id da conversa (o cérebro
 * fala OpenAI-compatível). Como a fila da NEA é serial por organização, a
 * chamada é atribuída ao despacho entregue/em voo mais recente da org
 * (janela de 15 min); sem despacho recente, fica `sem_atribuicao` em vez
 * de chutar. A coluna `atribuicao` deixa o método explícito na linha.
 *
 * Registrar NUNCA quebra a resposta: toda falha aqui é engolida e logada
 * sem conteúdo, sem chave e sem dado do lead.
 */

export type OrigemUsoLlm = "sophia" | "transcricao" | "laboratorio" | "juiz";
export type AtribuicaoUsoLlm = "explicita" | "despacho" | "sem_atribuicao";

export const ORIGENS_USO_LLM: OrigemUsoLlm[] = [
  "sophia",
  "transcricao",
  "laboratorio",
  "juiz",
];

/** Origens que são atendimento real (Laboratório e juiz fora). */
export const ORIGENS_ATENDIMENTO: OrigemUsoLlm[] = ["sophia", "transcricao"];

const JANELA_ATRIBUICAO_MS = 15 * 60_000;

export type UsoTokens = {
  modelo: string | null;
  tokensEntrada: number | null;
  tokensSaida: number | null;
  tokensTotal: number | null;
};

function inteiroOuNull(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) && valor >= 0
    ? Math.round(valor)
    : null;
}

/**
 * Extrai modelo + tokens da resposta do provedor (OpenAI/OpenRouter:
 * `usage.prompt_tokens/completion_tokens/total_tokens`; variantes
 * `input_tokens/output_tokens` aceitas). Corpo ilegível ou sem `usage`
 * devolve nulls — token só entra quando o provedor devolve.
 */
export function parseUsoResposta(cuerpo: string): UsoTokens {
  const vazio: UsoTokens = {
    modelo: null,
    tokensEntrada: null,
    tokensSaida: null,
    tokensTotal: null,
  };
  let json: unknown;
  try {
    json = JSON.parse(cuerpo);
  } catch {
    return vazio;
  }
  if (!json || typeof json !== "object") return vazio;
  const obj = json as Record<string, unknown>;
  const usage =
    obj.usage && typeof obj.usage === "object"
      ? (obj.usage as Record<string, unknown>)
      : {};
  const entrada = inteiroOuNull(usage.prompt_tokens ?? usage.input_tokens);
  const saida = inteiroOuNull(usage.completion_tokens ?? usage.output_tokens);
  const total =
    inteiroOuNull(usage.total_tokens) ??
    (entrada !== null && saida !== null ? entrada + saida : null);
  return {
    modelo: typeof obj.model === "string" && obj.model.trim() ? obj.model : null,
    tokensEntrada: entrada,
    tokensSaida: saida,
    tokensTotal: total,
  };
}

/** Modelo pedido no corpo da requisição (fallback quando a resposta não traz). */
export function parseModeloPedido(cuerpoCrudo: string): string | null {
  try {
    const json = JSON.parse(cuerpoCrudo) as { model?: unknown };
    return typeof json?.model === "string" && json.model.trim() ? json.model : null;
  } catch {
    return null;
  }
}

/**
 * Classifica a chamada do proxy. Laboratório tem precedência (separação na
 * contagem); transcrição é pela rota; o resto é turno da Sophia.
 */
export function classificarOrigemProxy(
  ruta: string,
  conversaIsTest: boolean | null
): OrigemUsoLlm {
  if (conversaIsTest) return "laboratorio";
  if (/transcriptions/i.test(ruta)) return "transcricao";
  return "sophia";
}

export type RegistroUsoLlm = {
  organizationId: string;
  /** Explícita quando quem chama sabe; senão tenta pelo despacho recente. */
  conversationId?: string | null;
  /** Sem origem explícita, classifica pela rota + is_test da conversa. */
  origem?: OrigemUsoLlm;
  ruta?: string;
  modelo: string | null;
  tokensEntrada?: number | null;
  tokensSaida?: number | null;
  tokensTotal?: number | null;
  /** HTTP do provedor; null quando nem resposta houve (timeout/rede). */
  httpStatus: number | null;
  latenciaMs: number;
};

async function atribuirPeloDespacho(
  organizationId: string
): Promise<{ conversationId: string; isTest: boolean } | null> {
  const desde = new Date(Date.now() - JANELA_ATRIBUICAO_MS);
  const rows = await getDb()
    .select({
      conversationId: schema.dispatch.conversationId,
      isTest: schema.conversation.isTest,
    })
    .from(schema.dispatch)
    .innerJoin(
      schema.conversation,
      eq(schema.conversation.id, schema.dispatch.conversationId)
    )
    .where(
      and(
        eq(schema.dispatch.organizationId, organizationId),
        inArray(schema.dispatch.status, ["en_vuelo", "entregado"]),
        gte(schema.dispatch.updatedAt, desde)
      )
    )
    .orderBy(desc(schema.dispatch.updatedAt))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Grava uma linha de uso. Nunca lança: medir não pode derrubar o turno.
 * Chamadas barradas localmente (freio de cota, sem credencial) NÃO passam
 * por aqui — não houve chamada ao provedor, não consomem cota.
 */
export async function registrarUsoLlm(registro: RegistroUsoLlm): Promise<void> {
  try {
    let conversationId = registro.conversationId ?? null;
    let atribuicao: AtribuicaoUsoLlm = conversationId
      ? "explicita"
      : "sem_atribuicao";
    let isTest: boolean | null = null;

    if (!conversationId && !registro.origem) {
      const atribuida = await atribuirPeloDespacho(registro.organizationId);
      if (atribuida) {
        conversationId = atribuida.conversationId;
        isTest = atribuida.isTest;
        atribuicao = "despacho";
      }
    }

    const origem =
      registro.origem ?? classificarOrigemProxy(registro.ruta ?? "", isTest);

    await getDb()
      .insert(schema.llmUsage)
      .values({
        id: newId("llmUsage"),
        organizationId: registro.organizationId,
        conversationId,
        origin: origem,
        attribution: atribuicao,
        model: registro.modelo,
        promptTokens: registro.tokensEntrada ?? null,
        completionTokens: registro.tokensSaida ?? null,
        totalTokens: registro.tokensTotal ?? null,
        httpStatus: registro.httpStatus,
        latencyMs: Math.max(0, Math.round(registro.latenciaMs)),
      });
  } catch (err) {
    console.warn(
      JSON.stringify({
        evento: "llm_usage_registro_falhou",
        causa: err instanceof Error ? err.name : "desconhecida",
      })
    );
  }
}

/** Alerta de cota: 70% e 90% (mesmas faixas do AI Monitor). */
export function alertaCota(
  percentual: number | null
): "70" | "90" | "esgotado" | null {
  if (percentual === null || !Number.isFinite(percentual)) return null;
  if (percentual >= 100) return "esgotado";
  if (percentual >= 90) return "90";
  if (percentual >= 70) return "70";
  return null;
}

export type LinhaOrigemHoje = {
  origem: string;
  requisicoes: number;
  tokensEntrada: number | null;
  tokensSaida: number | null;
  tokensTotal: number | null;
  latenciaMediaMs: number | null;
  conversas: number;
};

export type LinhaDia = { dia: string; origem: string; requisicoes: number };
export type LinhaConversa = {
  conversationId: string;
  requisicoes: number;
  tokensTotal: number | null;
};

/**
 * Monta o resumo a partir das linhas agrupadas. Puro (testável sem banco):
 * Laboratório e juiz aparecem separados e fora da média por conversa de
 * atendimento; sem conversa atendida, média é null, nunca 0.
 */
export function montarResumoUso(input: {
  porOrigem: LinhaOrigemHoje[];
  conversasAtendidas: number;
  porDia: LinhaDia[];
  porConversa: LinhaConversa[];
  cota: MonitorIa | null;
}) {
  const porOrigem = Object.fromEntries(
    ORIGENS_USO_LLM.map((o) => [o, 0])
  ) as Record<OrigemUsoLlm, number>;
  let tokensEntrada = 0;
  let tokensSaida = 0;
  let tokensTotal = 0;
  let temTokens = false;
  let latenciaSoma = 0;
  let latenciaN = 0;

  for (const linha of input.porOrigem) {
    if ((ORIGENS_USO_LLM as string[]).includes(linha.origem)) {
      porOrigem[linha.origem as OrigemUsoLlm] = linha.requisicoes;
    }
    if (linha.tokensTotal !== null) {
      temTokens = true;
      tokensEntrada += linha.tokensEntrada ?? 0;
      tokensSaida += linha.tokensSaida ?? 0;
      tokensTotal += linha.tokensTotal;
    }
    if (linha.latenciaMediaMs !== null && linha.requisicoes > 0) {
      latenciaSoma += linha.latenciaMediaMs * linha.requisicoes;
      latenciaN += linha.requisicoes;
    }
  }

  const requisicoesHoje = Object.values(porOrigem).reduce((a, b) => a + b, 0);
  const requisicoesAtendimento = ORIGENS_ATENDIMENTO.reduce(
    (a, o) => a + porOrigem[o],
    0
  );
  const tokensAtendimento = input.porOrigem
    .filter((l) => (ORIGENS_ATENDIMENTO as string[]).includes(l.origem))
    .reduce<number | null>(
      (a, l) => (l.tokensTotal === null ? a : (a ?? 0) + l.tokensTotal),
      null
    );
  const laboratorio = input.porOrigem.find((l) => l.origem === "laboratorio");

  const dias = new Map<string, Record<OrigemUsoLlm, number> & { total: number }>();
  for (const linha of input.porDia) {
    const atual =
      dias.get(linha.dia) ??
      ({ ...Object.fromEntries(ORIGENS_USO_LLM.map((o) => [o, 0])), total: 0 } as Record<
        OrigemUsoLlm,
        number
      > & { total: number });
    if ((ORIGENS_USO_LLM as string[]).includes(linha.origem)) {
      atual[linha.origem as OrigemUsoLlm] += linha.requisicoes;
    }
    atual.total += linha.requisicoes;
    dias.set(linha.dia, atual);
  }

  const percentualCota = input.cota ? input.cota.percentual : null;

  return {
    hoje: {
      requisicoes: requisicoesHoje,
      porOrigem,
      tokensEntrada: temTokens ? tokensEntrada : null,
      tokensSaida: temTokens ? tokensSaida : null,
      tokensTotal: temTokens ? tokensTotal : null,
      latenciaMediaMs:
        latenciaN > 0 ? Math.round(latenciaSoma / latenciaN) : null,
    },
    atendimento: {
      conversasAtendidas: input.conversasAtendidas,
      requisicoes: requisicoesAtendimento,
      mediaRequisicoesPorConversa:
        input.conversasAtendidas > 0
          ? Math.round((requisicoesAtendimento / input.conversasAtendidas) * 100) / 100
          : null,
      mediaTokensPorConversa:
        input.conversasAtendidas > 0 && tokensAtendimento !== null
          ? Math.round(tokensAtendimento / input.conversasAtendidas)
          : null,
      porConversa: input.porConversa,
    },
    laboratorio: {
      requisicoes: laboratorio?.requisicoes ?? 0,
      conversas: laboratorio?.conversas ?? 0,
    },
    ultimos7Dias: [...dias.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dia, valores]) => ({ dia, ...valores })),
    cota: {
      limite: input.cota?.limite ?? null,
      usadoProvedor: input.cota?.usado ?? null,
      restante: input.cota?.restante ?? null,
      percentual: percentualCota,
      alerta: alertaCota(percentualCota),
    },
  };
}

export type ResumoUsoLlm = ReturnType<typeof montarResumoUso>;

/**
 * Agregação de hoje (dia civil no fuso do negócio, via `hojeInicio`) e dos
 * últimos 7 dias civis. Só lê `llm_usage`: nenhuma chamada ao provedor.
 */
export async function resumoUsoLlm(
  organizationId: string,
  janelas: { hojeInicio: Date; semanaInicio: Date; timezone: string },
  cota: MonitorIa | null
): Promise<ResumoUsoLlm> {
  const db = getDb();
  const u = schema.llmUsage;
  const [porOrigem, atendimento, porConversa, porDia] = await Promise.all([
    db
      .select({
        origem: u.origin,
        requisicoes: sql<number>`count(*)::int`,
        tokensEntrada: sql<number | null>`sum(${u.promptTokens})::int`,
        tokensSaida: sql<number | null>`sum(${u.completionTokens})::int`,
        tokensTotal: sql<number | null>`sum(${u.totalTokens})::int`,
        latenciaMediaMs: sql<number | null>`round(avg(${u.latencyMs}))::int`,
        conversas: sql<number>`count(distinct ${u.conversationId})::int`,
      })
      .from(u)
      .where(
        and(
          eq(u.organizationId, organizationId),
          gte(u.createdAt, janelas.hojeInicio)
        )
      )
      .groupBy(u.origin),
    db
      .select({
        conversas: sql<number>`count(distinct ${u.conversationId})::int`,
      })
      .from(u)
      .where(
        and(
          eq(u.organizationId, organizationId),
          gte(u.createdAt, janelas.hojeInicio),
          inArray(u.origin, ORIGENS_ATENDIMENTO)
        )
      ),
    db
      .select({
        conversationId: sql<string>`${u.conversationId}`,
        requisicoes: sql<number>`count(*)::int`,
        tokensTotal: sql<number | null>`sum(${u.totalTokens})::int`,
      })
      .from(u)
      .where(
        and(
          eq(u.organizationId, organizationId),
          gte(u.createdAt, janelas.hojeInicio),
          inArray(u.origin, ORIGENS_ATENDIMENTO),
          sql`${u.conversationId} is not null`
        )
      )
      .groupBy(u.conversationId)
      .orderBy(sql`count(*) desc`)
      .limit(20),
    db
      .select({
        dia: sql<string>`to_char((${u.createdAt} at time zone 'UTC' at time zone ${janelas.timezone}::text)::date, 'YYYY-MM-DD')`,
        origem: u.origin,
        requisicoes: sql<number>`count(*)::int`,
      })
      .from(u)
      .where(
        and(
          eq(u.organizationId, organizationId),
          gte(u.createdAt, janelas.semanaInicio)
        )
      )
      .groupBy(sql`1`, u.origin),
  ]);

  return montarResumoUso({
    porOrigem: porOrigem.map((r) => ({
      ...r,
      tokensEntrada: r.tokensEntrada === null ? null : Number(r.tokensEntrada),
      tokensSaida: r.tokensSaida === null ? null : Number(r.tokensSaida),
      tokensTotal: r.tokensTotal === null ? null : Number(r.tokensTotal),
      latenciaMediaMs:
        r.latenciaMediaMs === null ? null : Number(r.latenciaMediaMs),
    })),
    conversasAtendidas: atendimento[0]?.conversas ?? 0,
    porDia,
    porConversa: porConversa.map((r) => ({
      ...r,
      tokensTotal: r.tokensTotal === null ? null : Number(r.tokensTotal),
    })),
    cota,
  });
}
