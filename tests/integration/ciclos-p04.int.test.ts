import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { cicloParaChegada, fecharCicloAberto } from "@/server/ciclos";

// Executa o código real de ciclos contra o Postgres de TESTE isolado (vocero_teste_p04). Nunca o homolog nem o staging.
const ORG = "org_ciclos_p04";
const C_NOVO = "ct_ciclos_novo";
const C_CORRIDA = "ct_ciclos_corrida";
const C_HIST = "ct_ciclos_hist";
const db = () => getDb();

beforeAll(async () => {
  const d = db();
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await d.execute(sql`truncate table commercial_cycle, commercial_activity, lead_stage_event, lead_submission, lead, contact, pipeline_stage, organization restart identity cascade`);
  await d.insert(schema.organization).values({ id: ORG, name: "Ciclos P0.4", slug: "ciclos-p04" } as never);
  await d.insert(schema.contact).values([C_NOVO, C_CORRIDA, C_HIST].map((id, i) => ({ id, organizationId: ORG, channel: "whatsapp", waIdentity: `550000000020${i}`, phone: `550000000020${i}`, name: id } as never)));
});

const ciclosDe = (contato: string) =>
  db().select({ id: schema.commercialCycle.id, openedAt: schema.commercialCycle.openedAt, closedAt: schema.commercialCycle.closedAt, closeReason: schema.commercialCycle.closeReason })
    .from(schema.commercialCycle).where(eq(schema.commercialCycle.contactId, contato)).orderBy(schema.commercialCycle.openedAt);

describe("ciclos comerciais — homologação P0.4 (banco isolado)", () => {
  it("contato novo abre um ciclo aberto", async () => {
    const id = await cicloParaChegada(ORG, C_NOVO, new Date("2026-12-01T10:00:00Z"));
    const linhas = await ciclosDe(C_NOVO);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].id).toBe(id);
    expect(linhas[0].closedAt).toBeNull();
  });

  it("reenvio com ciclo aberto deduplica no mesmo ciclo", async () => {
    const primeiro = await cicloParaChegada(ORG, C_NOVO, new Date("2026-12-01T10:05:00Z"));
    const segundo = await cicloParaChegada(ORG, C_NOVO, new Date("2026-12-01T10:06:00Z"));
    expect(segundo).toBe(primeiro);
    expect(await ciclosDe(C_NOVO)).toHaveLength(1);
  });

  it("corrida de 8 chegadas simultâneas gera exatamente um ciclo aberto", async () => {
    const ids = await Promise.all(Array.from({ length: 8 }, () => cicloParaChegada(ORG, C_CORRIDA, new Date("2026-12-02T09:00:00Z"))));
    expect(new Set(ids).size).toBe(1);
    const linhas = await ciclosDe(C_CORRIDA);
    expect(linhas).toHaveLength(1);
    expect(linhas.filter((l) => l.closedAt === null)).toHaveLength(1);
  });

  it("fechamento sem ciclo aberto não altera nada", async () => {
    const sem = await fecharCicloAberto(ORG, "ct_inexistente", "teste");
    expect(sem).toBe(false);
  });

  it("ciclo fechado preserva histórico; retorno atrasado fica no fechado; nova intenção posterior abre ciclo novo", async () => {
    const original = await cicloParaChegada(ORG, C_HIST, new Date("2026-11-01T08:00:00Z"));
    const fechou = await fecharCicloAberto(ORG, C_HIST, "ganho", new Date("2026-11-10T12:00:00Z"));
    expect(fechou).toBe(true);

    const atrasado = await cicloParaChegada(ORG, C_HIST, new Date("2026-11-09T23:00:00Z"));
    expect(atrasado).toBe(original);

    const novaIntencao = await cicloParaChegada(ORG, C_HIST, new Date("2026-12-03T10:00:00Z"));
    expect(novaIntencao).not.toBe(original);

    const linhas = await ciclosDe(C_HIST);
    expect(linhas).toHaveLength(2);
    expect(linhas[0].id).toBe(original);
    expect(linhas[0].closedAt).not.toBeNull();
    expect(linhas[0].closeReason).toBe("ganho");
    expect(linhas[1].closedAt).toBeNull();
  });
});
