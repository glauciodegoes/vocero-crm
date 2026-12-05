import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { anotarSalidaDelEquipo, devolverALaIaSiToca } from "@/server/inbox/reactivacion";

// Relógio controlado (somente Date; o banco segue em tempo real). Banco isolado vocero_teste_p04.
const ORG = "org_sophia_relogio_p04";
const T0 = new Date("2026-12-04T10:00:00Z");
const H = 3_600_000;
const db = () => getDb();

async function criar(id: string, motivo: string, handoffAt: Date) {
  await db().insert(schema.contact).values({ id: `ct_${id}`, organizationId: ORG, channel: "whatsapp", waIdentity: `5500009${id.length}${Math.floor(Math.random() * 1e6)}`, phone: "5500000000000", name: `Teste ${id}` } as never);
  await db().insert(schema.conversation).values({ id, organizationId: ORG, contactId: `ct_${id}`, channel: "whatsapp", aiEnabled: false, handoffAt, handoffReason: motivo, lastTeamOutAt: handoffAt } as never);
}
const estado = async (id: string) => {
  const [c] = await db().select().from(schema.conversation).where(eq(schema.conversation.id, id));
  if (!c) throw new Error(`conversa ${id} não encontrada no teste`);
  return c;
};

beforeAll(async () => {
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().execute(sql`delete from ia_vuelta where organization_id = ${ORG}`);
  await db().execute(sql`delete from conversation where organization_id = ${ORG}`);
  await db().execute(sql`delete from contact where organization_id = ${ORG}`);
  await db().execute(sql`delete from agent_profile where organization_id = ${ORG}`);
  await db().execute(sql`delete from organization where id = ${ORG}`);
  await db().insert(schema.organization).values({ id: ORG, name: "Sophia relógio P0.4", slug: "sophia-relogio-p04" } as never);
  await db().insert(schema.agentProfile).values({ id: "ap_sophia_relogio_p04", organizationId: ORG, enabled: true, reactivateAfterHours: 24 } as never);
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
});
afterAll(() => vi.useRealTimers());

describe("Sophia — política híbrida com relógio controlado", () => {
  it("23h59 após a intervenção humana: não volta; 24h01: volta após nova mensagem do cliente", async () => {
    await criar("cv_r1", "manual_reply", T0);
    await anotarSalidaDelEquipo(ORG, "cv_r1", T0);
    vi.setSystemTime(new Date(T0.getTime() + 24 * H - 60_000));
    expect(await devolverALaIaSiToca(ORG, "cv_r1")).toBeNull();
    expect((await estado("cv_r1")).aiEnabled).toBe(false);
    vi.setSystemTime(new Date(T0.getTime() + 24 * H + 60_000));
    expect(await devolverALaIaSiToca(ORG, "cv_r1")).toEqual({ motivo: "sin_equipo", horas: 24 });
    expect((await estado("cv_r1")).aiEnabled).toBe(true);
  });

  it("renovação por nova intervenção humana válida reinicia o prazo", async () => {
    vi.setSystemTime(T0);
    await criar("cv_r2", "manual_reply", T0);
    await anotarSalidaDelEquipo(ORG, "cv_r2", new Date(T0.getTime() + 20 * H));
    vi.setSystemTime(new Date(T0.getTime() + 24 * H + 60_000));
    expect(await devolverALaIaSiToca(ORG, "cv_r2")).toBeNull();
    vi.setSystemTime(new Date(T0.getTime() + 44 * H + 60_000));
    expect(await devolverALaIaSiToca(ORG, "cv_r2")).toEqual({ motivo: "sin_equipo", horas: 24 });
  });

  it("eco atrasado de uma intervenção antiga não retrocede a renovação", async () => {
    vi.setSystemTime(T0);
    await criar("cv_r3", "manual_reply", T0);
    await anotarSalidaDelEquipo(ORG, "cv_r3", new Date(T0.getTime() + 20 * H));
    await anotarSalidaDelEquipo(ORG, "cv_r3", new Date(T0.getTime() + 5 * H));
    vi.setSystemTime(new Date(T0.getTime() + 24 * H + 60_000));
    expect(await devolverALaIaSiToca(ORG, "cv_r3")).toBeNull();
  });

  it("isolamento: renovar uma conversa não altera a outra", async () => {
    vi.setSystemTime(T0);
    await criar("cv_iso_a", "manual_reply", T0);
    await criar("cv_iso_b", "manual_reply", T0);
    await anotarSalidaDelEquipo(ORG, "cv_iso_a", new Date(T0.getTime() + 20 * H));
    vi.setSystemTime(new Date(T0.getTime() + 24 * H + 60_000));
    expect(await devolverALaIaSiToca(ORG, "cv_iso_b")).toEqual({ motivo: "sin_equipo", horas: 24 });
    expect(await devolverALaIaSiToca(ORG, "cv_iso_a")).toBeNull();
  });

  it("motivo fora da lista (agente retirado) nunca volta sozinho", async () => {
    vi.setSystemTime(T0);
    await criar("cv_r5", "agente_retirado", T0);
    vi.setSystemTime(new Date(T0.getTime() + 72 * H));
    expect(await devolverALaIaSiToca(ORG, "cv_r5")).toBeNull();
    expect((await estado("cv_r5")).aiEnabled).toBe(false);
  });
});
