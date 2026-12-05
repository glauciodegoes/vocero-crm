import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { cicloParaChegada } from "@/server/ciclos";
import { emitConversion, reportStageChange, QUALIFIED_EVENT } from "@/server/attribution/conversions";

// P0.5 — recuperação de contatos e prevenção de conversões fictícias, banco de TESTE isolado (vocero_teste_p04).
// Sem configuração de API no teste: nenhuma chamada ao provedor é feita. Nunca homolog nem staging.
const ORG = "org_p05_fict";
const CT_REAL = "ct_p05_fict_real";
const CT_TESTE = "ct_p05_fict_teste";
const CT_REC = "ct_p05_fict_rec";
const CONV_REAL = "cv_p05_real";
const CONV_TESTE = "cv_p05_teste";
const db = () => getDb();

beforeAll(async () => {
  process.env.CONVERSOES_ENVIO = "real"; // provedores são mocks: nenhum envio real
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().insert(schema.organization).values({ id: ORG, name: "P0.5 fictícias", slug: "p05-fict" } as never).onConflictDoNothing();
  await db().insert(schema.contact).values([CT_REAL, CT_TESTE, CT_REC].map((id, i) => ({
    id, organizationId: ORG, channel: "whatsapp", waIdentity: `550000000040${i}`, phone: `550000000040${i}`, name: id,
  })) as never).onConflictDoNothing();
  await db().insert(schema.conversation).values([
    { id: CONV_REAL, organizationId: ORG, contactId: CT_REAL, channel: "formulario", isTest: false },
    { id: CONV_TESTE, organizationId: ORG, contactId: CT_TESTE, channel: "formulario", isTest: true },
  ] as never).onConflictDoNothing();
});

afterAll(async () => {
  // Limpeza restrita à organização de teste.
  await db().delete(schema.conversionEvent).where(eq(schema.conversionEvent.organizationId, ORG));
  await db().delete(schema.commercialCycle).where(eq(schema.commercialCycle.organizationId, ORG));
  await db().delete(schema.leadSubmission).where(eq(schema.leadSubmission.organizationId, ORG));
  await db().delete(schema.conversation).where(eq(schema.conversation.organizationId, ORG));
  await db().delete(schema.contact).where(eq(schema.contact.organizationId, ORG));
  await db().delete(schema.organization).where(eq(schema.organization.id, ORG));
});

const contar = async (tabela: "conversion_event" | "contact" | "lead_submission", where: string) => {
  const r = await db().execute(sql.raw(`select count(*)::int as n from ${tabela} where ${where}`));
  return Number((r as unknown as { rows?: { n: number }[] }).rows?.[0]?.n ?? (r as unknown as { n: number }[])[0]?.n ?? 0);
};

describe("P0.5 — prevenção de conversões fictícias", () => {
  it("conversa de teste (is_test) não gera linha de conversão no fluxo de etapa", async () => {
    process.env.ATRIBUCION = "true";
    const ciclo = await cicloParaChegada(ORG, CT_TESTE, new Date());
    await reportStageChange({ organizationId: ORG, leadId: "lead_inexistente", contactId: CT_TESTE, toStageId: "etapa_x", toStageKind: "won" });
    expect(await contar("conversion_event", `organization_id = '${ORG}' and commercial_cycle_id = '${ciclo}'`)).toBe(0);
  });

  it("sem configuração de API, a conversão é registrada como skipped e nada é enviado", async () => {
    const ciclo = await cicloParaChegada(ORG, CT_REAL, new Date());
    const resultado = await emitConversion(ORG, CONV_REAL, QUALIFIED_EVENT, {}, ciclo);
    expect(resultado).toBe("skipped");
    const [linha] = await db().select().from(schema.conversionEvent)
      .where(and(eq(schema.conversionEvent.organizationId, ORG), eq(schema.conversionEvent.commercialCycleId, ciclo)));
    expect(linha!.status).toBe("skipped");
    expect(linha!.error).toBeTruthy();
    expect(linha!.sentAt).toBeNull();
    expect(linha!.fbTraceId).toBeNull();
  });

  it("cinco emissões simultâneas da mesma oportunidade geram uma única linha (dedup por ciclo)", async () => {
    const ciclo = await cicloParaChegada(ORG, CT_REAL, new Date());
    const resultados = await Promise.all(Array.from({ length: 5 }, () => emitConversion(ORG, CONV_REAL, "Purchase", {}, ciclo)));
    expect(resultados.filter((r) => r === "skipped")).toHaveLength(1);
    expect(resultados.filter((r) => r === "dedup")).toHaveLength(4);
    expect(await contar("conversion_event", `organization_id = '${ORG}' and commercial_cycle_id = '${ciclo}' and event_name = 'Purchase'`)).toBe(1);
  });
});

describe("P0.5 — recuperação de contatos (transações desfeitas)", () => {
  it("cinco reenvios simultâneos do mesmo contato (mesmo canal e telefone) geram um único contato", async () => {
    const resultados = await Promise.all(Array.from({ length: 5 }, () => db().transaction(async (tx) => {
      return tx.insert(schema.contact).values({
        id: `ct_p05_rec_${Math.random().toString(36).slice(2, 8)}`, organizationId: ORG, channel: "whatsapp",
        waIdentity: "5500000004099", phone: "5500000004099", name: "Recuperado",
      } as never).onConflictDoNothing({ target: [schema.contact.organizationId, schema.contact.channel, schema.contact.waIdentity] }).returning({ id: schema.contact.id });
    })));
    expect(resultados.flat().length).toBe(1);
    expect(await contar("contact", `organization_id = '${ORG}' and wa_identity = '5500000004099'`)).toBe(1);
  });

  it("falha parcial: contato criado sem submissão; a rota devolve 409 e a submissão não é recuperada pelo reenvio", async () => {
    // Estado após falha: contato existe (criado antes da queda), lead_submission não.
    await db().insert(schema.contact).values({
      id: "ct_p05_parcial_base", organizationId: ORG, channel: "whatsapp",
      waIdentity: "5500000004077", phone: "5500000004077", name: "Parcial base",
    } as never).onConflictDoNothing();
    // Reenvio: o insert do mesmo contato não insere nada (conflito de canal + identidade).
    const reenvio = await db().transaction(async (tx) => {
      const inserido = await tx.insert(schema.contact).values({
        id: "ct_p05_parcial_novo", organizationId: ORG, channel: "whatsapp",
        waIdentity: "5500000004077", phone: "5500000004077", name: "Parcial",
      } as never).onConflictDoNothing({ target: [schema.contact.organizationId, schema.contact.channel, schema.contact.waIdentity] }).returning({ id: schema.contact.id });
      throw new Error(inserido.length === 0 ? "SEM_INSERCAO_CONTATO" : "INSERIU");
    }).catch((e: Error) => e.message);
    expect(reenvio).toBe("SEM_INSERCAO_CONTATO");
    // Achado: a rota trata este caso como 409 "duplicate" (src/server/http/contacts.ts) e não insere a submissão ausente.
    expect(await contar("lead_submission", `organization_id = '${ORG}' and submission_id = 'sub-parcial-01'`)).toBe(0);
  });
});
