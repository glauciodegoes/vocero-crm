import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { ingestInboundMessage } from "@/server/inbox/ingest";
import { and as andSql, count as countSql, eq as eqSql, gte as gteSql } from "drizzle-orm";
import {
  intervaloSuficiente,
  cotaIAEsgotada,
  COTA_IA_DIA,
} from "@/server/webchat/protecoes";
import {
  TEXTO_FALLBACK,
  TEXTO_TRANSFERENCIA,
  estadoAtendimento,
  podeDevolverSophia,
  precisaFallbackPorEspera,
  registrarAvisoWebchat,
  ultimosInstantes,
} from "@/server/webchat/avisos";
import {
  CupoWebchat,
  WEBCHAT,
  crearSesion,
  organizacionDelWebchat,
  resolverSesion,
} from "@/server/webchat/sesion";

/** Versión del aviso de privacidad que el visitante acepta (se guarda con la sesión). */
export const VERSION_AVISO = "gd5-webchat-2026-11-30";
export const AVISO_WEBCHAT =
  "Antes de começarmos, informamos que suas mensagens poderão ser armazenadas e processadas por inteligência artificial para fins de atendimento. Consulte nossa Política de Privacidade.";

const ORIGENES = (process.env.WEBCHAT_ORIGINS ?? "https://gd5.com.br")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

export function cabeceras(req: Request): Record<string, string> {
  const origen = req.headers.get("origin") ?? "";
  const h: Record<string, string> = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
    "Cache-Control": "no-store",
  };
  if (ORIGENES.includes(origen)) h["Access-Control-Allow-Origin"] = origen;
  return h;
}

function respuesta(req: Request, status: number, body: unknown): Response {
  return Response.json(body, { status, headers: cabeceras(req) });
}

export function preflight(req: Request): Response {
  return new Response(null, { status: 204, headers: cabeceras(req) });
}

function ipDe(req: Request): string | null {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || req.headers.get("x-real-ip") || null;
}

function tokenDe(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

const txt = (max: number) => z.string().trim().max(max).optional();

const sessionSchema = z.object({
  consent: z.object({
    privacy_acknowledged: z.literal(true),
    notice_version: z.literal(VERSION_AVISO),
    campaigns: z.boolean().optional(),
    promotional: z.boolean().optional(),
  }),
  source: z
    .object({
      page_url: txt(1000),
      page_path: txt(500),
      referrer: txt(1000),
      utm_source: txt(200),
      utm_medium: txt(200),
      utm_campaign: txt(300),
      utm_content: txt(300),
      utm_term: txt(300),
      gclid: txt(300),
      fbclid: txt(300),
    })
    .optional(),
});

const mensajeSchema = z.object({
  text: z.string().trim().min(1).max(WEBCHAT.maxCaracteres),
  clientMessageId: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/),
});

async function cuerpo<T extends z.ZodTypeAny>(req: Request, esquema: T): Promise<z.infer<T> | null> {
  try {
    const json = await req.json();
    const r = esquema.safeParse(json);
    return r.success ? (r.data as z.infer<T>) : null;
  } catch {
    return null;
  }
}

function errorDeCupo(req: Request, e: unknown): Response | null {
  if (!(e instanceof CupoWebchat)) return null;
  if (e.codigo === "sesion_invalida") return respuesta(req, 401, { code: "sesion_invalida" });
  if (e.codigo === "sesion_agotada") return respuesta(req, 429, { code: "sesion_agotada" });
  return respuesta(req, 429, { code: e.codigo });
}

export async function handleSession(req: Request): Promise<Response> {
  const org = await organizacionDelWebchat();
  if (!org) return respuesta(req, 503, { code: "sin_organizacion" });
  const datos = await cuerpo(req, sessionSchema);
  if (!datos) return respuesta(req, 422, { code: "validacion" });
  try {
    const sesion = await crearSesion({
      organizationId: org,
      origin: req.headers.get("origin"),
      ip: ipDe(req),
      source: (datos.source ?? {}) as Record<string, unknown>,
      consent: { ...datos.consent, recorded_at: new Date().toISOString() },
    });
    return respuesta(req, 201, {
      token: sesion.token,
      expiresAt: sesion.expiresAt.toISOString(),
      assistente: { nome: "Sophia", tipo: "assistente virtual", aviso: AVISO_WEBCHAT },
    });
  } catch (e) {
    return errorDeCupo(req, e) ?? respuesta(req, 500, { code: "error_interno" });
  }
}

async function conversacionDeSesion(org: string, sesionId: string, identity: string) {
  const db = getDb();
  const [contacto] = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(
      and(
        eq(schema.contact.organizationId, org),
        eq(schema.contact.channel, "webchat"),
        eq(schema.contact.waIdentity, identity)
      )
    )
    .limit(1);
  if (!contacto) return null;
  const [conv] = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(and(eq(schema.conversation.organizationId, org), eq(schema.conversation.contactId, contacto.id)))
    .limit(1);
  if (conv) {
    await db
      .update(schema.webchatSession)
      .set({ contactId: contacto.id, conversationId: conv.id })
      .where(eq(schema.webchatSession.id, sesionId));
  }
  return conv ?? null;
}

