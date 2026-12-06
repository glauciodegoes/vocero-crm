import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

// Rota real DELETE /api/conversations/[id]: permissão (403), confirmação ao agente (Sophia/Nea) e novo contato do mesmo número.
// Sessão simulada só no teste; rede e agente simulados (fetch). Dados fictícios, organização própria.
let papel = "member";
vi.mock("@/lib/auth/session", async (orig) => {
  const real = await orig<typeof import("@/lib/auth/session")>();
  return { ...real, requireSession: async () => ({ userId: "usr_teste_c4", organizationId: "org_teste_c4_rota", role: papel }) };
});

const db = () => getDb();
const ORG = "org_teste_c4_rota";
const PHONE = "5500000000881";
const CT = "ct_teste_c4_rota";
const CV = "cv_teste_c4_rota";

async function n(tabela: string, coluna: string, valor: string): Promise<number> {
  const r = await db().execute(sql.raw(`select count(*)::int as n from ${tabela} where ${coluna}='${valor}'`));
  return (r as unknown as { n: number }[])[0]!.n;
}
const ctx = { params: Promise.resolve({ id: CV }) };
const req = (q = "?contacto=1") => new Request(`http://x/api/conversations/${CV}${q}`, { method: "DELETE" });

beforeAll(async () => {
  process.env.BRAIN_DISPATCH_URL = "http://agente-simulado.invalid/vocero/dispatch";
  process.env.BOT_API_KEY = "x".repeat(40);
  const d = db();
  await d.execute(sql`delete from organization where id = ${ORG}`);
  await d.insert(schema.organization).values({ id: ORG, name: "Teste C4 rota", slug: "teste-c4-rota" });
  await d.insert(schema.contact).values({ id: CT, organizationId: ORG, channel: "whatsapp", waIdentity: PHONE, phone: PHONE, name: "Teste rota" } as never);
  await d.insert(schema.conversation).values({ id: CV, organizationId: ORG, contactId: CT, channel: "whatsapp" } as never);
  await d.insert(schema.message).values({ id: "m_rota_1", organizationId: ORG, conversationId: CV, direction: "in", type: "text", text: "histórico antigo" } as never);
});
afterAll(async () => { await db().execute(sql`delete from organization where id = ${ORG}`); });

describe("DELETE /api/conversations/[id]", () => {
  it("papel sem permissão recebe 403 e nada é apagado nem enviado", async () => {
    const { DELETE } = await import("@/app/api/conversations/[id]/route");
    const espiao = vi.spyOn(globalThis, "fetch");
    papel = "member";
    const r = await DELETE(req(), ctx);
    expect(r.status).toBe(403);
    expect(espiao).not.toHaveBeenCalled();
    espiao.mockRestore();
    expect(await n("contact", "id", CT)).toBe(1);
    expect(await n("message", "conversation_id", CV)).toBe(1);
  });

  it("administrador exclui; o agente é avisado uma vez, sem texto de mensagem e sem WhatsApp/Meta", async () => {
    const { DELETE } = await import("@/app/api/conversations/[id]/route");
    const chamadas: { url: string; corpo: string }[] = [];
    const espiao = vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      chamadas.push({ url: String(u), corpo: String((init as RequestInit).body ?? "") });
      return new Response("{}", { status: 200 });
    });
    papel = "admin";
    const r = await DELETE(req(), ctx);
    espiao.mockRestore();
    expect(r.status).toBe(200);
    expect((await r.json()).agente).toBe("avisado");
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.url).toContain("agente-simulado.invalid");
    expect(chamadas.some((c) => /facebook|graph\.|whatsapp/i.test(c.url))).toBe(false);
    expect(chamadas[0]!.corpo).not.toContain("histórico antigo");
    expect(await n("contact", "id", CT)).toBe(0);
  });

  it("nova mensagem do mesmo número cria contato e conversa novos, sem o histórico apagado", async () => {
    const { getOrCreateContactByIdentity } = await import("@/server/inbox/identity");
    const { getOrCreateConversation } = await import("@/server/inbox/ingest");
    const resolved = { identity: PHONE, channel: "whatsapp" as const, phone: PHONE, waUserId: null, profileName: "Teste rota" };
    const { contact, isNew } = await getOrCreateContactByIdentity(ORG, resolved);
    expect(isNew).toBe(true);
    expect(contact.id).not.toBe(CT);
    const conv = await getOrCreateConversation(ORG, contact.id, { channel: "whatsapp" });
    expect(conv.id).not.toBe(CV);
    expect(await n("message", "conversation_id", conv.id)).toBe(0);
    expect(await n("message", "text", "histórico antigo")).toBe(0);
  });
});
