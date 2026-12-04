import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { updateConversation } from "@/server/inbox/queries";
import { anotarSalidaDelEquipo, devolverALaIaSiToca } from "@/server/inbox/reactivacion";

// Código real contra o Postgres de TESTE isolado (vocero_teste_p04). Nunca o homolog nem o staging.
const ORG = "org_sophia_p04";
const HORA = 3_600_000;
const db = () => getDb();
const ahora = () => new Date();
const menosHoras = (h: number) => new Date(Date.now() - h * HORA);

async function criarConversa(id: string, datos: Partial<{ aiEnabled: boolean; handoffAt: Date | null; handoffReason: string | null; aiPausedUntil: Date | null; lastTeamOutAt: Date | null }>) {
  const contato = `ct_${id}`;
  await db().insert(schema.contact).values({ id: contato, organizationId: ORG, channel: "whatsapp", waIdentity: `5500000${id.length}${Math.floor(Math.random() * 1e6)}`, phone: "5500000000000", name: `Teste ${id}` } as never);
  await db().insert(schema.conversation).values({ id, organizationId: ORG, contactId: contato, channel: "whatsapp", aiEnabled: true, ...datos } as never);
}
async function estado(id: string) {
  const [c] = await db().select().from(schema.conversation).where(eq(schema.conversation.id, id));
  return c;
}

beforeAll(async () => {
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().execute(sql`truncate table ia_vuelta, commercial_activity, commercial_cycle, message, conversation, contact, agent_profile, organization restart identity cascade`);
  await db().insert(schema.organization).values({ id: ORG, name: "Sophia P0.4", slug: "sophia-p04" } as never);
  await db().insert(schema.agentProfile).values({ id: "ap_sophia_p04", organizationId: ORG, enabled: true, reactivateAfterHours: 24 } as never);
});

describe("Sophia — pausa, retomada, traspaso de 24 h e renovação (banco isolado)", () => {
  it("pausa manual indefinida não volta sozinha, mesmo depois de muito tempo", async () => {
    await criarConversa("cv_manual", { aiEnabled: true });
    await updateConversation(ORG, "cv_manual", { aiEnabled: false, pauseFor: "1h" });
    const pausada = await estado("cv_manual");
    expect(pausada.aiEnabled).toBe(false);
    expect(pausada.aiPausedUntil).toBeNull();
    const futuro = new Date(Date.now() + 60 * 24 * HORA);
    expect(await devolverALaIaSiToca(ORG, "cv_manual", futuro)).toBeNull();
    expect((await estado("cv_manual")).aiEnabled).toBe(false);
  });

  it("retomada explícita reativa a IA e limpa o traspasso", async () => {
    await updateConversation(ORG, "cv_manual", { aiEnabled: true });
    const retomada = await estado("cv_manual");
    expect(retomada.aiEnabled).toBe(true);
    expect(retomada.handoffAt).toBeNull();
  });

  it("traspasso com equipe ausente há 25 h volta sozinho após cliente escrever (24 h)", async () => {
    await criarConversa("cv_vence", { aiEnabled: false, handoffAt: menosHoras(25), handoffReason: "manual_reply", lastTeamOutAt: menosHoras(25) });
    const vuelta = await devolverALaIaSiToca(ORG, "cv_vence", ahora());
    expect(vuelta).toEqual({ motivo: "sin_equipo", horas: 24 });
    const c = await estado("cv_vence");
    expect(c.aiEnabled).toBe(true);
    expect(c.handoffAt).toBeNull();
    const registros = await db().select().from(schema.iaVuelta).where(eq(schema.iaVuelta.conversationId, "cv_vence"));
    expect(registros).toHaveLength(1);
  });

  it("traspasso dentro das 24 h continua com o humano", async () => {
    await criarConversa("cv_recente", { aiEnabled: false, handoffAt: menosHoras(2), handoffReason: "manual_reply", lastTeamOutAt: menosHoras(2) });
    expect(await devolverALaIaSiToca(ORG, "cv_recente", ahora())).toBeNull();
    expect((await estado("cv_recente")).aiEnabled).toBe(false);
  });

  it("renovação por ação humana reinicia as 24 h e impede a volta", async () => {
    await criarConversa("cv_renova", { aiEnabled: false, handoffAt: menosHoras(25), handoffReason: "manual_reply", lastTeamOutAt: menosHoras(25) });
    await anotarSalidaDelEquipo(ORG, "cv_renova", menosHoras(1));
    expect(await devolverALaIaSiToca(ORG, "cv_renova", ahora())).toBeNull();
    expect((await estado("cv_renova")).aiEnabled).toBe(false);
  });

  it("pausa legada com data vencida não volta sozinha (estado ambíguo fica com o humano)", async () => {
    await criarConversa("cv_legado", { aiEnabled: false, handoffAt: null, aiPausedUntil: menosHoras(48) });
    expect(await devolverALaIaSiToca(ORG, "cv_legado", ahora())).toBeNull();
    expect((await estado("cv_legado")).aiEnabled).toBe(false);
  });
});
