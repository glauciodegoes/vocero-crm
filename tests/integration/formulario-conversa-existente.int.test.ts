import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { garantirConversaFormulario } from "@/server/formulario/conversa";

const org = "org_c4_conversa_regressao";
const contact = "ct_c4_conversa_regressao";
const conversation = "cv_c4_conversa_regressao";
const db = () => getDb();

beforeAll(async () => {
  if (!String(process.env.DATABASE_URL).includes("restauracao")) throw new Error("Exige banco isolado restaurado");
  await db().insert(schema.organization).values({ id: org, name: "Regressão isolada", slug: org });
  await db().insert(schema.contact).values({ id: contact, organizationId: org, name: "Fixture", channel: "whatsapp", waIdentity: "5500000000981", phone: "5500000000981" });
  await db().insert(schema.conversation).values({
    id: conversation, organizationId: org, contactId: contact, channel: "whatsapp",
    isTest: false, aiEnabled: true, unreadCount: 3, handoffReason: "manual_reply",
  });
});
afterAll(async () => {
  await db().execute(sql`delete from organization where id = ${org}`);
});
describe("formulário em contato com WhatsApp preexistente", () => {
  it("cria uma conversa de formulário sem alterar a conversa WhatsApp, mesmo sob concorrência", async () => {
    const [before] = await db().select().from(schema.conversation).where(eq(schema.conversation.id, conversation));
    const replies = await Promise.all(Array.from({ length: 3 }, () => garantirConversaFormulario(org, contact)));
    expect(replies.every((r) => r?.id && r.id !== conversation)).toBe(true);
    expect(replies.filter((r) => r?.criada)).toHaveLength(1);
    expect(replies.filter((r) => !r?.criada)).toHaveLength(2);
    const after = await db().select().from(schema.conversation).where(eq(schema.conversation.contactId, contact));
    expect(after).toHaveLength(2);
    expect(after.find((c) => c.id === conversation)).toEqual(before);
    expect(after.find((c) => c.channel === "formulario")).toMatchObject({
      aiEnabled: false,
      handoffAt: expect.any(Date),
      unreadCount: 1,
      isTest: false,
    });
  });
});
