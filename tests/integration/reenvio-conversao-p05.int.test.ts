import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

// Provedor SIMULADO: nenhuma chamada sai desta máquina.
const envio = vi.hoisted(() => ({ fn: vi.fn() }));
const clid = vi.hoisted(() => ({ valor: "clid-simulado" as string | null }));
vi.mock("@/lib/meta/capi", async () => ({ ...(await vi.importActual<typeof import("@/lib/meta/capi")>("@/lib/meta/capi")), sendBusinessMessagingEvent: envio.fn }));
vi.mock("@/server/attribution/settings", () => ({ getCapiSettings: async () => ({ datasetId: "simulado", token: "simulado", qualifiedStageId: null }) }));
vi.mock("@/server/whatsapp/credentials", () => ({ getCredentialsByOrg: async () => ({ wabaId: "simulado" }) }));
vi.mock("@/server/attribution/store", () => ({
  getAttributionForConversation: async () => (clid.valor ? { id: null, ctwaClid: clid.valor } : null),
}));

import { emitConversion, reenviarConversoesFalhas, PURCHASE_EVENT, classificarErroEnvio, eventIdEstavel } from "@/server/attribution/conversions";
import { buildEventPayload } from "@/lib/meta/capi";

const ORG = "org_p05_reenvio";
const db = () => getDb();
let n = 0;

async function novaConversa(): Promise<string> {
  n++;
  const ct = `ct_p05_re_${n}`;
  const cv = `cv_p05_re_${n}`;
  await db().insert(schema.contact).values({ id: ct, organizationId: ORG, channel: "whatsapp", waIdentity: `5500000007${String(n).padStart(3, "0")}`, phone: `5500000007${String(n).padStart(3, "0")}`, name: `Reenvio ${n}` } as never);
  await db().insert(schema.conversation).values({ id: cv, organizationId: ORG, contactId: ct, channel: "formulario", isTest: false } as never);
  return cv;
}

const linhas = (cv: string) => db().select().from(schema.conversionEvent).where(eq(schema.conversionEvent.conversationId, cv));

beforeAll(async () => {
  process.env.CONVERSOES_ENVIO = "real"; // provedores são mocks: nenhum envio real
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().insert(schema.organization).values({ id: ORG, name: "P0.5 reenvio", slug: "p05-reenvio" } as never).onConflictDoNothing();
});

beforeEach(async () => {
  // Isola cada caso: linhas failed de um teste não podem ser reenviadas pelo seguinte.
  await db().delete(schema.conversionEvent).where(eq(schema.conversionEvent.organizationId, ORG));
  envio.fn.mockReset();
  clid.valor = "clid-simulado";
});

afterAll(async () => {
  await db().delete(schema.conversionEvent).where(eq(schema.conversionEvent.organizationId, ORG));
  await db().delete(schema.conversation).where(eq(schema.conversation.organizationId, ORG));
  await db().delete(schema.contact).where(eq(schema.contact.organizationId, ORG));
  await db().delete(schema.organization).where(eq(schema.organization.id, ORG));
});

