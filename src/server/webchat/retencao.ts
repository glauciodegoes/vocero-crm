import { and, eq, lt, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { limiteRetencao, RETENCAO_DIAS } from "@/server/webchat/protecoes";

/**
 * Expurgo do histórico do webchat após RETENCAO_DIAS. Remove somente mensagens de
 * conversas do canal webchat e sessões de visitante vencidas há mais que o prazo.
 * Não remove contatos, leads, conversas nem registros de outros canais.
 */
export async function expurgarWebchatAntigo(organizationId: string, agora: Date = new Date()) {
  const db = getDb();
  const corte = limiteRetencao(agora, RETENCAO_DIAS);
  const conversas = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.conversation.contactId, schema.contact.id))
    .where(and(eq(schema.conversation.organizationId, organizationId), eq(schema.contact.channel, "webchat")));
  const ids = conversas.map((c) => c.id);
  let mensagens = 0;
  if (ids.length) {
    const removidas = await db
      .delete(schema.message)
      .where(and(eq(schema.message.organizationId, organizationId), inArray(schema.message.conversationId, ids), lt(schema.message.createdAt, corte)))
      .returning({ id: schema.message.id });
    mensagens = removidas.length;
  }
  const sessoes = await db
    .delete(schema.webchatSession)
    .where(and(eq(schema.webchatSession.organizationId, organizationId), lt(schema.webchatSession.expiresAt, corte)))
    .returning({ id: schema.webchatSession.id });
  return { corte: corte.toISOString(), diasRetencao: RETENCAO_DIAS, mensagensRemovidas: mensagens, sessoesRemovidas: sessoes.length };
}
