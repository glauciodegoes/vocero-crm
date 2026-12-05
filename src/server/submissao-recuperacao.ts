import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { cicloParaChegada } from "@/server/ciclos";
import { createLeadForContact } from "@/server/inbox/lead-activity";
import { eventIdCaptacao } from "@/server/attribution/conversions";
import { gravarComEventoCanonico } from "@/server/lead-submission-evento";

export type SubmissaoRecuperada = { contactId: string; leadId: string | null; cicloId: string };

/**
 * Recuperação de falha parcial (P0.5): o contato WhatsApp com esta identidade já existe na
 * organização (a queda ocorreu depois de gravá-lo), mas a submissão não foi gravada.
 *
 * Recupera SOMENTE nesse caso exato: mesma organização, canal e identidade; submissão ausente;
 * event_id (se informado) ainda não usado na organização. Reaproveita o lead existente do contato
 * (não cria segundo lead) e liga a submissão ao ciclo comercial da chegada (não cria oportunidade
 * nova por reenvio). Qualquer outra situação devolve null e a rota segue o fluxo normal.
 */
export async function recuperarSubmissaoParcial(input: {
  organizationId: string;
  phone: string;
  submissionId: string;
  eventId?: string | null;
  source: Record<string, unknown>;
  consent: Record<string, unknown>;
  answers: Record<string, unknown>;
}): Promise<SubmissaoRecuperada | null> {
  const db = getDb();
  const org = input.organizationId;

  const [contato] = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(and(eq(schema.contact.organizationId, org), eq(schema.contact.channel, "whatsapp"), eq(schema.contact.waIdentity, input.phone)))
    .limit(1);
  if (!contato) return null;

  const [submissaoExistente] = await db
    .select({ id: schema.leadSubmission.id })
    .from(schema.leadSubmission)
    .where(and(eq(schema.leadSubmission.organizationId, org), eq(schema.leadSubmission.submissionId, input.submissionId)))
    .limit(1);
  if (submissaoExistente) return null;

  if (input.eventId) {
    const [eventoUsado] = await db
      .select({ id: schema.leadSubmission.id })
      .from(schema.leadSubmission)
      .where(and(eq(schema.leadSubmission.organizationId, org), eq(schema.leadSubmission.eventId, input.eventId)))
      .limit(1);
    if (eventoUsado) return null;
  }

  const [leadExistente] = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(and(eq(schema.lead.organizationId, org), eq(schema.lead.contactId, contato.id)))
    .orderBy(desc(schema.lead.createdAt))
    .limit(1);
  const leadId = leadExistente?.id ?? (await createLeadForContact({ organizationId: org, contactId: contato.id, source: "sistema" }))?.id ?? null;

  const cicloId = await cicloParaChegada(org, contato.id);
  try {
    await gravarComEventoCanonico(eventIdCaptacao(org, cicloId), (eventId) =>
      db.insert(schema.leadSubmission).values({
        id: newId("leadsub"),
        organizationId: org,
        submissionId: input.submissionId,
        eventId,
        commercialCycleId: cicloId,
        contactId: contato.id,
        leadId,
        source: input.source,
        consent: input.consent,
        answers: input.answers,
      })
    );
  } catch (err) {
    // Corrida com outro reenvio do mesmo evento ou submissão: quem ganhou já gravou.
    if (String((err as { code?: string; cause?: { code?: string } })?.cause?.code ?? (err as { code?: string })?.code ?? "") === "23505") return null;
    throw err;
  }
  return { contactId: contato.id, leadId, cicloId };
}
