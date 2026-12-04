import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { publish } from "@/server/events/bus";
import { cicloParaChegada } from "@/server/ciclos";

/**
 * Atividades comerciais: solicitações legítimas de um contato que já tem lead.
 * Não reabre oportunidades, não altera o estágio e não toca em lead_stage_event.
 * Idempotência por (organização, submissionId): reenvio da mesma submissão não cria nada.
 */

export const ATIVIDADE_TIPOS = ["nova_solicitacao"] as const;
export const ORIGENS = ["anuncio", "organico", "referido", "conocido", "otro"] as const;

const curto = (max: number) => z.string().trim().max(max);

export const atividadeSchema = z
  .object({
    type: z.enum(ATIVIDADE_TIPOS),
    submissionId: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, "submissionId inválido"),
    source: z.enum(ORIGENS).optional(),
    channelLabel: curto(120).optional(),
    attribution: z
      .object({
        utm_source: curto(200).optional(),
        utm_medium: curto(200).optional(),
        utm_campaign: curto(300).optional(),
        utm_content: curto(300).optional(),
        utm_term: curto(300).optional(),
        gclid: curto(300).optional(),
        gbraid: curto(300).optional(),
        wbraid: curto(300).optional(),
        fbclid: curto(300).optional(),
        page_path: curto(500).optional(),
        page_url: curto(1000).optional(),
      })
      .strict()
      .optional(),
    data: z
      .object({
        name: curto(120).optional(),
        company: curto(160).optional(),
        email: z.string().trim().email().max(254).optional(),
        city: curto(120).optional(),
        segment: curto(160).optional(),
        goal: curto(200).optional(),
        ads: curto(200).optional(),
        service: curto(200).optional(),
        timing: curto(200).optional(),
        budget: curto(200).optional(),
        region: curto(200).optional(),
        locations: curto(300).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type AtividadeInput = z.infer<typeof atividadeSchema>;

export class AtividadeError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export type RegistroAtividade = {
  id: string;
  leadId: string | null;
  duplicate: boolean;
  notified: boolean;
};

/** Registra uma nova solicitação como atividade do contato (e do lead, se existir). */
export async function registrarAtividade(
  organizationId: string,
  contactId: string,
  input: AtividadeInput,
  now: Date = new Date()
): Promise<RegistroAtividade> {
  const db = getDb();

  const [contato] = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  if (!contato) throw new AtividadeError(404, "not_found", "Contacto no encontrado");

  const existente = await buscarPorSubmissao(organizationId, input.submissionId);
  if (existente) return { id: existente.id, leadId: existente.leadId, duplicate: true, notified: existente.teamNotifiedAt !== null };

  const [lead] = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(scoped(schema.lead.organizationId, organizationId, eq(schema.lead.contactId, contactId)))
    .limit(1);

  const cicloId = await cicloParaChegada(organizationId, contactId, now);

  const inserido = await db
    .insert(schema.commercialActivity)
    .values({
      id: newId("commercialActivity"),
      organizationId,
      contactId,
      leadId: lead?.id ?? null,
      cycleId: cicloId,
      type: input.type,
      submissionId: input.submissionId,
      source: input.source ?? null,
      channelLabel: input.channelLabel ?? null,
      attribution: input.attribution ?? null,
      data: input.data ?? {},
      occurredAt: now,
    })
    .onConflictDoNothing({
      target: [schema.commercialActivity.organizationId, schema.commercialActivity.submissionId],
      where: sql`${schema.commercialActivity.submissionId} is not null`,
    })
    .returning({ id: schema.commercialActivity.id });

  if (inserido.length === 0) {
    // Corrida com outro envio da mesma submissão: o outro já registrou.
    const vencedor = await buscarPorSubmissao(organizationId, input.submissionId);
    if (!vencedor) throw new AtividadeError(409, "conflict", "Submissão em processamento");
    return { id: vencedor.id, leadId: vencedor.leadId, duplicate: true, notified: vencedor.teamNotifiedAt !== null };
  }

  const id = inserido[0]!.id;
  // Sinalização à equipe: falha de notificação não desfaz o registro; fica sem team_notified_at para nova tentativa.
  let notified = false;
  try {
    publish(organizationId, { type: "activity.new", data: { contactId, leadId: lead?.id ?? null, activityId: id } });
    await db
      .update(schema.commercialActivity)
      .set({ teamNotifiedAt: new Date() })
      .where(eq(schema.commercialActivity.id, id));
    notified = true;
  } catch {
    notified = false;
  }
  return { id, leadId: lead?.id ?? null, duplicate: false, notified };
}

async function buscarPorSubmissao(organizationId: string, submissionId: string) {
  const [fila] = await getDb()
    .select({
      id: schema.commercialActivity.id,
      leadId: schema.commercialActivity.leadId,
      teamNotifiedAt: schema.commercialActivity.teamNotifiedAt,
    })
    .from(schema.commercialActivity)
    .where(
      and(
        eq(schema.commercialActivity.organizationId, organizationId),
        eq(schema.commercialActivity.submissionId, submissionId)
      )
    )
    .limit(1);
  return fila ?? null;
}

/** Lista as atividades de um contato da organização (somente leitura). */
export async function listarAtividades(organizationId: string, contactId: string) {
  return getDb()
    .select({
      id: schema.commercialActivity.id,
      type: schema.commercialActivity.type,
      leadId: schema.commercialActivity.leadId,
      source: schema.commercialActivity.source,
      channelLabel: schema.commercialActivity.channelLabel,
      occurredAt: schema.commercialActivity.occurredAt,
      teamNotifiedAt: schema.commercialActivity.teamNotifiedAt,
    })
    .from(schema.commercialActivity)
    .where(
      and(
        eq(schema.commercialActivity.organizationId, organizationId),
        eq(schema.commercialActivity.contactId, contactId)
      )
    )
    .orderBy(schema.commercialActivity.occurredAt);
}
