import { and, asc, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { herramientasEfectivas } from "@/lib/agent-roles";
import { moveLeadToStage } from "@/server/leads/stage-history";

/**
 * 038 — El cerebro mueve la etapa del lead (`POST /api/bot/stage`).
 *
 * Es la acción `move_stage` que se fue con el agente incluido (036), con
 * reglas más cortas que las del dueño:
 *
 *   - Solo hacia adelante y solo a etapas abiertas. Ganada dispara la
 *     conversión a Meta y cuenta como venta; perdida exige un motivo. Las dos
 *     son decisión de una persona. Hacia atrás haría mentir al embudo.
 *   - Solo con la herramienta `etapa` encendida en el perfil: el CRM la hace
 *     cumplir, no confía en que el cerebro la respete.
 *   - Nunca sobre una conversación que una persona tomó.
 *
 * El movimiento pasa por `moveLeadToStage`, la única puerta que escribe
 * `stage_id`: misma etapa = `changed: false` y sin evento.
 */

export type EtapaDelPipeline = {
  id: string;
  name: string;
  position: number;
  kind: "open" | "won" | "lost";
};

/** Las abiertas que van después de la actual, en el orden del Pipeline. */
export function etapasSiguientes(
  stages: readonly EtapaDelPipeline[],
  currentStageId: string
): EtapaDelPipeline[] {
  const ordenadas = [...stages].sort((a, b) => a.position - b.position);
  const actual = ordenadas.findIndex((s) => s.id === currentStageId);
  if (actual < 0) return [];
  return ordenadas.filter((s, i) => i > actual && s.kind === "open");
}

/**
 * La etapa que pidió el cerebro: por id, luego por nombre tal cual (sin los
 * espacios de los lados) y luego sin distinguir mayúsculas. El modelo repite
 * el nombre que vio en el contexto, y a veces lo capitaliza a su manera.
 */
export function resolverEtapa<T extends { id: string; name: string }>(
  pedida: string,
  stages: readonly T[]
): T | null {
  const limpia = pedida.trim();
  if (!limpia) return null;
  return (
    stages.find((s) => s.id === limpia) ??
    stages.find((s) => s.name.trim() === limpia) ??
    stages.find((s) => s.name.trim().toLowerCase() === limpia.toLowerCase()) ??
    null
  );
}

export type ResultadoEtapa =
  | { ok: true; changed: boolean; lead: { id: string; stageName: string }; conversationId: string }
  | { ok: false; status: 404; code: "not_found" | "sin_lead"; message: string }
  | {
      ok: false;
      status: 409;
      code:
        | "ai_paused"
        | "herramienta_apagada"
        | "etapa_no_permitida"
        | "etapa_requiere_reunion"
        | "etapa_reservada_humano"
        | "etapa_requiere_reunion_agendada";
      message: string;
    }
  | { ok: false; status: 422; code: "etapa_desconocida"; message: string };

function listaParaElModelo(stages: readonly { name: string }[]): string {
  return stages.length
    ? `Você pode movê-lo para: ${stages.map((s) => s.name).join(", ")}.`
    : "Não há etapas para as quais você possa movê-lo.";
}

/** Quién puede mover el lead a una etapa, según la arquitectura aprobada (03/12/2026). */
export type PoliticaEtapaIA = "ia" | "humano" | "reuniao_agendada";

function normalizaEtapa(nombre: string): string {
  return nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Diagnóstico, Proposta, Negociação, Cliente y Perdido dependen de hechos reales
 * y de validación humana: la IA no los alcanza. "Reunião agendada" exige una cita
 * activa. Novo, Em conversa, Interessado y Qualificação quedan a la IA.
 */
export function politicaDeEtapaParaIA(nombre: string): PoliticaEtapaIA {
  const n = normalizaEtapa(nombre);
  if (/(diagnostico|proposta|negocia|cliente|perdid)/.test(n)) return "humano";
  if (n.includes("reuniao agendad")) return "reuniao_agendada";
  return "ia";
}

async function tieneReunionActiva(organizationId: string, contactId: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .select({ id: schema.booking.id })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        and(
          eq(schema.booking.contactId, contactId),
          eq(schema.booking.kind, "session"),
          eq(schema.booking.status, "agendada"),
          gte(schema.booking.scheduledAt, new Date())
        )
      )
    )
    .limit(1);
  return rows.length > 0;
}

/** Etapas que solo se alcanzan después de una reunión realizada (diagnóstico). */
export function exigeReunionRealizada(nombreEtapa: string): boolean {
  const n = nombreEtapa.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return n.includes("negocia");
}

