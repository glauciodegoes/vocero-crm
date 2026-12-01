import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { publish } from "@/server/events/bus";

/** Texto exato aprovado para o visitante quando o atendimento automático falha. */
export const TEXTO_FALLBACK =
  "Obrigada pelo seu contato! 😊 Neste momento, nosso atendimento automático está temporariamente indisponível. Vou encaminhar sua conversa para nossa equipe. Você pode continuar por aqui ou deixar seu contato para receber um retorno.";
export const TEXTO_TRANSFERENCIA =
  "Certo! Vou encaminhar sua conversa para a nossa equipe. Você pode continuar por aqui.";
export const TEXTO_DEVOLUCAO = "Voltei! Sou a Sophia e posso continuar seu atendimento por aqui.";

/** Espera máxima por uma resposta da IA antes de avisar o visitante. */
export const ESPERA_IA_MS = Number(process.env.WEBCHAT_AI_TIMEOUT_MS ?? 90000);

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
}): boolean {
  if (!p.aiEnabled || !p.ultimaEntrada) return false;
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
      .set({
        aiEnabled: false,
        handoffAt: ahora,
        handoffReason: input.motivo ?? "error",
        updatedAt: ahora,
      })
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
