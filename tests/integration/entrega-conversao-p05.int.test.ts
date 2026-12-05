import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { cicloParaChegada } from "@/server/ciclos";

// Provedor SIMULADO (sem rede): o envio ao Meta é substituído por um mock. Nada sai desta máquina.
const envio = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/lib/meta/capi", () => ({ sendBusinessMessagingEvent: envio.fn }));
vi.mock("@/server/attribution/settings", () => ({ getCapiSettings: async () => ({ datasetId: "simulado", token: "simulado", qualifiedStageId: null }) }));
vi.mock("@/server/whatsapp/credentials", () => ({ getCredentialsByOrg: async () => ({ wabaId: "simulado" }) }));
vi.mock("@/server/attribution/store", () => ({ getAttributionForConversation: async () => ({ ctwaClid: "clid-simulado" }) }));

import { emitConversion, PURCHASE_EVENT } from "@/server/attribution/conversions";

const ORG = "org_p05_entrega";
const CT = "ct_p05_entrega";
const CV = "cv_p05_entrega";
const db = () => getDb();

beforeAll(async () => {
  process.env.CONVERSOES_ENVIO = "real"; // provedores são mocks: nenhum envio real
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().insert(schema.organization).values({ id: ORG, name: "P0.5 entrega", slug: "p05-entrega" } as never).onConflictDoNothing();
  await db().insert(schema.contact).values({ id: CT, organizationId: ORG, channel: "whatsapp", waIdentity: "5500000006001", phone: "5500000006001", name: "Entrega" } as never).onConflictDoNothing();
  await db().insert(schema.conversation).values({ id: CV, organizationId: ORG, contactId: CT, channel: "formulario", isTest: false } as never).onConflictDoNothing();
});

beforeEach(async () => {
  envio.fn.mockReset();
  // Isola cada caso: sem isso o ciclo aberto e a linha da conversão são reaproveitados (dedup).
  await db().delete(schema.conversionEvent).where(eq(schema.conversionEvent.organizationId, ORG));
  await db().delete(schema.commercialCycle).where(eq(schema.commercialCycle.organizationId, ORG));
});

afterAll(async () => {
  await db().delete(schema.conversionEvent).where(eq(schema.conversionEvent.organizationId, ORG));
  await db().delete(schema.commercialCycle).where(eq(schema.commercialCycle.organizationId, ORG));
  await db().delete(schema.conversation).where(eq(schema.conversation.organizationId, ORG));
  await db().delete(schema.contact).where(eq(schema.contact.organizationId, ORG));
  await db().delete(schema.organization).where(eq(schema.organization.id, ORG));
});

const linhaDoCiclo = async (ciclo: string) =>
  (await db().select().from(schema.conversionEvent).where(eq(schema.conversionEvent.commercialCycleId, ciclo)))[0];

describe("P0.5 — entrega de conversões com provedor simulado", () => {
  it("envio aceito pelo provedor: status sent com acuse (fb_trace_id) e sent_at", async () => {
    envio.fn.mockResolvedValueOnce({ fbTraceId: "trace-sim-1" });
    const ciclo = await cicloParaChegada(ORG, CT, new Date());
    expect(await emitConversion(ORG, CV, PURCHASE_EVENT, {}, ciclo)).toBe("sent");
    const l = await linhaDoCiclo(ciclo);
    expect(l!.status).toBe("sent");
    expect(l!.fbTraceId).toBe("trace-sim-1");
    expect(l!.sentAt).not.toBeNull();
  });

  it("reenvio da mesma oportunidade após sucesso: dedup, nenhum segundo envio", async () => {
    envio.fn.mockResolvedValue({ fbTraceId: "trace-sim-2" });
    const ciclo = await cicloParaChegada(ORG, CT, new Date());
    await emitConversion(ORG, CV, PURCHASE_EVENT, {}, ciclo);
    envio.fn.mockClear();
    expect(await emitConversion(ORG, CV, PURCHASE_EVENT, {}, ciclo)).toBe("dedup");
    expect(envio).toBeDefined();
    expect(envio.fn).not.toHaveBeenCalled();
  });

  it("falha temporária (timeout) do provedor: status failed com motivo, nada marcado como enviado", async () => {
    envio.fn.mockRejectedValueOnce(new Error("timeout simulado"));
    const ciclo = await cicloParaChegada(ORG, CT, new Date());
    expect(await emitConversion(ORG, CV, PURCHASE_EVENT, {}, ciclo)).toBe("failed");
    const l = await linhaDoCiclo(ciclo);
    expect(l!.status).toBe("failed");
    expect(l!.error).toContain("timeout simulado");
    expect(l!.sentAt).toBeNull();
  });

  it("falha permanente (token inválido): status failed; o motivo fica registrado", async () => {
    envio.fn.mockRejectedValueOnce(new Error("token inválido simulado"));
    const ciclo = await cicloParaChegada(ORG, CT, new Date());
    expect(await emitConversion(ORG, CV, PURCHASE_EVENT, {}, ciclo)).toBe("failed");
    const l = await linhaDoCiclo(ciclo);
    expect(l!.error).toContain("token inválido simulado");
  });

  it("GAP: conversão falha não é reenviada pela própria função (sem mecanismo de retry)", async () => {
    envio.fn.mockRejectedValueOnce(new Error("timeout simulado 2"));
    const ciclo = await cicloParaChegada(ORG, CT, new Date());
    await emitConversion(ORG, CV, PURCHASE_EVENT, {}, ciclo);
    envio.fn.mockResolvedValueOnce({ fbTraceId: "trace-depois" });
    // Chamada posterior para a mesma oportunidade devolve dedup e não reenvia: a falha fica pendente.
    expect(await emitConversion(ORG, CV, PURCHASE_EVENT, {}, ciclo)).toBe("dedup");
    expect(envio.fn).toHaveBeenCalledTimes(1); // só a tentativa que falhou; a segunda não chama o provedor
    const l = await linhaDoCiclo(ciclo);
    expect(l!.status).toBe("failed");
  });

  it("cinco emissões simultâneas da mesma oportunidade: exatamente um envio", async () => {
    envio.fn.mockResolvedValue({ fbTraceId: "trace-conc" });
    const ciclo = await cicloParaChegada(ORG, CT, new Date());
    const res = await Promise.all(Array.from({ length: 5 }, () => emitConversion(ORG, CV, "Lead", {}, ciclo)));
    expect(res.filter((r) => r === "sent")).toHaveLength(1);
    expect(envio.fn).toHaveBeenCalledTimes(1);
  });
});
