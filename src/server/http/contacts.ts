import { cicloParaChegada } from "@/server/ciclos";
import { eventIdCaptacao } from "@/server/attribution/conversions";
import { gravarComEventoCanonico } from "@/server/lead-submission-evento";
import { recuperarSubmissaoParcial } from "@/server/submissao-recuperacao";
import { alertarLeadFormulario } from "@/server/formulario/primeiro-contato";
import { gerarDossiePreReuniao } from "@/server/formulario/dossie-pre-reuniao";
import { conSesion } from "@/server/http/compartido";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { normalizeMx } from "@/lib/meta/client";
import { digitsOnly, normalizeText } from "@/lib/search";
import { serializeContact } from "@/server/contacts";
import { createLeadForContact } from "@/server/inbox/lead-activity";


/**
 * Búsqueda tolerante en SQL, espejo de `matchesQuery` del cliente:
 * - nombre sin acentos ni mayúsculas (`translate`, sin depender de la
 *   extensión `unaccent`, que exigiría privilegios en la BD);
 * - teléfono por DÍGITOS, para poder teclearlo como se ve ("+52 555 000…").
 */
const UNACCENT_FROM = "áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ";
const UNACCENT_TO = "aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC";

export const GET = conSesion(async (session, req: Request) => {
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim();
  const stage = url.searchParams.get("stage")?.trim();
  const includeArchived = url.searchParams.get("archived") === "true";

  const db = getDb();

  // Etapa de cada contacto en una consulta aparte: una subconsulta
  // correlacionada aquí choca con el `id` de `lead` ("column reference id is
  // ambiguous"), y un join duplicaría contactos con más de un lead.
  const leadStages = await db
    .select({
      contactId: schema.lead.contactId,
      stageName: schema.pipelineStage.name,
      priority: schema.lead.priority,
    })
    .from(schema.lead)
    .innerJoin(
      schema.pipelineStage,
      eq(schema.pipelineStage.id, schema.lead.stageId)
    )
    .where(scoped(schema.lead.organizationId, session.organizationId));
  const stageByContact = new Map(
    leadStages.map((r) => [r.contactId, r.stageName])
  );
  const priorityByContact = new Map(
    leadStages.map((r) => [r.contactId, r.priority])
  );

  const qDigits = q ? digitsOnly(q) : "";
  // El patrón viaja normalizado igual que la columna, y con los comodines de
  // LIKE escapados para que un "%" tecleado no liste todo.
  const qLike = q ? normalizeText(q).replace(/[\\%_]/g, "\\$&") : "";
  const search =
    q && q.length > 0
      ? or(
          sql`lower(translate(${schema.contact.name}, ${UNACCENT_FROM}, ${UNACCENT_TO}))
              like ${`%${qLike}%`}`,
          // Un dígito suelto barrería el directorio entero: mínimo 3.
          qDigits.length >= 3
            ? sql`regexp_replace(coalesce(${schema.contact.phone}, ''), '\\D', '', 'g')
                  like ${`%${qDigits}%`}`
            : undefined
        )
      : undefined;

  // El filtro de etapa se aplica ANTES del límite: si no, un contacto de la
  // etapa buscada podría quedar fuera por el corte de 200.
  const stageContactIds = stage
    ? leadStages.filter((r) => r.stageName === stage).map((r) => r.contactId)
    : null;
  if (stageContactIds?.length === 0) return Response.json({ contacts: [] });

  const rows = await db
    .select()
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        session.organizationId,
        search,
        stageContactIds ? inArray(schema.contact.id, stageContactIds) : undefined
      )
    )
    .orderBy(desc(schema.contact.updatedAt))
    .limit(200);

  const contacts = rows
    .filter((c) => includeArchived || !c.archivedAt)
    .map((c) =>
      serializeContact(
        c,
        stageByContact.get(c.id) ?? null,
        priorityByContact.get(c.id) ?? null
      )
    );
  return Response.json({ contacts });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /**
   * EXIGE código de país. Un número local crearía un contacto que jamás casaría
   * con los mensajes entrantes —Meta siempre manda la identidad completa— y el
   * dueño acabaría con dos fichas de la misma persona. No se asume un país:
   * diez dígitos son válidos en varios, y asumir mal produce un número
   * silenciosamente equivocado.
   */
  phone: z
    .string()
    .trim()
    .regex(/^\d{7,15}$/, "Teléfono en dígitos, con código de país (ej. 5215512345678)"),
  notes: z.string().max(4000).optional(),
  source: z.enum(["anuncio", "organico", "referido", "conocido", "otro"]).optional(),
  /** Etapa inicial del lead; si no viene, la primera abierta del tablero. */
  stageId: z.string().min(1).optional(),
  /** Correo del prospecto (formulario). Opcional. */
  email: z.string().trim().email().max(254).optional(),
  /** Empresa del prospecto; se guarda al inicio de las notas. */
  company: z.string().trim().max(160).optional(),
  /** Concorrentes citados pelo lead (três + aspiracional): dossiê pré-reunião. */
  competitor_1: z.string().trim().max(160).optional(),
  competitor_2: z.string().trim().max(160).optional(),
  competitor_3: z.string().trim().max(160).optional(),
  competitor_aspirational: z.string().trim().max(160).optional(),
  /**
   * Identificador único de la submisión (UUID o similar). Reenviar el mismo id
   * devuelve el resultado anterior y no crea otro contacto ni otro lead.
   */
  submissionId: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, "submissionId inválido").optional(),
  eventId: z.string().trim().regex(/^[A-Za-z0-9:-]{8,80}$/, "eventId inválido").optional(),
  /** Atribución comercial tal como llegó (UTMs, GCLID, FBCLID, página, origen). */
  attribution: z
    .object({
      utm_source: z.string().max(200).optional(),
      utm_medium: z.string().max(200).optional(),
      utm_campaign: z.string().max(300).optional(),
      utm_content: z.string().max(300).optional(),
      utm_term: z.string().max(300).optional(),
      gclid: z.string().max(300).optional(),
      gbraid: z.string().max(300).optional(),
      wbraid: z.string().max(300).optional(),
      fbclid: z.string().max(300).optional(),
      form_id: z.string().max(120).optional(),
      landing_page_id: z.string().max(120).optional(),
      page_path: z.string().max(500).optional(),
      page_url: z.string().max(1000).optional(),
      entry_page_path: z.string().max(500).optional(),
    })
    .strict()
    .optional(),
  /** Consentimiento LGPD tal como lo aceptó la persona. */
  consent: z
    .object({
      privacy_acknowledged: z.literal(true),
      privacy_version: z.string().max(60),
      campaigns: z.boolean(),
      promotional: z.boolean(),
    })
    .strict()
    .optional(),
});

