import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  agruparFormularioUtm,
  type LinhaFormularioUtm,
} from "@/lib/metricas-definicoes";
import { businessTimezone } from "@/server/analytics/period";
import { effectiveSourceExpr, notLabContact } from "@/server/analytics/shared";
import { janelas } from "@/server/painel/resumo";

/**
 * GD5 13/12/2026 — Origens sobre campos estruturados.
 *
 * Antes esta tela parseava as notas do contato com regex ("ETAPA 1",
 * "Campanha (UTM): ..."), contava 30 dias rolantes em UTC, incluía
 * arquivado/Laboratório e excluía por nome com "teste" — divergia da API do
 * painel em tudo. Agora é a MESMA definição da API
 * (src/lib/metricas-definicoes.ts):
 *
 *  - janela: últimos 30 dias CIVIS no fuso da agenda (America/Sao_Paulo);
 *  - universo: contatos não arquivados, Laboratório fora, conversas reais;
 *  - canal/origem: contatos criados na janela (fluxo), origem EFETIVA
 *    (capturada ou deduzida de anúncio, igual à ficha/Resultados) e canal
 *    do contato;
 *  - formulário: SUBMISSÕES recebidas na janela (fluxo) agrupadas por
 *    utm_source/utm_medium/utm_campaign/page_path estruturados de
 *    `lead_submission.source`. Nota em texto livre nunca é parseada.
 *
 * Fallback honesto para registros antigos sem UTM:
 *  - submissão estruturada sem nenhum UTM → balde "sem UTM registrado";
 *  - contato antigo do formulário (conversa `formulario`) sem nenhuma
 *    submissão estruturada → contado à parte como "sem registro
 *    estruturado", sem inventar campanha a partir da nota;
 *  - submissão sem contato vinculado (anonimização LGPD) → fora das
 *    tabelas, contada à parte no rodapé.
 */

export const ORIGENS_DIAS = 30;

export type OrigensDados = {
  timezone: string;
  dias: number;
  totalContatos: number;
  porCanalOrigem: { canal: string | null; origem: string | null; total: number }[];
  formulario: LinhaFormularioUtm[];
  totalSubmissoes: number;
  /** Contatos da janela com conversa de formulário e nenhuma submissão. */
  antigosSemRegistro: number;
  /** Submissões da janela sem contato vinculado (fora das tabelas). */
  submissoesSemContato: number;
};

export async function dadosOrigens(
  organizationId: string,
  agora: Date = new Date()
): Promise<OrigensDados> {
  const timezone = await businessTimezone(organizationId);
  const desde = janelas(agora, timezone).mesInicio;
  const db = getDb();

  const [porCanalOrigem, submissoes, antigos, semContato] = await Promise.all([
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
      // Auto-join: sem segunda tabela o drizzle desqualifica as colunas da
      // subconsulta correlacionada (mesmo padrão da API do painel).
      .innerJoin(
        alias(schema.contact, "contact_self"),
        eq(sql.raw(`"contact_self"."id"`), schema.contact.id)
      )
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          gte(schema.contact.createdAt, desde),
          isNull(schema.contact.archivedAt),
          notLabContact(schema.contact.id)
        )
      )
      .groupBy(sql`1`, sql`2`),
    db
      .select({
        utmSource: sql<string | null>`${schema.leadSubmission.source} ->> 'utm_source'`,
        utmMedium: sql<string | null>`${schema.leadSubmission.source} ->> 'utm_medium'`,
        utmCampaign: sql<string | null>`${schema.leadSubmission.source} ->> 'utm_campaign'`,
        pagePath: sql<string | null>`${schema.leadSubmission.source} ->> 'page_path'`,
      })
      .from(schema.leadSubmission)
      .innerJoin(schema.contact, eq(schema.contact.id, schema.leadSubmission.contactId))
      .where(
        scoped(
          schema.leadSubmission.organizationId,
          organizationId,
          gte(schema.leadSubmission.receivedAt, desde),
          isNull(schema.contact.archivedAt),
          notLabContact(schema.contact.id)
        )
      ),
    db
      .select({ n: sql<number>`count(distinct ${schema.contact.id})::int` })
      .from(schema.contact)
      .innerJoin(
        schema.conversation,
        and(
          eq(schema.conversation.contactId, schema.contact.id),
          eq(schema.conversation.channel, "formulario"),
          eq(schema.conversation.isTest, false)
        )
      )
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          gte(schema.contact.createdAt, desde),
          isNull(schema.contact.archivedAt),
          notLabContact(schema.contact.id),
          sql`not exists (select 1 from "lead_submission" ls where ls."contact_id" = ${schema.contact.id})`
        )
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.leadSubmission)
      .where(
        scoped(
          schema.leadSubmission.organizationId,
          organizationId,
          gte(schema.leadSubmission.receivedAt, desde),
          isNull(schema.leadSubmission.contactId)
        )
      ),
  ]);

  const linhas = porCanalOrigem
    .map((r) => ({ canal: r.canal, origem: r.origem, total: r.n }))
    .sort((a, b) => b.total - a.total);

  return {
    timezone,
    dias: ORIGENS_DIAS,
    totalContatos: linhas.reduce((s, l) => s + l.total, 0),
    porCanalOrigem: linhas,
    formulario: agruparFormularioUtm(submissoes),
    totalSubmissoes: submissoes.length,
    antigosSemRegistro: antigos[0]?.n ?? 0,
    submissoesSemContato: semContato[0]?.n ?? 0,
  };
}
