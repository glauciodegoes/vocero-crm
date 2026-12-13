import { and, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { addDaysISO, todayInTz, zonedWallClockToUtc } from "@/lib/time/slots";
import { lerMonitorIa, type MonitorIa } from "@/server/ai/monitor";
import { resumoUsoLlm } from "@/server/ai/usage";
import { businessTimezone, median } from "@/server/analytics/period";
import { effectiveSourceExpr, notLabContact } from "@/server/analytics/shared";
import {
  DEFINICOES_VERSAO,
  GANHO_TEXTO,
  UNIVERSO_TEXTO,
} from "@/lib/metricas-definicoes";

/**
 * GD5 — Resumo do CRM para o painel (torre de controle).
 *
 * Uma definição por número, documentada aqui e devolvida no campo
 * `definicoes` da resposta: a divergência de contagens entre telas nasceu de
 * definições sem rótulo, e este endpoint não repete o erro.
 *
 * Universo de TODAS as métricas: organização da chave, conversas reais
 * (`is_test = false`), contatos não arquivados e fora do Laboratório
 * (`notLabContact`, a mesma regra de Resultados). Fuso: o da agenda do
 * negócio (`businessTimezone`), o mesmo que decide o que é "hoje" no CRM.
 *
 * - leadsNovos.hoje/semana: CONTATOS criados no dia civil / nos últimos 7
 *   dias civis (hoje incluído), no fuso do negócio. Unidade = pessoa nova,
 *   não conversa nem card. Retorno de contato antigo não conta.
 * - primeiraResposta: coorte = conversas reais criadas nos últimos 7 dias
 *   civis com mensagem de entrada; tempo = primeira saída (qualquer origem:
 *   IA, operador, manual, template) depois da primeira entrada. Mediana e
 *   média em segundos + tamanho da amostra. Sem amostra: null, nunca 0.
 * - semResposta: conversas reais cuja ÚLTIMA mensagem é de entrada, sem
 *   nenhuma saída depois dela, esperando há mais de X horas (parâmetro,
 *   padrão 4). Estoque atual, não fluxo. `maisAntigaHoras` = espera maior.
 * - handoffsPendentes: conversas reais com `handoff_at` preenchido agora
 *   (estoque), por motivo. Não é "handoffs do período".
 * - pipeline: estoque atual de leads por etapa (todas as etapas, na ordem do
 *   quadro, inclusive won/lost e etapas vazias). Unidade = lead (1 por
 *   contato), sem o join que duplicava card no board.
 * - origens: contatos criados nos últimos 30 dias civis, pela origem efetiva
 *   (a mesma regra da ficha/Resultados) e, dentro do formulário, por
 *   utm_source/utm_campaign estruturados de `lead_submission.source`.
 * - sophia: cota do provedor via AI Monitor (OpenRouter), ou null quando
 *   não há credencial OpenRouter ativa / provedor indisponível.
 * - usoLlm: medição própria (`llm_usage`, uma linha por chamada real ao
 *   provedor): requisições de hoje por origem (sophia/transcricao/
 *   laboratorio/juiz, Laboratório separado), conversas atendidas e média
 *   por conversa (só atendimento), agregação dos últimos 7 dias civis e
 *   alerta de cota em 70%/90%. Conversa atribuída pelo despacho recente
 *   (fila da NEA é serial por org); sem despacho, sem atribuição.
 */

export const SEM_RESPOSTA_HORAS_PADRAO = 4;
export const SEM_RESPOSTA_HORAS_MAX = 168;

export function parseSemRespostaHoras(valor: string | null): number {
  if (valor === null || valor.trim() === "") return SEM_RESPOSTA_HORAS_PADRAO;
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) return SEM_RESPOSTA_HORAS_PADRAO;
  return Math.min(SEM_RESPOSTA_HORAS_MAX, Math.max(1, Math.round(n)));
}

