import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { publish } from "@/server/events/bus";

/** Texto exato aprovado para o visitante quando o atendimento automático falha. */
export const TEXTO_FALLBACK =
  "Obrigada pelo seu contato! 😊 Neste momento, nosso atendimento automático está temporariamente indisponível. Vou encaminhar sua conversa para nossa equipe. Você pode continuar por aqui ou deixar seu contato para receber um retorno.";
export const TEXTO_TRANSFERENCIA =
  "Certo! Vou encaminhar sua conversa para a nossa equipe. Você pode continuar por aqui.";
/** Espera máxima por uma resposta da IA antes de avisar o visitante. */
export const ESPERA_IA_MS = Number(process.env.WEBCHAT_AI_TIMEOUT_MS ?? 90000);

/**
 * Depois de uma falha do provedor, a Sophia não é reativada nem anunciada por
 * este período. Evita o ciclo transferência → "voltei" → falha → transferência.
 */
export const COOLDOWN_PROVEDOR_MS = Number(process.env.WEBCHAT_COOLDOWN_PROVEDOR_MS ?? 10 * 60 * 1000);

/** Campos da conversa para registrar uma falha do provedor (cooldown incluído). */
export function marcaErroProveedor(agora: Date) {
  return {
    aiEnabled: false,
    handoffAt: agora,
    handoffReason: "error" as const,
    aiPausedUntil: new Date(agora.getTime() + COOLDOWN_PROVEDOR_MS),
    updatedAt: agora,
  };
}

/** Estados do atendimento exibidos ao visitante. */
export type EstadoAtendimento =
  | "sophia"
  | "sophia_indisponivel"
  | "aguardando_equipe"
  | "equipe_em_andamento";

/**
 * Decide o estado a mostrar. "equipe_em_andamento" exige uma saída de operador
 * (origin operator/manual) depois do traspaso; nunca só pelo traspaso.
 */
export function estadoAtendimento(p: {
  aiEnabled: boolean;
  handoffAt: Date | null;
  handoffReason: string | null;
  aiPausedUntil: Date | null;
  operadorDepoisDoTraspaso: boolean;
  agora: Date;
}): EstadoAtendimento {
  if (p.handoffAt === null) return p.aiEnabled ? "sophia" : "aguardando_equipe";
  if (p.operadorDepoisDoTraspaso) return "equipe_em_andamento";
  const emCooldown = p.aiPausedUntil !== null && p.agora.getTime() < p.aiPausedUntil.getTime();
  if (p.handoffReason === "error" && emCooldown) return "sophia_indisponivel";
  return "aguardando_equipe";
}

/** Só devolve à Sophia fora do cooldown de falha do provedor. */
export function podeDevolverSophia(p: { aiPausedUntil: Date | null; handoffReason: string | null; agora: Date }): boolean {
  const emCooldown = p.aiPausedUntil !== null && p.agora.getTime() < p.aiPausedUntil.getTime();
  return !(p.handoffReason === "error" && emCooldown);
}

/**
 * Decide, sem tocar no banco, se a IA ficou sem responder a última mensagem do
 * visitante por tempo demais. Só vale com a IA ativa e uma entrada sem saída posterior.
 */
export function precisaFallbackPorEspera(p: {
  ultimaEntrada: Date | null;
  ultimaSaida: Date | null;
  aiEnabled: boolean;
  agora: Date;
  esperaMs?: number;
  /** Quando a IA foi reativada: mensagens anteriores a isso ficaram sem IA e não contam como espera. */
  iaReativadaEm?: Date | null;
}): boolean {
  if (!p.aiEnabled || !p.ultimaEntrada) return false;
  if (p.iaReativadaEm && p.ultimaEntrada.getTime() <= p.iaReativadaEm.getTime()) return false;
  if (p.ultimaSaida && p.ultimaSaida.getTime() >= p.ultimaEntrada.getTime()) return false;
  return p.agora.getTime() - p.ultimaEntrada.getTime() >= (p.esperaMs ?? ESPERA_IA_MS);
}

/**
 * Publica um aviso do sistema na conversa do webchat (origin `template`). Solo
 * actúa si el canal es webchat. Con `pausar`, deja la IA en pausa y registra el motivo.
 */
export async function registrarAvisoWebchat(input: {
  organizationId: string;
  conversationId: string;
  texto: string;
  pausar: boolean;
  motivo?: "error" | "cliente";
}): Promise<boolean> {
  const db = getDb();
  const [fila] = await db
    .select({ canal: schema.contact.channel })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id))
    .where(
      and(
        eq(schema.conversation.organizationId, input.organizationId),
        eq(schema.conversation.id, input.conversationId)
      )
    )
    .limit(1);
  if (!fila || fila.canal !== "webchat") return false;

  const ahora = new Date();
  await db.insert(schema.message).values({
    id: newId("message"),
    organizationId: input.organizationId,
    conversationId: input.conversationId,
    waMessageId: `wcsys:${newId("message")}`,
    direction: "out",
    type: "text",
    text: input.texto,
    status: "sent",
    origin: "template",
    aiGenerated: false,
  });
  if (input.pausar) {
    await db
      .update(schema.conversation)
      .set(
        (input.motivo ?? "error") === "error"
          ? marcaErroProveedor(ahora)
          : { aiEnabled: false, handoffAt: ahora, handoffReason: input.motivo ?? "cliente", updatedAt: ahora }
      )
      .where(eq(schema.conversation.id, input.conversationId));
  }
  publish(input.organizationId, {
    type: "conversation.updated",
    data: { conversation: { id: input.conversationId } },
  });
  return true;
}

/** Última entrada y última salida de una conversación (para la espera de la IA). */
export async function ultimosInstantes(organizationId: string, conversationId: string) {
  const db = getDb();
  const base = (dir: "in" | "out") =>
    db
      .select({ at: schema.message.createdAt })
      .from(schema.message)
      .where(
        and(
          eq(schema.message.organizationId, organizationId),
          eq(schema.message.conversationId, conversationId),
          eq(schema.message.direction, dir)
        )
      )
      .orderBy(desc(schema.message.createdAt))
      .limit(1);
  const [entrada] = await base("in");
  const [salida] = await base("out");
  return { ultimaEntrada: entrada?.at ?? null, ultimaSaida: salida?.at ?? null };
}
