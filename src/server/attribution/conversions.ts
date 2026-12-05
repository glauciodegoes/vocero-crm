import { createHash } from "node:crypto";
import { and, desc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { sendBusinessMessagingEvent, sendWebsiteEvent } from "@/lib/meta/capi";
import { getCredentialsByOrg } from "@/server/whatsapp/credentials";
import { atribucionEnabled } from "@/server/attribution/flag";
import { getCapiSettings } from "@/server/attribution/settings";
import { getAttributionForConversation } from "@/server/attribution/store";

/**
 * 016 — Reporte de conversiones a Meta.
 *
 * Tres reglas duras, y ninguna es opcional:
 *
 * 1. **Dedup en la base**, no en el código: la fila se inserta ANTES de hablar
 *    con Meta, con `ON CONFLICT DO NOTHING` sobre (org, conversación, evento).
 *    A Meta no se le puede des-enviar una compra.
 * 2. **Best-effort absoluto**: nada de lo que pase aquí —Meta caído, token
 *    vencido, dataset sin configurar— puede impedir que el lead se mueva de
 *    etapa. Se registra el desenlace y se sigue.
 * 3. **Todo intento deja rastro**: `sent`, `failed` o `skipped` con el motivo
 *    escrito. Las filas `skipped` son la respuesta a "¿por qué este lead no
 *    aparece en Meta?", que sin ellas se contesta adivinando.
 */

/** Los dos eventos que Vocero emite (nombres del catálogo de Meta, tal cual). */
export const QUALIFIED_EVENT = "QualifiedLead";
export const PURCHASE_EVENT = "Purchase";

const NO_CLID_REASON =
  "sin ctwa_clid: la conversación no vino de un anuncio de WhatsApp";
const NOT_CONFIGURED_REASON =
  "atribución no configurada: falta el dataset de Meta o la conexión de WhatsApp";

type EmitOutcome = "sent" | "failed" | "skipped" | "dedup" | "error";

/**
 * Reporta un evento de una conversación. Público para que un fork pueda emitir
 * los suyos (p. ej. el espejo `InitiateCheckout` que documenta la guía) sin
 * reimplementar el dedup ni el manejo del acuse.
 */
export async function emitConversion(
  organizationId: string,
  conversationId: string,
  eventName: string,
  customData?: Record<string, unknown>,
  commercialCycleId: string | null = null
): Promise<EmitOutcome> {
  try {
    const db = getDb();

    // Dedup atómico por oportunidad: una conversión por ciclo y evento; sin ciclo, el índice anterior.
    const ce = schema.conversionEvent;
    const inserted = await db
      .insert(ce)
      .values({
        id: newId("conversionEvent"),
        organizationId,
        conversationId,
        eventName,
        commercialCycleId,
        eventId: eventIdEstavel(organizationId, commercialCycleId, conversationId, eventName),
        customData: customData ?? null,
        leaseUntil: new Date(Date.now() + LEASE_ENVIO_MS),
      })
      .onConflictDoNothing(
        commercialCycleId
          ? {
              target: [ce.organizationId, ce.commercialCycleId, ce.eventName],
              where: sql`${ce.commercialCycleId} is not null`,
            }
          : {
              target: [ce.organizationId, ce.conversationId, ce.eventName],
              where: sql`${ce.commercialCycleId} is null`,
            }
      )
      .returning();

    const event = inserted[0];
    if (!event) return "dedup";

    return enviarEvento(event);
  } catch (err) {
    // Best-effort absoluto: ni siquiera un fallo de la base puede tumbar a
    // quien nos llamó (mover un lead de etapa).
    console.warn(`[capi] emitConversion(${eventName}) falló: ${err}`);
    return "error";
  }
}

type FilaConversion = typeof schema.conversionEvent.$inferSelect;

/**
 * Envía una fila ya insertada (status pending/failed) y deja su desenlace.
 * Lo usan la emisión inicial y el reenvío de fallidas; no crea filas.
 */
async function enviarEvento(event: FilaConversion): Promise<EmitOutcome> {
  const db = getDb();
  const { organizationId, conversationId } = event;

  // Guarda fail-closed: só envia com CONVERSOES_ENVIO=real explícito. Ausente, simulado ou inválido = skipped.
  // Não grava "sent": a linha fica skipped com o motivo, para não haver conversão fictícia.
  if (process.env.CONVERSOES_ENVIO !== "real") {
    const motivo = process.env.CONVERSOES_ENVIO === "simulado" ? MOTIVO_AMBIENTE_SIMULADO : MOTIVO_ENVIO_NAO_HABILITADO;
    await db
      .update(schema.conversionEvent)
      .set({ status: "skipped", error: motivo, leaseUntil: null })
      .where(eq(schema.conversionEvent.id, event.id));
    return "skipped";
  }

  // Consentimento de campanhas (decisão P05): nenhum evento publicitário sem consentimento registrado e válido,
  // também no modo real. Bloqueado = skipped definitivo; não é reenviado depois de mudança de preferência.
  const bloqueio = await bloqueioPorConsentimento(event);
  if (bloqueio) {
    await db
      .update(schema.conversionEvent)
      .set({ status: "skipped", error: bloqueio, leaseUntil: null })
      .where(eq(schema.conversionEvent.id, event.id));
    return "skipped";
  }

  const attribution = await getAttributionForConversation(organizationId, conversationId);
  const settings = await getCapiSettings(organizationId);
  const credentials = await getCredentialsByOrg(organizationId);

  // Caminho 1: conversa com ctwa_clid (anúncio de WhatsApp) — business_messaging, como antes.
  if (attribution?.ctwaClid && settings && credentials) {
    return enviarBusinessMessaging(event, attribution, settings, credentials);
  }

  // Caminho 2: origem website (formulário do site) sem ctwa_clid — evento web, com consentimento de campanhas.
  if (!attribution?.ctwaClid && settings) {
    // Qualificação não vai ao Meta pelo site: o Lead web é a captação. Evita contar a mesma pessoa duas vezes.
    if (event.eventName === QUALIFIED_EVENT) {
      await db
        .update(schema.conversionEvent)
        .set({ status: "skipped", attributionId: null, error: MOTIVO_QUALIFICACAO_WEB, leaseUntil: null })
        .where(eq(schema.conversionEvent.id, event.id));
      return "skipped";
    }
    const origem = await origemWebsite(event);
    if (!origem.ok) {
      await db
        .update(schema.conversionEvent)
        .set({ status: "skipped", attributionId: null, error: origem.motivo, leaseUntil: null })
        .where(eq(schema.conversionEvent.id, event.id));
      return "skipped";
    }
    return enviarWebsite(event, settings, origem);
  }

  await db
    .update(schema.conversionEvent)
    .set({
      status: "skipped",
      attributionId: attribution?.id ?? null,
      error: !attribution?.ctwaClid ? NO_CLID_REASON : NOT_CONFIGURED_REASON,
      leaseUntil: null,
    })
    .where(eq(schema.conversionEvent.id, event.id));
  return "skipped";
}

/**
 * Pura e exportada: motivo pelo qual o consentimento registrado no formulário não autoriza envio publicitário
 * (null = autorizado). Valores só são aceitos como `true` estrito; ausente, inválido ou recusado bloqueia.
 */
export function motivoBloqueioConsentimento(consent: unknown): string | null {
  const c = (consent ?? {}) as Record<string, unknown>;
  if (c.privacy_acknowledged !== true) {
    return "consentimento de privacidade ausente ou inválido: envio publicitário bloqueado";
  }
  if (c.campaigns !== true) {
    return "consentimento de campanhas ausente, inválido ou recusado: envio publicitário bloqueado";
  }
  return null;
}

/** Resolve o consentimento do formulário mais recente do contato da conversa. Sem formulário = bloqueado. */
async function bloqueioPorConsentimento(event: FilaConversion): Promise<string | null> {
  const db = getDb();
  const conv = await db
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(eq(schema.conversation.id, event.conversationId))
    .limit(1);
  const contactId = conv[0]?.contactId ?? null;
  if (!contactId) return "contato da conversa não encontrado: envio publicitário bloqueado";

  const subs = await db
    .select({ consent: schema.leadSubmission.consent })
    .from(schema.leadSubmission)
    .where(and(eq(schema.leadSubmission.organizationId, event.organizationId), eq(schema.leadSubmission.contactId, contactId)))
    .orderBy(
      sql`(${schema.leadSubmission.commercialCycleId} = ${event.commercialCycleId ?? null}) desc nulls last`,
      desc(schema.leadSubmission.receivedAt)
    )
    .limit(1);
  if (!subs[0]) return "sem formulário com consentimento registrado: envio publicitário bloqueado";
  return motivoBloqueioConsentimento(subs[0].consent);
}

const MOTIVO_QUALIFICACAO_WEB =
  "qualificação de origem web não enviada: o evento web de captação é Lead (sem contagem dupla)";

const MOTIVO_AMBIENTE_SIMULADO =
  "ambiente de homologação (CONVERSOES_ENVIO=simulado): envio real bloqueado";
const MOTIVO_ENVIO_NAO_HABILITADO = "envio real não habilitado (CONVERSOES_ENVIO ausente ou diferente de real): fail-closed";

/** Nome do evento web: o evento de captação do site é "Lead"; a compra segue "Purchase". */
function nomeEventoWeb(eventName: string): string {
  return eventName;
}

/** Nome do evento de captação do site (o mesmo no navegador e no servidor). */
export const LEAD_CAPTACAO_EVENT = "Lead";

/**
 * event_id canônico da captação de uma oportunidade: depende só do ciclo comercial e do evento.
 * É o mesmo id que o CRM devolve na criação e que o navegador usa no dataLayer e no Pixel.
 */
export function eventIdCaptacao(organizationId: string, commercialCycleId: string): string {
  return eventIdEstavel(organizationId, commercialCycleId, "", LEAD_CAPTACAO_EVENT);
}

/** Dispara o Lead de captação de uma conversa do formulário (idempotente por oportunidade). */
export function emitirLeadCaptacao(organizationId: string, conversationId: string, commercialCycleId: string) {
  return emitConversion(organizationId, conversationId, LEAD_CAPTACAO_EVENT, undefined, commercialCycleId);
}

type OrigemWeb =
  | { ok: true; eventSourceUrl: string; phone: string | null; email: string | null }
  | { ok: false; motivo: string };

/**
 * Resolve a origem web de uma conversão sem ctwa_clid. Exige, no formulário do contato:
 * consentimento de privacidade, consentimento de CAMPANHAS (rastreamento publicitário — distinto do
 * consentimento de contato) e URL de origem do site. Ausência de qualquer um = não envia, sem presumir.
 */
async function origemWebsite(event: FilaConversion): Promise<OrigemWeb> {
  const db = getDb();
  const conv = await db
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(eq(schema.conversation.id, event.conversationId))
    .limit(1);
  const contactId = conv[0]?.contactId ?? null;
  if (!contactId) return { ok: false, motivo: `${NO_CLID_REASON}; contato da conversa não encontrado` };

  const subs = await db
    .select()
    .from(schema.leadSubmission)
    .where(and(eq(schema.leadSubmission.organizationId, event.organizationId), eq(schema.leadSubmission.contactId, contactId)))
    .orderBy(
      sql`(${schema.leadSubmission.commercialCycleId} = ${event.commercialCycleId ?? null}) desc nulls last`,
      desc(schema.leadSubmission.receivedAt)
    )
    .limit(1);
  const sub = subs[0];
  if (!sub) return { ok: false, motivo: `${NO_CLID_REASON}; sem formulário do site associado ao contato` };

  const consent = (sub.consent ?? {}) as Record<string, unknown>;
  if (consent.privacy_acknowledged !== true) {
    return { ok: false, motivo: "sin ctwa_clid: formulario sin reconocimiento de privacidad registrado; no se envía" };
  }
  if (consent.campaigns !== true) {
    return { ok: false, motivo: "sin ctwa_clid: sin consentimiento de campañas registrado; evento web no enviado" };
  }
  const source = (sub.source ?? {}) as Record<string, unknown>;
  const url = typeof source.page_url === "string" ? source.page_url : "";
  if (!url.startsWith("https://gd5.com.br/")) {
    return { ok: false, motivo: "sin ctwa_clid: URL de origen del formulario ausente o fuera del sitio" };
  }
  const answers = (sub.answers ?? {}) as Record<string, unknown>;
  const phone = typeof answers.phone === "string" ? answers.phone : null;
  const email = typeof answers.email === "string" ? answers.email : null;
  if (!phone && !email) return { ok: false, motivo: "sin ctwa_clid: sin teléfono ni e-mail para identificar el evento web" };
  return { ok: true, eventSourceUrl: url, phone, email };
}

async function enviarBusinessMessaging(
  event: FilaConversion,
  attribution: { id: string; ctwaClid: string | null },
  settings: { datasetId: string; token: string },
  credentials: { wabaId: string }
): Promise<EmitOutcome> {
  const { eventName, conversationId } = event;
  try {
    const ack = await sendBusinessMessagingEvent({
      datasetId: settings.datasetId,
      token: settings.token,
      event: {
        eventName,
        eventTime: Math.floor(Date.now() / 1000),
        ctwaClid: attribution.ctwaClid!,
        wabaId: credentials.wabaId,
        customData: event.customData ?? undefined,
        eventId: event.eventId ?? undefined,
      },
    });
    await marcarEnviada(event.id, attribution.id, ack.fbTraceId);
    return "sent";
  } catch (err) {
    await marcarFalha(event.id, attribution.id, err);
    console.warn(`[capi] fallo al reportar ${eventName} de ${conversationId}: ${err}`);
    return "failed";
  }
}

async function enviarWebsite(
  event: FilaConversion,
  settings: { datasetId: string; token: string },
  origem: { eventSourceUrl: string; phone: string | null; email: string | null }
): Promise<EmitOutcome> {
  try {
    const ack = await sendWebsiteEvent({
      datasetId: settings.datasetId,
      token: settings.token,
      event: {
        eventName: nomeEventoWeb(event.eventName),
        eventTime: Math.floor(Date.now() / 1000),
        eventId: event.eventId ?? "",
        eventSourceUrl: origem.eventSourceUrl,
        phone: origem.phone,
        email: origem.email,
        customData: event.customData ?? undefined,
      },
    });
    await marcarEnviada(event.id, null, ack.fbTraceId);
    return "sent";
  } catch (err) {
    await marcarFalha(event.id, null, err);
    console.warn(`[capi] fallo al reportar web ${event.eventName} de ${event.conversationId}: ${err}`);
    return "failed";
  }
}

async function marcarEnviada(id: string, attributionId: string | null, fbTraceId: string | null) {
  await getDb()
    .update(schema.conversionEvent)
    .set({ status: "sent", attributionId, sentAt: new Date(), fbTraceId, error: null, leaseUntil: null })
    .where(eq(schema.conversionEvent.id, id));
}

async function marcarFalha(id: string, attributionId: string | null, err: unknown) {
  const classe = classificarErroEnvio(err);
  await getDb()
    .update(schema.conversionEvent)
    .set({
      status: "failed",
      attributionId,
      error: `[${classe}] ${err instanceof Error ? err.message : String(err)}`,
      leaseUntil: null,
    })
    .where(eq(schema.conversionEvent.id, id));
}

/**
 * Ventana de reenvio: 24 h desde a criação da conversão. Dentro dela o mesmo `event_id`
 * é reenviado; fora dela a conversão fica `failed` para revisão manual (não se envia algo antigo).
 */
export const VENTANA_REENVIO_HORAS = 24;
/** Lease do envio: tempo máximo que um worker pode segurar uma linha antes de ela virar órfã. */
export const LEASE_ENVIO_MS = 2 * 60 * 1000;

/**
 * Classifica o erro do envio para decidir o reenvio:
 * - `permanente`: Meta recusou o evento (token inválido, 4xx de validação, 200 com events_received=0).
 *   Não é reenviada, para não insistir em algo que vai falhar de novo.
 * - `ambigua`: timeout ou conexão cortada; o evento pode ter sido aceito. Reenvia com o MESMO
 *   event_id, para que a deduplicação do Meta impeça a dupla contagem.
 * - `temporaria`: erro de servidor ou rede; reenvia.
 */
export function classificarErroEnvio(err: unknown): "permanente" | "ambigua" | "temporaria" {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (/events_received=0|bloqueado|token|oauth|\b(400|401|403)\b|inválid|invalid|no está en el catálogo/.test(msg)) return "permanente";
  if (/timeout|timed out|econnreset|socket hang up|aborted/.test(msg)) return "ambigua";
  return "temporaria";
}

/** Identificador estável por oportunidade (ou conversa, sem ciclo) e evento: igual em retries e recuperações. */
export function eventIdEstavel(
  organizationId: string,
  commercialCycleId: string | null,
  conversationId: string,
  eventName: string
): string {
  const chave = [organizationId, commercialCycleId ?? `conv:${conversationId}`, eventName].join("|");
  return `gd5c-${createHash("sha256").update(chave).digest("hex").slice(0, 32)}`;
}

/**
 * Reenvia conversões `failed` (não permanentes) e linhas `pending` órfãs (lease vencido) da
 * organização, dentro da janela. Claim atômico com lease: duas execuções concorrentes não
 * enviam a mesma linha. `sent` nunca é reenviada.
 */
export async function reenviarConversoesFalhas(
  organizationId: string,
  limite = 20
): Promise<{ tentadas: number; enviadas: number; falharam: number; orfasReclamadas: number }> {
  const db = getDb();
  const ce = schema.conversionEvent;
  const agora = sql`now()`;
  const janela = sql`${ce.createdAt} > now() - interval '${sql.raw(String(VENTANA_REENVIO_HORAS))} hours'`;
  const candidatas = await db
    .select()
    .from(ce)
    .where(
      and(
        eq(ce.organizationId, organizationId),
        isNull(ce.sentAt),
        janela,
        or(
          and(eq(ce.status, "failed"), sql`(${ce.error} is null or ${ce.error} not like '[permanente]%')`),
          and(eq(ce.status, "pending"), or(isNull(ce.leaseUntil), lte(ce.leaseUntil, agora)))
        )
      )
    )
    .orderBy(ce.createdAt)
    .limit(limite);

  let tentadas = 0;
  let enviadas = 0;
  let falharam = 0;
  let orfasReclamadas = 0;
  for (const c of candidatas) {
    const orfa = c.status === "pending";
    const reclamada = await db
      .update(ce)
      .set({ status: "pending", leaseUntil: new Date(Date.now() + LEASE_ENVIO_MS) })
      .where(
        and(
          eq(ce.id, c.id),
          isNull(ce.sentAt),
          orfa
            ? and(eq(ce.status, "pending"), or(isNull(ce.leaseUntil), lte(ce.leaseUntil, agora)))
            : eq(ce.status, "failed")
        )
      )
      .returning();
    if (!reclamada[0]) continue;
    tentadas++;
    if (orfa) orfasReclamadas++;
    const desenlace = await enviarEvento(reclamada[0]);
    if (desenlace === "sent") enviadas++;
    if (desenlace === "failed") falharam++;
  }
  return { tentadas, enviadas, falharam, orfasReclamadas };
}

/**
 * `custom_data` de un `Purchase` a partir del monto del trato. Pura y exportada
 * para fijar en un test la conversión centavos → unidades: Meta espera unidades
 * de la moneda (450.50) y la base guarda centavos enteros (45050).
 *
 * Sin monto (o en cero) devuelve solo la etapa: la venta se cuenta igual, pero
 * sin precio. Mandar `value: 0` no significa "no sé cuánto" — le enseña al
 * optimizador que las ventas de este negocio valen nada.
 */
export function purchaseCustomData(amount: {
  amountCents: number | null;
  currency: string | null;
}): Record<string, unknown> {
  const base = { lead_stage: "won" };
  if (amount.amountCents === null || amount.amountCents <= 0) return base;
  return {
    ...base,
    value: amount.amountCents / 100,
    ...(amount.currency ? { currency: amount.currency } : {}),
  };
}

/**
 * Punto de entrada desde la puerta única de etapas.
 *
 * Vive aquí y no en `stage-history.ts` para que aquel archivo siga siendo lo
 * que dice ser: la puerta que escribe `stage_id`. Y cuelga de esa puerta —y no
 * de donde el bot escribe la ficha, como en el fork del que viene esta idea—
 * porque así reportan IGUAL los cuatro caminos que mueven un lead: el dueño
 * arrastrando, el agente incluido, un cerebro externo por `/api/bot/*` y
 * cualquier quinto camino que alguien agregue mañana.
 */
export async function reportStageChange(input: {
  organizationId: string;
  leadId: string;
  contactId: string;
  toStageId: string;
  toStageKind: "open" | "won" | "lost";
}): Promise<void> {
  if (!atribucionEnabled()) return;

  try {
    const settings = await getCapiSettings(input.organizationId);
    const isQualified =
      settings?.qualifiedStageId != null &&
      settings.qualifiedStageId === input.toStageId;
    const isWon = input.toStageKind === "won";
    if (!isQualified && !isWon) return;

    const db = getDb();
    // La conversación REAL del contacto (índice único parcial: una por
    // contacto). Las del Laboratorio (`is_test`) no entran aquí — mismo
    // guardrail que el sender: una conversación de prueba jamás toca el
    // mundo real.
    const rows = await db
      .select({
        conversationId: schema.conversation.id,
        amountCents: schema.lead.amountCents,
        currency: schema.lead.currency,
      })
      .from(schema.lead)
      .innerJoin(
        schema.conversation,
        and(
          eq(schema.conversation.organizationId, schema.lead.organizationId),
          eq(schema.conversation.contactId, schema.lead.contactId),
          eq(schema.conversation.isTest, false)
        )
      )
      .where(
        scoped(
          schema.lead.organizationId,
          input.organizationId,
          eq(schema.lead.id, input.leadId)
        )
      )
      .limit(1);

    const row = rows[0];
    // Sin conversación de WhatsApp no hay `ctwa_clid` posible ni nada que
    // atribuir (p. ej. un prospecto capturado a mano que nunca escribió).
    if (!row) return;

    // Oportunidad: el ciclo más reciente del contacto (en una compra ya fue cerrado en la misma transacción).
    const [ultimoCiclo] = await db
      .select({ id: schema.commercialCycle.id })
      .from(schema.commercialCycle)
      .where(
        scoped(
          schema.commercialCycle.organizationId,
          input.organizationId,
          eq(schema.commercialCycle.contactId, input.contactId)
        )
      )
      .orderBy(desc(schema.commercialCycle.openedAt))
      .limit(1);
    const cicloId = ultimoCiclo?.id ?? null;

    if (isWon) {
      await emitConversion(
        input.organizationId,
        row.conversationId,
        PURCHASE_EVENT,
        purchaseCustomData(row),
        cicloId
      );
      return;
    }

    await emitConversion(
      input.organizationId,
      row.conversationId,
      QUALIFIED_EVENT,
      { lead_stage: "qualified" },
      cicloId
    );
  } catch (err) {
    console.warn(`[capi] reportStageChange(${input.leadId}) falló: ${err}`);
  }
}

/* ---------------- Actividad reciente (solo lectura) ---------------- */

export type ConversionActivityRow = {
  id: string;
  conversationId: string;
  eventName: string;
  /** Nombre del contacto; null si la conversación ya no existe. */
  contactName: string | null;
  /** Titular del anuncio de origen, si se capturó. */
  adHeadline: string | null;
  status: "pending" | "sent" | "failed" | "skipped";
  /** Momento a mostrar: el envío si ocurrió, si no la creación. */
  at: string;
  fbTraceId: string | null;
  error: string | null;
};

/** Tope duro: es un panel de monitoreo, no un export. */
const ACTIVITY_MAX_LIMIT = 50;
export const ACTIVITY_DEFAULT_LIMIT = 25;

/** Pura y exportada para probar el fallback de fecha sin tocar la base. */
export function toConversionActivityRow(row: {
  id: string;
  conversationId: string;
  eventName: string;
  status: "pending" | "sent" | "failed" | "skipped";
  error: string | null;
  fbTraceId: string | null;
  sentAt: Date | null;
  createdAt: Date;
  contactName: string | null;
  adHeadline: string | null;
}): ConversionActivityRow {
  return {
    id: row.id,
    conversationId: row.conversationId,
    eventName: row.eventName,
    contactName: row.contactName,
    adHeadline: row.adHeadline,
    status: row.status,
    at: (row.sentAt ?? row.createdAt).toISOString(),
    fbTraceId: row.fbTraceId,
    error: row.error,
  };
}

/** Últimas conversiones de la organización, la más reciente primero. */
export async function listConversionActivity(
  organizationId: string,
  limit = ACTIVITY_DEFAULT_LIMIT
): Promise<ConversionActivityRow[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: schema.conversionEvent.id,
      conversationId: schema.conversionEvent.conversationId,
      eventName: schema.conversionEvent.eventName,
      status: schema.conversionEvent.status,
      error: schema.conversionEvent.error,
      fbTraceId: schema.conversionEvent.fbTraceId,
      sentAt: schema.conversionEvent.sentAt,
      createdAt: schema.conversionEvent.createdAt,
      contactName: schema.contact.name,
      adHeadline: schema.adAttribution.headline,
    })
    .from(schema.conversionEvent)
    .leftJoin(
      schema.conversation,
      eq(schema.conversation.id, schema.conversionEvent.conversationId)
    )
    .leftJoin(
      schema.contact,
      eq(schema.contact.id, schema.conversation.contactId)
    )
    .leftJoin(
      schema.adAttribution,
      eq(schema.adAttribution.conversationId, schema.conversionEvent.conversationId)
    )
    .where(scoped(schema.conversionEvent.organizationId, organizationId))
    .orderBy(desc(schema.conversionEvent.createdAt))
    .limit(Math.min(Math.max(limit, 1), ACTIVITY_MAX_LIMIT));

  return rows.map(toConversionActivityRow);
}