export async function handleMessage(req: Request): Promise<Response> {
  const org = await organizacionDelWebchat();
  if (!org) return respuesta(req, 503, { code: "sin_organizacion" });
  try {
    const sesion = await resolverSesion(org, tokenDe(req));
    if (sesion.messagesCount >= WEBCHAT.maxMensajesSesion) {
      return respuesta(req, 429, { code: "sesion_agotada" });
    }
    const datos = await cuerpo(req, mensajeSchema);
    if (!datos) return respuesta(req, 422, { code: "validacion" });

    // Intervalo mínimo entre mensagens do mesmo visitante (anti-abuso).
    const convAtual = await conversacionDeSesion(org, sesion.id, sesion.identity);
    if (convAtual) {
      const { ultimaEntrada } = await ultimosInstantes(org, convAtual.id);
      if (!intervaloSuficiente(ultimaEntrada, new Date())) {
        return respuesta(req, 429, { code: "muito_rapido" });
      }
    }

    // Cota global diária de respostas da IA (todos os canais). Ao esgotar, a IA
    // não é acionada: a conversa vai para atendimento humano com aviso ao visitante.
    const desde = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [linhaCota] = await getDb()
      .select({ usadas: countSql() })
      .from(schema.message)
      .where(andSql(eqSql(schema.message.organizationId, org), eqSql(schema.message.aiGenerated, true), gteSql(schema.message.createdAt, desde)));
    const cotaEsgotada = cotaIAEsgotada(Number(linhaCota?.usadas ?? 0), COTA_IA_DIA);
    if (cotaEsgotada && convAtual) {
      await getDb()
        .update(schema.conversation)
        .set({ aiEnabled: false, handoffAt: new Date(), handoffReason: "error", updatedAt: new Date() })
        .where(eqSql(schema.conversation.id, convAtual.id));
    }

    // Idempotencia: el mismo clientMessageId no crea otro mensaje (waMessageId único).
    await ingestInboundMessage({
      organizationId: org,
      identity: { identity: sesion.identity, channel: "webchat", phone: null, waUserId: null, profileName: null },
      waMessageId: `wcm:${datos.clientMessageId}`,
      type: "text",
      text: datos.text,
      timestamp: new Date().toISOString(),
      threadRef: null,
    });

    if (cotaEsgotada) {
      const conv = convAtual ?? (await conversacionDeSesion(org, sesion.id, sesion.identity));
      if (conv) {
        await getDb()
          .update(schema.conversation)
          .set({ aiEnabled: false, handoffAt: new Date(), handoffReason: "error", updatedAt: new Date() })
          .where(eqSql(schema.conversation.id, conv.id));
        await registrarAvisoWebchat({ organizationId: org, conversationId: conv.id, texto: TEXTO_FALLBACK, pausar: false });
      }
    }

    await getDb()
      .update(schema.webchatSession)
      .set({ messagesCount: sesion.messagesCount + 1, lastSeenAt: new Date() })
      .where(eq(schema.webchatSession.id, sesion.id));
    await conversacionDeSesion(org, sesion.id, sesion.identity);
    return respuesta(req, 202, { ok: true });
  } catch (e) {
    return errorDeCupo(req, e) ?? respuesta(req, 500, { code: "error_interno" });
  }
}

