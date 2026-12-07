import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { publish } from "@/server/events/bus";

/**
 * Lead do formulário na caixa de entrada, sem mensagens e sem disparos.
 *
 * Uma conversa real por contato. Conversas existentes, inclusive WhatsApp, são preservadas. Cria-se uma conversa de formulário na primeira captação; novas solicitações
 * e a segunda etapa reutilizam a mesma conversa. A IA permanece desligada e o envio é recusado
 * (ver prepareSend). Concorrência controlada por lock transacional, sem nova constraint no banco.
 */
export async function garantirConversaFormulario(
  organizationId: string,
  contactId: string,
  agora: Date = new Date()
): Promise<{ id: string; criada: boolean } | null> {
  const db = getDb();
  return db.transaction(async (tx) => {
    // Serializa criações concorrentes para o mesmo contato (sem duplicidade).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`formulario:${organizationId}:${contactId}`}))`);

    const [contato] = await tx
      .select({ id: schema.contact.id })
      .from(schema.contact)
      .where(and(eq(schema.contact.organizationId, organizationId), eq(schema.contact.id, contactId)))
      .limit(1);
    if (!contato) return null;

    const [existente] = await tx
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(
        and(
          eq(schema.conversation.organizationId, organizationId),
          eq(schema.conversation.contactId, contactId),
          eq(schema.conversation.channel, "formulario"),
          eq(schema.conversation.isTest, false)
        )
      )
      .limit(1);
    if (existente) return { id: existente.id, criada: false };

    const id = newId("conversation");
    await tx.insert(schema.conversation).values({
      id,
      organizationId,
      contactId,
      channel: "formulario",
      aiEnabled: false,
      handoffAt: agora,
      handoffReason: null,
      unreadCount: 1,
      isTest: false,
      createdAt: agora,
      updatedAt: agora,
    });
    return { id, criada: true };
  }).then((r) => {
    if (r?.criada) publish(organizationId, { type: "conversation.updated", data: { conversation: { id: r.id } } });
    return r;
  });
}