export type Janelas = {
  timezone: string;
  hojeInicio: Date;
  semanaInicio: Date;
  mesInicio: Date;
  agora: Date;
};

export function janelas(now: Date, timezone: string): Janelas {
  const hoje = todayInTz(now, timezone);
  const inicio = (iso: string) => zonedWallClockToUtc(iso, "00:00", timezone) ?? now;
  return {
    timezone,
    hojeInicio: inicio(hoje),
    semanaInicio: inicio(addDaysISO(hoje, -6)),
    mesInicio: inicio(addDaysISO(hoje, -29)),
    agora: now,
  };
}

export function resumirTempos(segundos: number[]): {
  medianaSegundos: number | null;
  mediaSegundos: number | null;
  amostra: number;
} {
  const validos = segundos.filter((v) => Number.isFinite(v) && v >= 0);
  if (validos.length === 0) return { medianaSegundos: null, mediaSegundos: null, amostra: 0 };
  return {
    medianaSegundos: median(validos),
    mediaSegundos: Math.round(validos.reduce((a, b) => a + b, 0) / validos.length),
    amostra: validos.length,
  };
}

const conversacaoId = sql.raw(`"conversation"."id"`);

async function leadsNovos(organizationId: string, j: Janelas) {
  const rows = await getDb()
    .select({
      hoje: sql<number>`count(*) filter (where ${schema.contact.createdAt} >= ${j.hojeInicio.toISOString()}::timestamp)::int`,
      semana: sql<number>`count(*)::int`,
    })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        gte(schema.contact.createdAt, j.semanaInicio),
        isNull(schema.contact.archivedAt),
        notLabContact(schema.contact.id)
      )
    );
  return { hoje: rows[0]?.hoje ?? 0, semana: rows[0]?.semana ?? 0 };
}

async function primeiraResposta(organizationId: string, j: Janelas) {
  const primeiraEntrada = sql`(select min(m1."created_at") from "message" m1
    where m1."conversation_id" = ${conversacaoId} and m1."direction" = 'in')`;
  const rows = await getDb()
    .select({
      segundos: sql<number | null>`extract(epoch from (
        (select min(m2."created_at") from "message" m2
          where m2."conversation_id" = ${conversacaoId}
            and m2."direction" = 'out'
            and m2."created_at" > ${primeiraEntrada})
        - ${primeiraEntrada}
      ))`,
    })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.isTest, false),
        gte(schema.conversation.createdAt, j.semanaInicio),
        isNull(schema.contact.archivedAt)
      )
    );
  return resumirTempos(
    rows.map((r) => (r.segundos === null ? NaN : Number(r.segundos)))
  );
}

async function semResposta(organizationId: string, j: Janelas, horas: number) {
  const limite = new Date(j.agora.getTime() - horas * 3_600_000);
  const ultimaEntrada = sql`(select max(m1."created_at") from "message" m1
    where m1."conversation_id" = ${conversacaoId} and m1."direction" = 'in')`;
  const semSaidaDepois = sql`not exists (select 1 from "message" m2
    where m2."conversation_id" = ${conversacaoId} and m2."direction" = 'out'
      and m2."created_at" > ${ultimaEntrada})`;
  const rows = await getDb()
    .select({
      total: sql<number>`count(*)::int`,
      maisAntiga: sql<string | null>`min(${ultimaEntrada})`,
    })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.isTest, false),
        isNull(schema.contact.archivedAt),
        sql`${ultimaEntrada} is not null`,
        sql`${ultimaEntrada} < ${limite.toISOString()}::timestamp`,
        semSaidaDepois
      )
    );
  const maisAntiga = rows[0]?.maisAntiga ? new Date(rows[0].maisAntiga) : null;
  return {
    total: rows[0]?.total ?? 0,
    limiteHoras: horas,
    maisAntigaHoras: maisAntiga
      ? Math.round(((j.agora.getTime() - maisAntiga.getTime()) / 3_600_000) * 10) / 10
      : null,
  };
}