describe("P0.5 — reenvio de conversões falhas", () => {
  it("timeout e depois recuperação do provedor: a mesma linha vai a sent, sem segunda linha", async () => {
    const cv = await novaConversa();
    envio.fn.mockRejectedValueOnce(new Error("timeout simulado"));
    expect(await emitConversion(ORG, cv, PURCHASE_EVENT, { value: 100, currency: "BRL" })).toBe("failed");
    const primeiroEventId = (await linhas(cv))[0]!.eventId;

    envio.fn.mockResolvedValueOnce({ fbTraceId: "trace-retry-1" });
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 1, enviadas: 1, falharam: 0, orfasReclamadas: 0 });

    const r = await linhas(cv);
    expect(r).toHaveLength(1);
    expect(r[0]!.status).toBe("sent");
    expect(r[0]!.fbTraceId).toBe("trace-retry-1");
    expect(r[0]!.sentAt).not.toBeNull();
    expect(r[0]!.error).toBeNull();
    // mesmo event_id no envio inicial e no reenvio (deduplicação no Meta)
    expect(envio.fn.mock.calls[0]![0].event.eventId).toBe(primeiroEventId);
    expect(envio.fn.mock.calls[1]![0].event.eventId).toBe(primeiroEventId);
    // custom_data gravado na linha é reutilizado no reenvio (não inventado, não perdido).
    expect(envio.fn.mock.calls[1]![0].event.customData).toEqual({ value: 100, currency: "BRL" });
  });

  it("erro permanente (token inválido): classificado, não é reenviado", async () => {
    const cv = await novaConversa();
    envio.fn.mockRejectedValueOnce(new Error("token inválido simulado"));
    await emitConversion(ORG, cv, PURCHASE_EVENT);
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 0, enviadas: 0, falharam: 0, orfasReclamadas: 0 });
    expect(envio.fn).toHaveBeenCalledTimes(1);
    const r = await linhas(cv);
    expect(r[0]!.status).toBe("failed");
    expect(r[0]!.error!.startsWith("[permanente]")).toBe(true);
  });

  it("falha temporária que persiste: continua failed e motivo é atualizado", async () => {
    const cv = await novaConversa();
    envio.fn.mockRejectedValueOnce(new Error("erro 503 simulado"));
    await emitConversion(ORG, cv, PURCHASE_EVENT);
    envio.fn.mockRejectedValueOnce(new Error("erro 503 simulado 2"));
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 1, enviadas: 0, falharam: 1, orfasReclamadas: 0 });
    const r = await linhas(cv);
    expect(r[0]!.status).toBe("failed");
    expect(r[0]!.error).toContain("erro 503 simulado 2");
    expect(r[0]!.sentAt).toBeNull();
  });

  it("linha pending órfã (lease vencido) é reclamada e enviada com o mesmo event_id", async () => {
    const cv = await novaConversa();
    envio.fn.mockResolvedValueOnce({ fbTraceId: "trace-orfa" });
    await emitConversion(ORG, cv, PURCHASE_EVENT);
    // simula queda do worker: a linha ficou pending com lease vencido, nunca enviada
    const id = (await linhas(cv))[0]!.id;
    await db().update(schema.conversionEvent).set({ status: "pending", sentAt: null, fbTraceId: null, leaseUntil: new Date(Date.now() - 60_000) }).where(eq(schema.conversionEvent.id, id));
    const eventoAntes = (await linhas(cv))[0]!.eventId;
    envio.fn.mockResolvedValueOnce({ fbTraceId: "trace-orfa-2" });
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 1, enviadas: 1, falharam: 0, orfasReclamadas: 1 });
    const r = await linhas(cv);
    expect(r[0]!.status).toBe("sent");
    expect(envio.fn.mock.calls[1]![0].event.eventId).toBe(eventoAntes);
  });

  it("linha pending com lease ativo não é reclamada (outro worker a segura)", async () => {
    const cv = await novaConversa();
    envio.fn.mockResolvedValueOnce({ fbTraceId: "x" });
    await emitConversion(ORG, cv, PURCHASE_EVENT);
    const id = (await linhas(cv))[0]!.id;
    await db().update(schema.conversionEvent).set({ status: "pending", sentAt: null, leaseUntil: new Date(Date.now() + 60_000) }).where(eq(schema.conversionEvent.id, id));
    envio.fn.mockClear();
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 0, enviadas: 0, falharam: 0, orfasReclamadas: 0 });
    expect(envio.fn).not.toHaveBeenCalled();
  });

  it("linha já enviada nunca é reenviada", async () => {
    const cv = await novaConversa();
    envio.fn.mockResolvedValueOnce({ fbTraceId: "trace-ok" });
    await emitConversion(ORG, cv, PURCHASE_EVENT);
    envio.fn.mockClear();
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 0, enviadas: 0, falharam: 0, orfasReclamadas: 0 });
    expect(envio.fn).not.toHaveBeenCalled();
  });

  it("falha além da janela de 24 h não é reenviada", async () => {
    const cv = await novaConversa();
    envio.fn.mockRejectedValueOnce(new Error("timeout antigo"));
    await emitConversion(ORG, cv, PURCHASE_EVENT);
    await db().update(schema.conversionEvent).set({ createdAt: new Date(Date.now() - 48 * 3600 * 1000) }).where(eq(schema.conversionEvent.conversationId, cv));
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 0, enviadas: 0, falharam: 0, orfasReclamadas: 0 });
    expect(envio.fn).toHaveBeenCalledTimes(1);
  });

  it("sem ctwaClid no reenvio: vira skipped e não chama o provedor", async () => {
    const cv = await novaConversa();
    envio.fn.mockRejectedValueOnce(new Error("timeout"));
    await emitConversion(ORG, cv, PURCHASE_EVENT);
    clid.valor = null;
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 1, enviadas: 0, falharam: 0, orfasReclamadas: 0 });
    expect(envio.fn).toHaveBeenCalledTimes(1);
    const r = await linhas(cv);
    expect(r[0]!.status).toBe("skipped");
    expect(r[0]!.error).toContain("sin ctwa_clid");
  });

  it("concorrência: duas execuções simultâneas enviam a conversão uma única vez", async () => {
    const cv = await novaConversa();
    envio.fn.mockRejectedValueOnce(new Error("timeout"));
    await emitConversion(ORG, cv, PURCHASE_EVENT);
    envio.fn.mockResolvedValue({ fbTraceId: "trace-conc" });
    const [a, b] = await Promise.all([reenviarConversoesFalhas(ORG), reenviarConversoesFalhas(ORG)]);
    expect(a.tentadas + b.tentadas).toBe(1);
    expect(a.orfasReclamadas + b.orfasReclamadas).toBe(0);
    expect(envio.fn).toHaveBeenCalledTimes(2); // 1 falha inicial + 1 envio do reenvio
    const r = await linhas(cv);
    expect(r[0]!.status).toBe("sent");
  });

  it("classificação de erros: permanente, ambígua (timeout) e temporária", () => {
    expect(classificarErroEnvio(new Error("token inválido"))).toBe("permanente");
    expect(classificarErroEnvio(new Error("Meta respondió 200 pero events_received=0"))).toBe("permanente");
    expect(classificarErroEnvio(new Error("socket timeout"))).toBe("ambigua");
    expect(classificarErroEnvio(new Error("erro 503"))).toBe("temporaria");
  });

  it("event_id é determinístico e o payload ao Meta o carrega", () => {
    expect(eventIdEstavel(ORG, "ciclo-1", "cv-1", "Purchase")).toBe(eventIdEstavel(ORG, "ciclo-1", "cv-outra", "Purchase"));
    expect(eventIdEstavel(ORG, "ciclo-1", "cv-1", "Purchase")).not.toBe(eventIdEstavel(ORG, "ciclo-2", "cv-1", "Purchase"));
    const corpo = buildEventPayload({ eventName: "Purchase", eventTime: 1, ctwaClid: "c", wabaId: "w", eventId: "gd5c-abc", customData: { value: 10 } }) as { data: Array<Record<string, unknown>> };
    expect(corpo.data[0]!.event_id).toBe("gd5c-abc");
    expect(corpo.data[0]!.custom_data).toEqual({ value: 10 });
  });
});
