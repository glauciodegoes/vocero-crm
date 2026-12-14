import { and, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { publish } from "@/server/events/bus";
import { cicloParaChegada } from "@/server/ciclos";
import { garantirConversaFormulario } from "@/server/formulario/conversa";
import { alertarLeadFormulario } from "@/server/formulario/primeiro-contato";
import { gerarDossiePreReuniao } from "@/server/formulario/dossie-pre-reuniao";
import { emitirLeadCaptacao, eventIdCaptacao } from "@/server/attribution/conversions";
import { gravarComEventoCanonico } from "@/server/lead-submission-evento";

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
        // Concorrentes citados pelo lead (três + aspiracional "ovos de ouro"):
        // alimentam o dossiê pré-reunião; aliases em português aceitos.
        competitor_1: curto(160).optional(),
        competitor_2: curto(160).optional(),
        competitor_3: curto(160).optional(),
        competitor_aspirational: curto(160).optional(),
        concorrente_1: curto(160).optional(),
        concorrente_2: curto(160).optional(),
        concorrente_3: curto(160).optional(),
        concorrente_aspiracional: curto(160).optional(),
      })
      .strict()
      .optional(),
    consent: z
      .object({
        privacy_acknowledged: z.boolean().optional(),
        privacy_version: curto(64).optional(),
        campaigns: z.boolean().optional(),
        promotional: z.boolean().optional(),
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
  /** event_id canônico da oportunidade (ciclo atual); null quando não há submissão. */
  eventId: string | null;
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
  if (!contato) throw new AtividadeError(404, "not_found", "Contato não encontrado");

  const existente = await buscarPorSubmissao(organizationId, input.submissionId);
  if (existente) {
    // Reenvio: garante a oportunidade (submissão + Lead) de atividades criadas antes desta regra. Idempotente.
    const eventId = await resolverOportunidadeExistente(organizationId, contactId, existente, input, now);
    return { id: existente.id, leadId: existente.leadId, duplicate: true, notified: existente.teamNotifiedAt !== null, eventId };
  }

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
    const eventId = await resolverOportunidadeExistente(organizationId, contactId, vencedor, input, now);
    return { id: vencedor.id, leadId: vencedor.leadId, duplicate: true, notified: vencedor.teamNotifiedAt !== null, eventId };
  }

  // Oportunidade desta submissão: submissão no ciclo atual + um único Lead elegível (ver registrarOportunidade).
  const eventId = await registrarOportunidade(organizationId, contactId, lead?.id ?? null, cicloId, input, now);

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
  return { id, leadId: lead?.id ?? null, duplicate: false, notified, eventId };
}

/**
 * Abertura legítima de oportunidade: grava a submissão no ciclo informado e, somente quando ela é nova,
 * emite o Lead elegível desse ciclo (não depende de a conversa já existir nem de ser criada aqui).
 * Idempotente por (organização, submissionId) e, na emissão, pela unicidade (organização, ciclo, evento).
 * Devolve o event_id canônico do ciclo para o chamador (site) usar no navegador.
 */
async function registrarOportunidade(
  organizationId: string,
  contactId: string,
  leadId: string | null,
  cicloId: string,
  input: AtividadeInput,
  now: Date
): Promise<string> {
  const db = getDb();
  const novos = await gravarComEventoCanonico(eventIdCaptacao(organizationId, cicloId), (eventId) =>
    db
      .insert(schema.leadSubmission)
      .values({
        id: newId("leadsub"),
        organizationId,
        submissionId: input.submissionId,
        eventId,
        commercialCycleId: cicloId,
        contactId,
        leadId,
        source: (input.attribution ?? {}) as Record<string, unknown>,
        consent: (input.consent ?? {}) as Record<string, unknown>,
        answers: {
          name: input.data?.name ?? null,
          company: input.data?.company ?? null,
          email: input.data?.email ?? null,
          phone: null,
          competitor_1: input.data?.competitor_1 ?? input.data?.concorrente_1 ?? null,
          competitor_2: input.data?.competitor_2 ?? input.data?.concorrente_2 ?? null,
          competitor_3: input.data?.competitor_3 ?? input.data?.concorrente_3 ?? null,
          competitor_aspirational:
            input.data?.competitor_aspirational ?? input.data?.concorrente_aspiracional ?? null,
        },
      })
      .onConflictDoNothing({
        target: [schema.leadSubmission.organizationId, schema.leadSubmission.submissionId],
      })
      .returning({ id: schema.leadSubmission.id })
  );
  if (novos.length > 0) {
    const conversa = await garantirConversaFormulario(organizationId, contactId, now);
    if (conversa) void emitirLeadCaptacao(organizationId, conversa.id, cicloId);
    // Primeiro contato: alerta interno imediato com SLA (nada é enviado ao lead).
    await alertarLeadFormulario(organizationId, contactId, input.submissionId, now).catch(
      () => false
    );
    // Dossiê pré-reunião se o lead citou concorrentes (nota interna; nada ao lead).
    await gerarDossiePreReuniao(organizationId, contactId, input.submissionId, now).catch(
      () => false
    );
  }
  return eventIdCaptacao(organizationId, cicloId);
}

/**
 * Recupera a oportunidade de uma atividade já existente (criada antes da regra de oportunidade).
 * Só associa a um ciclo que cubra a data em que a atividade ocorreu; nunca cria ciclo retroativo.
 * Sem ciclo que cubra a data, devolve null: a atividade continua registrada, sem Lead novo.
 */
async function resolverOportunidadeExistente(
  organizationId: string,
  contactId: string,
  existente: { id: string; leadId: string | null; cycleId: string | null; occurredAt: Date },
  input: AtividadeInput,
  now: Date
): Promise<string | null> {
  let cicloId = existente.cycleId;
  if (!cicloId) {
    cicloId = await cicloQueCobre(organizationId, contactId, existente.occurredAt);
    if (!cicloId) return null;
    // Idempotente: só grava se ainda não houver ciclo (reenvios concorrentes não sobrescrevem).
    await getDb()
      .update(schema.commercialActivity)
      .set({ cycleId: cicloId })
      .where(and(eq(schema.commercialActivity.id, existente.id), isNull(schema.commercialActivity.cycleId)));
  }
  return registrarOportunidade(organizationId, contactId, existente.leadId, cicloId, input, now);
}

async function cicloQueCobre(organizationId: string, contactId: string, instante: Date): Promise<string | null> {
  const c = schema.commercialCycle;
  const [ciclo] = await getDb()
    .select({ id: c.id })
    .from(c)
    .where(
      scoped(
        c.organizationId,
        organizationId,
        and(eq(c.contactId, contactId), lte(c.openedAt, instante), or(isNull(c.closedAt), gt(c.closedAt, instante)))
      )
    )
    .orderBy(desc(c.openedAt))
    .limit(1);
  return ciclo?.id ?? null;
}

async function buscarPorSubmissao(organizationId: string, submissionId: string) {
  const [fila] = await getDb()
    .select({
      id: schema.commercialActivity.id,
      leadId: schema.commercialActivity.leadId,
      cycleId: schema.commercialActivity.cycleId,
      occurredAt: schema.commercialActivity.occurredAt,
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