async function handoffsPendentes(organizationId: string) {
  const rows = await getDb()
    .select({ motivo: schema.conversation.handoffReason, n: sql<number>`count(*)::int` })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.isTest, false),
        isNull(schema.contact.archivedAt),
        isNotNull(schema.conversation.handoffAt)
      )
    )
    .groupBy(schema.conversation.handoffReason);
  const porMotivo = rows
    .map((r) => ({ motivo: r.motivo ?? "sem_motivo", total: r.n }))
    .sort((a, b) => b.total - a.total);
  return { total: porMotivo.reduce((a, r) => a + r.total, 0), porMotivo };
}

async function pipeline(organizationId: string) {
  const rows = await getDb()
    .select({
      etapaId: schema.pipelineStage.id,
      etapa: schema.pipelineStage.name,
      tipo: schema.pipelineStage.kind,
      posicao: schema.pipelineStage.position,
      total: sql<number>`count(${schema.contact.id})::int`,
    })
    .from(schema.pipelineStage)
    .leftJoin(
      schema.lead,
      and(
        eq(schema.lead.stageId, schema.pipelineStage.id),
        eq(schema.lead.organizationId, organizationId)
      )
    )
    .leftJoin(
      schema.contact,
      and(
        eq(schema.contact.id, schema.lead.contactId),
        isNull(schema.contact.archivedAt),
        // Universo prometido no cabeçalho: Laboratório fora também do
        // estoque (antes só arquivado saía e o board divergia da API).
        notLabContact(schema.lead.contactId)
      )
    )
    .where(eq(schema.pipelineStage.organizationId, organizationId))
    .groupBy(
      schema.pipelineStage.id,
      schema.pipelineStage.name,
      schema.pipelineStage.kind,
      schema.pipelineStage.position
    )
    .orderBy(schema.pipelineStage.position);
  // Lead de contato arquivado não conta: o leftJoin acima só traz o contato
  // quando não arquivado; sem contato, o lead sai da soma via filtro abaixo.
  return rows.map((r) => ({ etapaId: r.etapaId, etapa: r.etapa, tipo: r.tipo, total: r.total }));
}

async function origens(organizationId: string, j: Janelas) {
  const db = getDb();
  const [porOrigem, porUtm] = await Promise.all([
    db
      .select({
        origem: effectiveSourceExpr(
          schema.contact.organizationId,
          schema.contact.id,
          schema.contact.source
        ),
        canal: schema.contact.channel,
        n: sql<number>`count(*)::int`,
      })
      .from(schema.contact)
      // Auto-join: sem uma segunda tabela o drizzle desqualifica as colunas
      // dentro da subconsulta correlacionada (mesmo padrão de analytics/ads).
      .innerJoin(alias(schema.contact, "contact_self"), eq(sql.raw(`"contact_self"."id"`), schema.contact.id))
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          gte(schema.contact.createdAt, j.mesInicio),
          isNull(schema.contact.archivedAt),
          notLabContact(schema.contact.id)
        )
      )
      .groupBy(sql`1`, sql`2`),
    db
      .select({
        utmSource: sql<string | null>`${schema.leadSubmission.source} ->> 'utm_source'`,
        utmCampaign: sql<string | null>`${schema.leadSubmission.source} ->> 'utm_campaign'`,
        n: sql<number>`count(*)::int`,
      })
      .from(schema.leadSubmission)
      .innerJoin(schema.contact, eq(schema.contact.id, schema.leadSubmission.contactId))
      .where(
        scoped(
          schema.leadSubmission.organizationId,
          organizationId,
          gte(schema.leadSubmission.receivedAt, j.mesInicio),
          // Mesmo universo da tela Origens: arquivado/Laboratório fora;
          // submissão sem contato vinculado (anonimizada) não entra.
          isNull(schema.contact.archivedAt),
          notLabContact(schema.contact.id)
        )
      )
      .groupBy(
        sql`${schema.leadSubmission.source} ->> 'utm_source'`,
        sql`${schema.leadSubmission.source} ->> 'utm_campaign'`
      ),
  ]);
  return {
    periodoDias: 30,
    porOrigemECanal: porOrigem
      .map((r) => ({ origem: r.origem ?? "sem_identificar", canal: r.canal, total: r.n }))
      .sort((a, b) => b.total - a.total),
    formularioPorUtm: porUtm
      .map((r) => ({
        utmSource: r.utmSource ?? "sem_utm",
        utmCampaign: r.utmCampaign ?? "sem_campanha",
        total: r.n,
      }))
      .sort((a, b) => b.total - a.total),
  };
}

