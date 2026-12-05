import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { cicloParaChegada } from "@/server/ciclos";

// P0.5 — evento, submissão e oportunidade no banco de TESTE isolado (vocero_teste_p04). Nunca homolog nem staging.
const ORG = "org_p05_evento";
const CT_A = "ct_p05_a";
const CT_B = "ct_p05_b";
const db = () => getDb();
const SENTINELA = "ROLLBACK_P05";

const linhaSubmissao = (id: string, submissionId: string, eventId: string | null, cicloId: string | null, contactId: string) => ({
  id,
  organizationId: ORG,
  submissionId,
  eventId,
  commercialCycleId: cicloId,
  contactId,
  source: {},
  consent: {},
  answers: {},
});

beforeAll(async () => {
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().insert(schema.organization).values({ id: ORG, name: "P0.5 evento", slug: "p05-evento" } as never).onConflictDoNothing();
  await db().insert(schema.contact).values([CT_A, CT_B].map((id, i) => ({
    id, organizationId: ORG, channel: "whatsapp", waIdentity: `550000000030${i}`, phone: `550000000030${i}`, name: id,
  })) as never).onConflictDoNothing();
});

afterAll(async () => {
  // Limpeza restrita à organização de teste (nenhuma linha de outras organizações é tocada).
  await db().delete(schema.leadSubmission).where(eq(schema.leadSubmission.organizationId, ORG));
  await db().delete(schema.commercialCycle).where(eq(schema.commercialCycle.organizationId, ORG));
  await db().delete(schema.contact).where(eq(schema.contact.organizationId, ORG));
  await db().delete(schema.organization).where(eq(schema.organization.id, ORG));
});

describe("P0.5 — concorrência de oportunidade (ciclo)", () => {
  it("cinco chegadas simultâneas do mesmo contato entram num único ciclo aberto", async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => cicloParaChegada(ORG, CT_A, new Date())));
    expect(new Set(ids).size).toBe(1);
    const linhas = await db().select({ id: schema.commercialCycle.id }).from(schema.commercialCycle)
      .where(and(eq(schema.commercialCycle.organizationId, ORG), eq(schema.commercialCycle.contactId, CT_A), sql`${schema.commercialCycle.closedAt} is null`));
    expect(linhas).toHaveLength(1);
  });
});

describe("P0.5 — evento e submissão associados à oportunidade", () => {
  it("submissão grava event_id e o ciclo da oportunidade", async () => {
    const cicloId = await cicloParaChegada(ORG, CT_B, new Date());
    await db().insert(schema.leadSubmission).values(linhaSubmissao("ls_assoc_1", "sub-p05-0001", "evt-p05-0001", cicloId, CT_B));
    const [linha] = await db().select().from(schema.leadSubmission).where(eq(schema.leadSubmission.id, "ls_assoc_1"));
    expect(linha!.eventId).toBe("evt-p05-0001");
    expect(linha!.commercialCycleId).toBe(cicloId);
    expect(linha!.submissionId).toBe("sub-p05-0001");
  });
});

describe("P0.5 — deduplicação e retries (transações desfeitas)", () => {
  it("cinco inserções concorrentes com o mesmo event_id: uma entra, as outras são rejeitadas", async () => {
    const cicloId = await cicloParaChegada(ORG, CT_B, new Date());
    const resultados = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) => db().transaction(async (tx) => {
        await tx.insert(schema.leadSubmission).values(linhaSubmissao(`ls_conc_${i}`, `sub-conc-${i}`, "evt-conc-0001", cicloId, CT_B));
      }))
    );
    const ok = resultados.filter((r) => r.status === "fulfilled").length;
    const rejeitadas = resultados.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toBe(1);
    expect(rejeitadas.every((r) => String((r.reason as { code?: string; cause?: { code?: string } }).cause?.code ?? (r.reason as { code?: string }).code) === "23505")).toBe(true);
    const contagem = await db().select({ n: sql<number>`count(*)::int` }).from(schema.leadSubmission)
      .where(and(eq(schema.leadSubmission.organizationId, ORG), eq(schema.leadSubmission.eventId, "evt-conc-0001")));
    expect(contagem[0]!.n).toBe(1);
  });

  it("reenvio do mesmo event_id dentro da transação é rejeitado e a transação é desfeita", async () => {
    const cicloId = await cicloParaChegada(ORG, CT_B, new Date());
    await expect(db().transaction(async (tx) => {
      await tx.insert(schema.leadSubmission).values(linhaSubmissao("ls_retry_1", "sub-retry-1", "evt-retry-0001", cicloId, CT_B));
      await expect(tx.insert(schema.leadSubmission).values(linhaSubmissao("ls_retry_2", "sub-retry-2", "evt-retry-0001", cicloId, CT_B)))
        .rejects.toMatchObject({ cause: { code: "23505" } });
      throw new Error(SENTINELA);
    })).rejects.toThrow(SENTINELA);
    const restantes = await db().select({ id: schema.leadSubmission.id }).from(schema.leadSubmission)
      .where(eq(schema.leadSubmission.eventId, "evt-retry-0001"));
    expect(restantes).toHaveLength(0);
  });

  it("várias submissões sem event_id (eventos anteriores) são aceitas e a transação é desfeita", async () => {
    const cicloId = await cicloParaChegada(ORG, CT_B, new Date());
    await expect(db().transaction(async (tx) => {
      await tx.insert(schema.leadSubmission).values([
        linhaSubmissao("ls_nulo_1", "sub-nulo-1", null, cicloId, CT_B),
        linhaSubmissao("ls_nulo_2", "sub-nulo-2", null, cicloId, CT_B),
      ]);
      throw new Error(SENTINELA);
    })).rejects.toThrow(SENTINELA);
    const restantes = await db().select({ id: schema.leadSubmission.id }).from(schema.leadSubmission)
      .where(and(eq(schema.leadSubmission.organizationId, ORG), sql`${schema.leadSubmission.id} like 'ls_nulo_%'`));
    expect(restantes).toHaveLength(0);
  });
});