export const POST = conSesion(async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const orgId = session.organizationId;

  // Idempotencia: un submissionId ya recibido devuelve el resultado anterior.
  // Deduplicação do evento: o mesmo eventId (ou submissionId) não cria segundo contato, lead nem oportunidade.
  if (body.data.submissionId || body.data.eventId) {
    const criterio = body.data.submissionId
      ? eq(schema.leadSubmission.submissionId, body.data.submissionId)
      : eq(schema.leadSubmission.eventId, body.data.eventId!);
    const previa = await db
      .select({ contactId: schema.leadSubmission.contactId, leadId: schema.leadSubmission.leadId })
      .from(schema.leadSubmission)
      .where(and(eq(schema.leadSubmission.organizationId, orgId), criterio))
      .limit(1);
    if (previa[0]) {
      return Response.json(
        { code: "already_received", contact: { id: previa[0].contactId }, lead: { id: previa[0].leadId } },
        { status: 200 }
      );
    }
  }

  // 003: la identidad WhatsApp se deriva del teléfono normalizado.
  const phone = normalizeMx(body.data.phone);

  // Recuperación de falha parcial (P0.5): contato ya gravado sin su submissión. Caso exacto; el resto sigue igual.
  if (body.data.submissionId) {
    const recuperada = await recuperarSubmissaoParcial({
      organizationId: orgId,
      phone,
      submissionId: body.data.submissionId,
      eventId: body.data.eventId ?? null,
      source: (body.data.attribution ?? {}) as Record<string, unknown>,
      consent: (body.data.consent ?? {}) as Record<string, unknown>,
      answers: {
        name: body.data.name,
        company: body.data.company ?? null,
        email: body.data.email ?? null,
        phone,
        competitor_1: body.data.competitor_1 ?? null,
        competitor_2: body.data.competitor_2 ?? null,
        competitor_3: body.data.competitor_3 ?? null,
        competitor_aspirational: body.data.competitor_aspirational ?? null,
      },
    });
    if (recuperada) {
      return Response.json({ code: "recovered", contact: { id: recuperada.contactId }, lead: { id: recuperada.leadId } }, { status: 200 });
    }
  }
  const notasBase = body.data.notes ?? "";
  const notas = body.data.company
    ? `Empresa: ${body.data.company}${notasBase ? "\n" + notasBase : ""}`
    : notasBase || null;
  const inserted = await db
    .insert(schema.contact)
    .values({
      id: newId("contact"),
      organizationId: orgId,
      name: body.data.name,
      phone,
      waIdentity: phone,
      email: body.data.email ?? null,
      notes: notas,
      source: body.data.source ?? null,
    })
    // El canal entra en el target porque entra en el índice único desde 014
    // (`contact_org_channel_identity_uq`). Postgres exige que el ON CONFLICT
    // nombre EXACTAMENTE las columnas de un índice existente: sin `channel`,
    // el alta manual falla con "no unique or exclusion constraint matching".
    .onConflictDoNothing({
      target: [
        schema.contact.organizationId,
        schema.contact.channel,
        schema.contact.waIdentity,
      ],
    })
    .returning();
  if (!inserted[0]) {
    return apiError(409, "duplicate", "Ya existe un contacto con ese teléfono");
  }

  // Y su lead: un contacto sin lead es invisible en el Pipeline, que es la
  // pantalla donde se trabaja el embudo. Dar de alta a alguien y no verlo ahí
  // es la mitad de la función.
  const lead = await createLeadForContact({
    organizationId: session.organizationId,
    contactId: inserted[0].id,
    stageId: body.data.stageId,
    source: "dueno",
    actorUserId: session.userId,
  });
  if (!lead) {
    return apiError(
      422,
      "no_stage",
      "El tablero no tiene etapas abiertas donde colocar al prospecto"
    );
  }

  let eventIdCanonico: string | null = null;
  if (body.data.submissionId) {
    // Oportunidade: a chegada entra no ciclo aberto do contato ou abre um novo (regra de ciclos.ts).
    const cicloId = await cicloParaChegada(orgId, inserted[0].id);
    eventIdCanonico = eventIdCaptacao(orgId, cicloId);
    try {
      const contatoId = inserted[0].id;
      await gravarComEventoCanonico(eventIdCanonico, (eventId) =>
        db.insert(schema.leadSubmission).values({
          id: newId("leadsub"),
          organizationId: orgId,
          submissionId: body.data.submissionId!,
          eventId,
          commercialCycleId: cicloId,
          contactId: contatoId,
          leadId: lead.id,
          source: (body.data.attribution ?? {}) as Record<string, unknown>,
          consent: (body.data.consent ?? {}) as Record<string, unknown>,
          answers: {
        name: body.data.name,
        company: body.data.company ?? null,
        email: body.data.email ?? null,
        phone,
        competitor_1: body.data.competitor_1 ?? null,
        competitor_2: body.data.competitor_2 ?? null,
        competitor_3: body.data.competitor_3 ?? null,
        competitor_aspirational: body.data.competitor_aspirational ?? null,
      },
        })
      );
    } catch (err) {
      // Carrera con el mismo submissionId: otra petición ganó la inserción.
      if (!String((err as { code?: string })?.code ?? "").startsWith("23505")) throw err;
    }
    // Primeiro contato: conversa do formulário + alerta interno com SLA.
    // Nada é enviado ao lead; falha do alerta não desfaz a captação.
    await alertarLeadFormulario(orgId, inserted[0].id, body.data.submissionId).catch(
      () => false
    );
    await gerarDossiePreReuniao(orgId, inserted[0].id, body.data.submissionId).catch(
      () => false
    );
  }

  return Response.json(
    { contact: serializeContact(inserted[0]), lead: { id: lead.id }, eventId: eventIdCanonico },
    { status: 201 }
  );
});