export type ResumoPainel = Awaited<ReturnType<typeof resumoPainel>>;

export async function resumoPainel(
  organizationId: string,
  opcoes: { semRespostaHoras?: number; agora?: Date } = {}
) {
  const agora = opcoes.agora ?? new Date();
  const timezone = await businessTimezone(organizationId);
  const j = janelas(agora, timezone);
  const horas = opcoes.semRespostaHoras ?? SEM_RESPOSTA_HORAS_PADRAO;

  const [novos, resposta, esperando, handoffs, etapas, origem, sophia] = await Promise.all([
    leadsNovos(organizationId, j),
    primeiraResposta(organizationId, j),
    semResposta(organizationId, j, horas),
    handoffsPendentes(organizationId),
    pipeline(organizationId),
    origens(organizationId, j),
    lerMonitorIa(organizationId).catch((): MonitorIa | null => null),
  ]);
  const usoLlm = await resumoUsoLlm(organizationId, j, sophia).catch(() => null);

  return {
    geradoEm: agora.toISOString(),
    timezone,
    definicoesVersao: DEFINICOES_VERSAO,
    definicoes: {
      universo: `Organização da chave; ${UNIVERSO_TEXTO} Fuso da agenda do negócio (${timezone}). Mesmas definições de Resultados, Origens e Pipeline (src/lib/metricas-definicoes.ts).`,
      ganho: GANHO_TEXTO,
      leadsNovos: "Contatos criados no dia civil (hoje) e nos últimos 7 dias civis (semana).",
      primeiraResposta:
        "Conversas reais criadas nos últimos 7 dias civis: da primeira entrada à primeira saída (qualquer origem). Mediana/média em segundos; sem amostra, null.",
      semResposta: `Conversas cuja última mensagem é de entrada, sem saída depois, esperando há mais de ${horas}h. Estoque atual.`,
      handoffsPendentes: "Conversas com handoff aberto agora, por motivo. Estoque atual.",
      pipeline:
        "Estoque atual de leads por etapa, na ordem do quadro, incluindo won/lost e etapas vazias; sem arquivado/Laboratório, igual ao board do Pipeline.",
      origens:
        "Contatos dos últimos 30 dias civis por origem efetiva e canal do contato; submissões do formulário (30 dias civis) por utm_source/utm_campaign estruturados de lead_submission.source, sem parsear nota; sem UTM cai em sem_utm. Igual à tela Origens.",
      sophia: "Cota do provedor (OpenRouter) via AI Monitor; null se indisponível ou sem credencial ativa.",
      usoLlm:
        "Medição própria (llm_usage): requisições de hoje por origem (Laboratório separado), conversas atendidas e média por conversa só do atendimento (sophia+transcrição), últimos 7 dias civis e alerta de cota 70%/90%. Tokens só quando o provedor devolve; null se a medição falhar.",
    },
    leadsNovos: novos,
    primeiraResposta: { periodoDias: 7, ...resposta },
    semResposta: esperando,
    handoffsPendentes: handoffs,
    pipeline: etapas,
    origens: origem,
    sophia,
    usoLlm,
  };
}
