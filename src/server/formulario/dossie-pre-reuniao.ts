import { and, desc, eq, like, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { publish } from "@/server/events/bus";
import { garantirConversaFormulario } from "@/server/formulario/conversa";
import {
  extrairConcorrentes,
  lerConfigDossie,
  marcadorDossie,
  temConcorrentes,
  textoDossiePreReuniao,
} from "@/server/formulario/dossie-pre-reuniao-config";

/**
 * Dossiê pré-reunião automático: quando a submissão traz concorrentes citados
 * (três + aspiracional), monta a nota interna na conversa do lead.
 *
 * Idempotente por (submissão + conjunto citado): reenvio, varredura repetida
 * ou reinício não duplicam; se o complemento (etapa 2) trouxer um conjunto
 * novo, nasce um dossiê atualizado. Desligável com DOSSIE_PRE_REUNIAO=off.
 * Nada é enviado ao lead e nenhum dado externo é coletado (ver
 * dossie-pre-reuniao-config.ts). Falha aqui nunca desfaz a captação:
 * quem chama trata o erro.
 */

function textoOuNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function objeto(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

/** Primeiro valor presente entre as fontes, nas chaves dadas. */
function primeiroTexto(
  fontes: Record<string, unknown>[],
  chaves: string[]
): string | null {
  for (const fonte of fontes) {
    for (const chave of chaves) {
      const valor = textoOuNull(fonte[chave]);
      if (valor) return valor;
    }
  }
  return null;
}

export async function gerarDossiePreReuniao(
  organizationId: string,
  contactId: string,
  submissionId?: string,
  agora: Date = new Date()
): Promise<boolean> {
  if (!lerConfigDossie().ativo) return false;
  const db = getDb();

  const [sub] = await db
    .select()
    .from(schema.leadSubmission)
    .where(
      and(
        eq(schema.leadSubmission.organizationId, organizationId),
        eq(schema.leadSubmission.contactId, contactId),
        submissionId ? eq(schema.leadSubmission.submissionId, submissionId) : undefined
      )
    )
    .orderBy(desc(schema.leadSubmission.receivedAt))
    .limit(1);
  if (!sub) return false;

  const [contato] = await db
    .select({
      name: schema.contact.name,
      email: schema.contact.email,
      ficha: schema.contact.ficha,
      archivedAt: schema.contact.archivedAt,
    })
    .from(schema.contact)
    .where(
      and(eq(schema.contact.organizationId, organizationId), eq(schema.contact.id, contactId))
    )
    .limit(1);
  if (!contato || contato.archivedAt) return false;

  const [atividade] = await db
    .select({ data: schema.commercialActivity.data })
    .from(schema.commercialActivity)
    .where(
      and(
        eq(schema.commercialActivity.organizationId, organizationId),
        eq(schema.commercialActivity.contactId, contactId),
        eq(schema.commercialActivity.submissionId, sub.submissionId)
      )
    )
    .limit(1);

  const answers = objeto(sub.answers);
  const dadosAtividade = objeto(atividade?.data);
  const fichaAtividade = objeto(dadosAtividade.ficha);
  const fichaContato = objeto(contato.ficha);
  // A ficha do contato só entra se for desta submissão (ou sem marca): não
  // mistura concorrente de uma solicitação antiga com o dossiê da nova.
  const fichaContatoDaSubmissao =
    !fichaContato.diagnostico_submissao ||
    fichaContato.diagnostico_submissao === sub.submissionId
      ? fichaContato
      : {};

  const fontes = [answers, dadosAtividade, fichaAtividade, fichaContatoDaSubmissao];
  const concorrentes = extrairConcorrentes(fontes);
  if (!temConcorrentes(concorrentes)) return false;

  const source = objeto(sub.source);
  const texto = textoDossiePreReuniao({
    submissionId: sub.submissionId,
    concorrentes,
    resumo: {
      nome: textoOuNull(answers.name) ?? contato.name,
      empresa: primeiroTexto(fontes, ["company", "diagnostico_empresa"]),
      segmento: primeiroTexto(fontes, ["segment", "diagnostico_segmento"]),
      cidade: primeiroTexto(fontes, ["city", "diagnostico_cidade", "region", "diagnostico_regiao"]),
      objetivo: primeiroTexto(fontes, ["goal", "diagnostico_objetivo"]),
      servico: primeiroTexto(fontes, ["service", "diagnostico_servico"]),
      anuncios: primeiroTexto(fontes, ["ads", "diagnostico_anuncios"]),
      orcamento: primeiroTexto(fontes, ["budget", "diagnostico_orcamento"]),
      prazo: primeiroTexto(fontes, ["timing", "diagnostico_prazo"]),
      origem:
        source.canal_captacao === "meta_lead_ads"
          ? "Meta Lead Ads"
          : (textoOuNull(source.utm_source) ??
            textoOuNull(source.utm_campaign) ??
            textoOuNull(source.page_path)),
      recebidoEm: sub.receivedAt,
    },
  });
  if (!texto) return false;

  const conversa = await garantirConversaFormulario(organizationId, contactId, agora);
  if (!conversa) return false;
  const marcador = marcadorDossie(sub.submissionId, concorrentes);

  const criada = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`dossie-pre-reuniao:${conversa.id}`}))`
    );
    const [existente] = await tx
      .select({ id: schema.conversationNote.id })
      .from(schema.conversationNote)
      .where(
        and(
          eq(schema.conversationNote.organizationId, organizationId),
          eq(schema.conversationNote.conversationId, conversa.id),
          like(schema.conversationNote.texto, `%${marcador}%`)
        )
      )
      .limit(1);
    if (existente) return false;
    await tx.insert(schema.conversationNote).values({
      id: newId("conversationNote"),
      organizationId,
      conversationId: conversa.id,
      authorUserId: null,
      texto,
      createdAt: agora,
    });
    await tx
      .update(schema.conversation)
      .set({
        unreadCount: sql`${schema.conversation.unreadCount} + 1`,
        updatedAt: agora,
      })
      .where(eq(schema.conversation.id, conversa.id));
    return true;
  });
  if (criada) {
    publish(organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: conversa.id } },
    });
  }
  return criada;
}
