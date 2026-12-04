import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { emitConversion } from "@/server/attribution/conversions";

// Banco isolado (vocero_teste_p04). Dados fictícios. Nenhum envio externo: sem credenciais, o emissor não chama a Meta.
const ORG = "org_conv_ciclo_p04";
const CONTATO = "ct_conv_ciclo";
const CONV = "cv_conv_ciclo";
const db = () => getDb();

async function contar(where: ReturnType<typeof sql>) {
  const r = await db().execute(sql`select count(*)::int as n from conversion_event where organization_id = ${ORG} and ${where}`);
  return (r as unknown as Array<{ n: number }>)[0]?.n ?? -1;
}

beforeAll(async () => {
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().execute(sql`truncate table conversion_event, commercial_cycle, message, conversation, contact, organization restart identity cascade`);
  await db().insert(schema.organization).values({ id: ORG, name: "Conv ciclo P0.4", slug: "conv-ciclo-p04" } as never);
  await db().insert(schema.contact).values({ id: CONTATO, organizationId: ORG, channel: "whatsapp", waIdentity: "5500000007001", phone: "5500000007001", name: "Teste conversão ciclo" } as never);
  await db().insert(schema.conversation).values({ id: CONV, organizationId: ORG, contactId: CONTATO, channel: "whatsapp", aiEnabled: false } as never);
  await db().insert(schema.commercialCycle).values([
    { id: "cc_1", organizationId: ORG, contactId: CONTATO, openedAt: new Date("2026-11-01T10:00:00Z"), closedAt: new Date("2026-11-20T10:00:00Z"), closeReason: "etapa_ganha" },
    { id: "cc_2", organizationId: ORG, contactId: CONTATO, openedAt: new Date("2026-12-03T10:00:00Z") },
  ] as never);
});

describe("conversão por oportunidade (ciclo) — banco isolado", () => {
  it("mesma oportunidade e mesmo evento: uma única conversão", async () => {
    await emitConversion(ORG, CONV, "QualifiedLead", {}, "cc_2");
    await emitConversion(ORG, CONV, "QualifiedLead", {}, "cc_2");
    expect(await contar(sql`commercial_cycle_id = 'cc_2' and event_name = 'QualifiedLead'`)).toBe(1);
  });

  it("corrida de 6 emissões simultâneas da mesma oportunidade: uma única conversão", async () => {
    await Promise.all(Array.from({ length: 6 }, () => emitConversion(ORG, CONV, "Purchase", {}, "cc_2")));
    expect(await contar(sql`commercial_cycle_id = 'cc_2' and event_name = 'Purchase'`)).toBe(1);
  });

  it("nova oportunidade legítima na mesma conversa (ciclo anterior encerrado): gera nova conversão", async () => {
    await emitConversion(ORG, CONV, "QualifiedLead", {}, "cc_1");
    expect(await contar(sql`commercial_cycle_id = 'cc_1' and event_name = 'QualifiedLead'`)).toBe(1);
    expect(await contar(sql`event_name = 'QualifiedLead'`)).toBe(2);
  });

  it("linhas sem ciclo (legadas) mantêm a regra por conversa", async () => {
    await emitConversion(ORG, CONV, "QualifiedLead", {}, null);
    await emitConversion(ORG, CONV, "QualifiedLead", {}, null);
    expect(await contar(sql`commercial_cycle_id is null and event_name = 'QualifiedLead'`)).toBe(1);
  });

  it("total de conversões registradas: 4 linhas, uma por oportunidade e evento", async () => {
    const r = await db().select({ n: sql<number>`count(*)::int` }).from(schema.conversionEvent).where(eq(schema.conversionEvent.organizationId, ORG));
    expect(r[0]?.n).toBe(4);
  });
});