export async function moverEtapaPorElCerebro(input: {
  organizationId: string;
  conversationId: string;
  stage: string;
}): Promise<ResultadoEtapa> {
  const db = getDb();
  const { organizationId } = input;

  const convRows = await db
    .select({
      id: schema.conversation.id,
      contactId: schema.conversation.contactId,
      aiEnabled: schema.conversation.aiEnabled,
      handoffAt: schema.conversation.handoffAt,
    })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, input.conversationId)
      )
    )
    .limit(1);
  const conv = convRows[0];
  if (!conv) {
    return { ok: false, status: 404, code: "not_found", message: "Conversa não encontrada" };
  }
  // Misma regla que `/api/bot/messages`: con una persona al frente, el
  // cerebro no toca la conversación.
  if (!conv.aiEnabled || conv.handoffAt) {
    return {
      ok: false,
      status: 409,
      code: "ai_paused",
      message: "A IA está pausada nesta conversa",
    };
  }

  const perfiles = await db
    .select({ tools: schema.agentProfile.tools })
    .from(schema.agentProfile)
    .where(scoped(schema.agentProfile.organizationId, organizationId))
    .limit(1);
  // Sin perfil, como sin configurar: todas encendidas.
  if (!herramientasEfectivas(perfiles[0]?.tools).includes("etapa")) {
    return {
      ok: false,
      status: 409,
      code: "herramienta_apagada",
      message: "A ferramenta «Mover de etapa» está desligada no perfil do agente",
    };
  }

  const [leadRows, stages] = await Promise.all([
    db
      .select({ id: schema.lead.id, stageId: schema.lead.stageId })
      .from(schema.lead)
      .where(
        scoped(schema.lead.organizationId, organizationId, eq(schema.lead.contactId, conv.contactId))
      )
      .limit(1),
    db
      .select({
        id: schema.pipelineStage.id,
        name: schema.pipelineStage.name,
        position: schema.pipelineStage.position,
        kind: schema.pipelineStage.kind,
      })
      .from(schema.pipelineStage)
      .where(scoped(schema.pipelineStage.organizationId, organizationId))
      .orderBy(asc(schema.pipelineStage.position)),
  ]);
  const lead = leadRows[0];
  if (!lead) {
    return { ok: false, status: 404, code: "sin_lead", message: "O contato não tem lead no pipeline" };
  }

  const siguientes = etapasSiguientes(stages, lead.stageId);
  const destino = resolverEtapa(input.stage, stages);
  if (!destino) {
    return {
      ok: false,
      status: 422,
      code: "etapa_desconocida",
      message: `Não existe a etapa «${input.stage.trim()}». ${listaParaElModelo(siguientes)}`,
    };
  }

  // Pedir la etapa en la que ya está no es un error: es un reintento, o el
  // modelo confirmando. La puerta lo contesta con `changed: false`.
  if (destino.id !== lead.stageId && !siguientes.some((s) => s.id === destino.id)) {
    return {
      ok: false,
      status: 409,
      code: "etapa_no_permitida",
      message: `Você não pode mover o lead para «${destino.name}»: só para frente e para etapas abertas. ${listaParaElModelo(siguientes)}`,
    };
  }

  // Protecciones del backend (no del prompt): la IA no alcanza etapas humanas,
  // y "Reunião agendada" exige una cita activa del contacto.
  if (destino.id !== lead.stageId) {
    const politica = politicaDeEtapaParaIA(destino.name);
    if (politica === "humano") {
      return {
        ok: false,
        status: 409,
        code: "etapa_reservada_humano",
        message: `«${destino.name}» é definida pela equipe humana, não pela IA.`,
      };
    }
    if (politica === "reuniao_agendada" && !(await tieneReunionActiva(organizationId, conv.contactId))) {
      return {
        ok: false,
        status: 409,
        code: "etapa_requiere_reunion_agendada",
        message: `Para passar para «${destino.name}» deve haver uma reunião agendada com o contato.`,
      };
    }
  }

  // Regla del backend, no del prompt: Negociación solo después de reunión realizada.
  if (destino.id !== lead.stageId && exigeReunionRealizada(destino.name)) {
    const realizada = await db
      .select({ id: schema.booking.id })
      .from(schema.booking)
      .where(
        scoped(
          schema.booking.organizationId,
          organizationId,
          and(
            eq(schema.booking.contactId, conv.contactId),
            eq(schema.booking.kind, "session"),
            eq(schema.booking.status, "realizada")
          )
        )
      )
      .limit(1);
    if (realizada.length === 0) {
      return {
        ok: false,
        status: 409,
        code: "etapa_requiere_reunion",
        message: `Você não pode mover o lead para «${destino.name}» antes de realizar a reunião de diagnóstico.`,
      };
    }
  }

  const res = await moveLeadToStage({
    organizationId,
    leadId: lead.id,
    toStageId: destino.id,
    source: "bot",
    extra: { lastActivityAt: new Date() },
  });
  if (!res.ok) {
    // Solo si el lead o la etapa desaparecieron entre la lectura y el
    // movimiento (el dueño borró algo en ese instante).
    return { ok: false, status: 404, code: "sin_lead", message: "O lead ou a etapa já não existem" };
  }

  return {
    ok: true,
    changed: res.changed,
    lead: { id: res.lead.id, stageName: destino.name },
    conversationId: conv.id,
  };
}

/** Lo que el contexto le enseña al cerebro: a dónde puede mover al lead. */
export async function siguientesDelLead(
  organizationId: string,
  currentStageId: string
): Promise<{ id: string; name: string }[]> {
  const stages = await getDb()
    .select({
      id: schema.pipelineStage.id,
      name: schema.pipelineStage.name,
      position: schema.pipelineStage.position,
      kind: schema.pipelineStage.kind,
    })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId));
  return etapasSiguientes(stages, currentStageId).map(({ id, name }) => ({ id, name }));
}