export async function handleMessages(req: Request): Promise<Response> {
  const org = await organizacionDelWebchat();
  if (!org) return respuesta(req, 503, { code: "sin_organizacion" });
  try {
    const sesion = await resolverSesion(org, tokenDe(req));
    const conv = await conversacionDeSesion(org, sesion.id, sesion.identity);
    if (!conv) return respuesta(req, 200, { mensajes: [], ia: null });
    // Fallback independiente de la IA: si el agente no contesta a tiempo, avisa al visitante y lo pasa a una persona.
    const [estadoPrevio] = await getDb()
      .select({ aiEnabled: schema.conversation.aiEnabled, iaReativadaEm: schema.conversation.iaReativadaEm })
      .from(schema.conversation)
      .where(eq(schema.conversation.id, conv.id))
      .limit(1);
    const instantes = await ultimosInstantes(org, conv.id);
    if (
      precisaFallbackPorEspera({
        ...instantes,
        aiEnabled: estadoPrevio?.aiEnabled ?? false,
        iaReativadaEm: estadoPrevio?.iaReativadaEm ?? null,
        agora: new Date(),
      })
    ) {
      await registrarAvisoWebchat({ organizationId: org, conversationId: conv.id, texto: TEXTO_FALLBACK, pausar: true, motivo: "error" });
    }
    const url = new URL(req.url);
    const desde = url.searchParams.get("since");
    const condiciones = [eq(schema.message.conversationId, conv.id), eq(schema.message.organizationId, org)];
    if (desde && !Number.isNaN(Date.parse(desde))) {
      condiciones.push(gt(schema.message.createdAt, new Date(desde)));
    }
    const filas = await getDb()
      .select({
        id: schema.message.id,
        waMessageId: schema.message.waMessageId,
        direction: schema.message.direction,
        text: schema.message.text,
        aiGenerated: schema.message.aiGenerated,
        origin: schema.message.origin,
        createdAt: schema.message.createdAt,
      })
      .from(schema.message)
      .where(and(...condiciones))
      .orderBy(asc(schema.message.createdAt))
      .limit(200);
    const [estado] = await getDb()
      .select({
        aiEnabled: schema.conversation.aiEnabled,
        handoffAt: schema.conversation.handoffAt,
        handoffReason: schema.conversation.handoffReason,
        aiPausedUntil: schema.conversation.aiPausedUntil,
      })
      .from(schema.conversation)
      .where(eq(schema.conversation.id, conv.id))
      .limit(1);
    // Operador só conta depois do traspaso: origem operator/manual (não automática).
    let operadorDepoisDoTraspaso = false;
    if (estado?.handoffAt) {
      const [saidaHumana] = await getDb()
        .select({ id: schema.message.id })
        .from(schema.message)
        .where(
          and(
            eq(schema.message.conversationId, conv.id),
            eq(schema.message.organizationId, org),
            eq(schema.message.direction, "out"),
            gt(schema.message.createdAt, estado.handoffAt),
            inArray(schema.message.origin, ["operator", "manual"])
          )
        )
        .limit(1);
      operadorDepoisDoTraspaso = Boolean(saidaHumana);
    }
    return respuesta(req, 200, {
      mensajes: filas.map((m) => ({
        // Mensagens do visitante gravadas com clientMessageId devolvem esse mesmo id,
        // para que o widget reconheça o envio local e não o exiba de novo.
        id: m.waMessageId?.startsWith("wcm:") ? m.waMessageId.slice(4) : m.id,
        // sophia = IA; sistema = aviso automático do CRM (template); equipe = atendente humano.
        de: m.direction === "in" ? "visitante" : m.aiGenerated || m.origin === "ai" ? "sophia" : m.origin === "template" ? "sistema" : "equipe",
        texto: m.text ?? "",
        en: m.createdAt.toISOString(),
      })),
      ia: estado
        ? {
            activa: estado.aiEnabled,
            transferida: estado.handoffAt !== null,
            estado: estadoAtendimento({
              aiEnabled: estado.aiEnabled,
              handoffAt: estado.handoffAt,
              handoffReason: estado.handoffReason,
              aiPausedUntil: estado.aiPausedUntil,
              operadorDepoisDoTraspaso,
              agora: new Date(),
            }),
          }
        : null,
    });
  } catch (e) {
    return errorDeCupo(req, e) ?? respuesta(req, 500, { code: "error_interno" });
  }
}

export async function handleHandoff(req: Request, devolver: boolean): Promise<Response> {
  const org = await organizacionDelWebchat();
  if (!org) return respuesta(req, 503, { code: "sin_organizacion" });
  try {
    const sesion = await resolverSesion(org, tokenDe(req));
    const conv = await conversacionDeSesion(org, sesion.id, sesion.identity);
    if (!conv) return respuesta(req, 409, { code: "sin_conversacion" });
    const ahora = new Date();
    if (devolver) {
      // Sem anúncio: a IA só volta a responder; o widget mostra "Sophia" quando uma resposta
      // real da IA chegar. Durante o cooldown de falha do provedor, não devolve.
      const [atual] = await getDb()
        .select({ aiPausedUntil: schema.conversation.aiPausedUntil, handoffReason: schema.conversation.handoffReason })
        .from(schema.conversation)
        .where(and(eq(schema.conversation.id, conv.id), eq(schema.conversation.organizationId, org)))
        .limit(1);
      if (atual && !podeDevolverSophia({ ...atual, agora: ahora })) {
        return respuesta(req, 409, { code: "sophia_indisponivel_agora", ia: "sophia_indisponivel" });
      }
      await getDb()
        .update(schema.conversation)
        .set({ aiEnabled: true, handoffAt: null, handoffReason: null, aiPausedUntil: null, iaReativadaEm: ahora, updatedAt: ahora })
        .where(and(eq(schema.conversation.id, conv.id), eq(schema.conversation.organizationId, org)));
      return respuesta(req, 200, { ok: true, ia: "activa" });
    }
    await getDb()
      .update(schema.conversation)
      .set({ aiEnabled: false, handoffAt: ahora, handoffReason: "cliente", updatedAt: ahora })
      .where(and(eq(schema.conversation.id, conv.id), eq(schema.conversation.organizationId, org)));
    await registrarAvisoWebchat({
      organizationId: org,
      conversationId: conv.id,
      texto: TEXTO_TRANSFERENCIA,
      pausar: false,
    });
    return respuesta(req, 200, { ok: true, ia: "en_pausa" });
  } catch (e) {
    return errorDeCupo(req, e) ?? respuesta(req, 500, { code: "error_interno" });
  }
}
