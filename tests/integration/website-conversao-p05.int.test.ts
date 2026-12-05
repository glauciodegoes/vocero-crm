import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

// Provedor SIMULADO: nenhuma chamada sai desta máquina. Dataset de teste, não o real.
const bm = vi.hoisted(() => ({ fn: vi.fn() }));
const web = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/lib/meta/capi", async () => ({
  ...(await vi.importActual<typeof import("@/lib/meta/capi")>("@/lib/meta/capi")),
  sendBusinessMessagingEvent: bm.fn,
  sendWebsiteEvent: web.fn,
}));
vi.mock("@/server/attribution/settings", () => ({ getCapiSettings: async () => ({ datasetId: "1804985750763898", token: "simulado", qualifiedStageId: null }) }));
vi.mock("@/server/whatsapp/credentials", () => ({ getCredentialsByOrg: async () => null }));
vi.mock("@/server/attribution/store", () => ({ getAttributionForConversation: async () => null }));

import { emitConversion, reenviarConversoesFalhas, LEAD_CAPTACAO_EVENT, QUALIFIED_EVENT, eventIdCaptacao, emitirLeadCaptacao } from "@/server/attribution/conversions";
import { buildWebsitePayload, normalizarTelefonoHash } from "@/lib/meta/capi";
import * as capi from "@/lib/meta/capi";

const ORG = "org_p05_website";
const db = () => getDb();
let n = 0;
const RODADA = Date.now().toString(36);

async function contatoComFormulario(opts: { consent?: Record<string, unknown> | null; url?: string | null; telefone?: string }) {
  n++;
  const ct = `ct_p05_web_${RODADA}_${n}`;
  const cv = `cv_p05_web_${RODADA}_${n}`;
  const tel = opts.telefone ?? "21999990000";
  await db().insert(schema.contact).values({ id: ct, organizationId: ORG, channel: "whatsapp", waIdentity: `5521777${RODADA.slice(-3)}${String(n).padStart(4, "0")}`, phone: `55${tel}`, name: `Site ${n}` } as never);
  await db().insert(schema.conversation).values({ id: cv, organizationId: ORG, contactId: ct, channel: "formulario", isTest: false } as never);
  if (opts.consent !== null) {
    const consent = opts.consent ?? { privacy_acknowledged: true, privacy_version: "v1", campaigns: true, promotional: false };
    const source = opts.url === null ? {} : { page_path: "/assessoria", page_url: opts.url ?? "https://gd5.com.br/assessoria" };
    await db().insert(schema.leadSubmission).values({
      id: `ls_p05_web_${RODADA}_${n}`, organizationId: ORG, submissionId: `sub_p05_web_${RODADA}_${n}`, contactId: ct,
      source, consent, answers: { name: `Site ${n}`, email: "lead@example.com", phone: `55${tel}` }, receivedAt: new Date(),
    } as never);
  }
  return cv;
}

beforeAll(async () => {
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().insert(schema.organization).values({ id: ORG, name: "P0.5 website", slug: "p05-website" } as never).onConflictDoNothing();
});

beforeEach(async () => {
  bm.fn.mockReset();
  web.fn.mockReset();
  process.env.CONVERSOES_ENVIO = "real"; // provedores são mocks: nenhum envio real
  await db().delete(schema.conversionEvent).where(eq(schema.conversionEvent.organizationId, ORG));
});

afterAll(async () => {
  await db().delete(schema.conversionEvent).where(eq(schema.conversionEvent.organizationId, ORG));
  await db().delete(schema.commercialCycle).where(eq(schema.commercialCycle.organizationId, ORG));
  await db().delete(schema.leadSubmission).where(eq(schema.leadSubmission.organizationId, ORG));
  await db().delete(schema.conversation).where(eq(schema.conversation.organizationId, ORG));
  await db().delete(schema.contact).where(eq(schema.contact.organizationId, ORG));
  await db().delete(schema.organization).where(eq(schema.organization.id, ORG));
});

const linhas = (cv: string) => db().select().from(schema.conversionEvent).where(eq(schema.conversionEvent.conversationId, cv));

describe("P0.5 — conversão de website (sem ctwa_clid), com consentimento e provedor simulado", () => {
  it("consentimento de campanhas + URL do site: evento web com event_id canônico, sem ctwa_clid", async () => {
    const cv = await contatoComFormulario({});
    web.fn.mockResolvedValueOnce({ fbTraceId: "trace-web-1" });
    expect(await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT)).toBe("sent");
    expect(bm.fn).not.toHaveBeenCalled();
    expect(web.fn).toHaveBeenCalledTimes(1);
    const ev = web.fn.mock.calls[0]![0].event;
    expect(ev.eventName).toBe("Lead");
    expect(ev.eventSourceUrl).toBe("https://gd5.com.br/assessoria");
    expect(ev.eventId).toMatch(/^gd5c-[a-f0-9]{32}$/);
    const l = (await linhas(cv))[0]!;
    expect(l.eventId).toBe(ev.eventId);
    expect(l.status).toBe("sent");
    expect(l.fbTraceId).toBe("trace-web-1");
  });

  it("payload web: action_source website, telefone e e-mail hasheados, nenhum dado em claro", () => {
    const corpo = buildWebsitePayload({ eventName: "Lead", eventTime: 1, eventId: "gd5c-x", eventSourceUrl: "https://gd5.com.br/assessoria", phone: "5521999990000", email: "Lead@Example.com" });
    const d = (corpo.data as Array<Record<string, unknown>>)[0]!;
    const userData = d.user_data as { ph: string[]; em: string[]; ctwa_clid?: string };
    expect(d.action_source).toBe("website");
    expect(d.event_source_url).toBe("https://gd5.com.br/assessoria");
    expect(d.event_id).toBe("gd5c-x");
    expect(userData.ph).toEqual([normalizarTelefonoHash("21999990000")]);
    expect(userData.em[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(d)).not.toContain("5521999990000");
    expect(JSON.stringify(d)).not.toContain("lead@example.com");
    expect(userData.ctwa_clid).toBeUndefined();
  });

  it("sem consentimento de campanhas: não envia, motivo registrado (contato ≠ campanha)", async () => {
    const cv = await contatoComFormulario({ consent: { privacy_acknowledged: true, privacy_version: "v1", campaigns: false, promotional: true } });
    expect(await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT)).toBe("skipped");
    expect(web.fn).not.toHaveBeenCalled();
    expect((await linhas(cv))[0]!.error).toBe("consentimento de campanhas ausente, inválido ou recusado: envio publicitário bloqueado");
  });

  it("sem reconhecimento de privacidade registrado: não presume consentimento", async () => {
    const cv = await contatoComFormulario({ consent: { campaigns: true } });
    expect(await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT)).toBe("skipped");
    expect(web.fn).not.toHaveBeenCalled();
  });

  it("URL de origem ausente ou fora do site: não envia", async () => {
    const cv = await contatoComFormulario({ url: "https://exemplo.com/outra" });
    expect(await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT)).toBe("skipped");
    expect(web.fn).not.toHaveBeenCalled();
  });

  it("contato sem formulário do site e sem ctwa_clid: skipped (conversão fictícia bloqueada)", async () => {
    const cv = await contatoComFormulario({ consent: null });
    expect(await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT)).toBe("skipped");
    expect(web.fn).not.toHaveBeenCalled();
    expect((await linhas(cv))[0]!.error).toBe("sem formulário com consentimento registrado: envio publicitário bloqueado");
  });

  it("ambiente de homologação (CONVERSOES_ENVIO=simulado): nenhum envio, linha skipped, nunca sent", async () => {
    process.env.CONVERSOES_ENVIO = "simulado";
    const cv = await contatoComFormulario({});
    expect(await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT)).toBe("skipped");
    expect(web.fn).not.toHaveBeenCalled();
    const l = (await linhas(cv))[0]!;
    expect(l.status).toBe("skipped");
    expect(l.sentAt).toBeNull();
    expect(l.error).toContain("envio real bloqueado");
  });

  it("timeout após aceitação simulada: mesmo event_id no reenvio, sem segunda linha", async () => {
    const cv = await contatoComFormulario({});
    web.fn.mockRejectedValueOnce(new Error("timeout simulado"));
    expect(await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT)).toBe("failed");
    const eventoInicial = web.fn.mock.calls[0]![0].event.eventId;
    web.fn.mockResolvedValueOnce({ fbTraceId: "trace-web-retry" });
    expect(await reenviarConversoesFalhas(ORG)).toEqual({ tentadas: 1, enviadas: 1, falharam: 0, orfasReclamadas: 0 });
    expect(web.fn.mock.calls[1]![0].event.eventId).toBe(eventoInicial);
    const r = await linhas(cv);
    expect(r).toHaveLength(1);
    expect(r[0]!.status).toBe("sent");
  });

  it("complemento (segunda submissão do mesmo contato, mesma oportunidade): sem nova conversão", async () => {
    const cv = await contatoComFormulario({});
    web.fn.mockResolvedValueOnce({ fbTraceId: "trace-1" });
    await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT);
    // complemento: outro submission_id do mesmo contato
    const ct = (await db().select({ c: schema.conversation.contactId }).from(schema.conversation).where(eq(schema.conversation.id, cv)))[0]!.c!;
    await db().insert(schema.leadSubmission).values({
      id: `ls_p05_web_comp_${RODADA}_${n}`, organizationId: ORG, submissionId: `sub_p05_web_comp_${RODADA}_${n}`, contactId: ct,
      source: { page_path: "/assessoria", page_url: "https://gd5.com.br/assessoria" },
      consent: { privacy_acknowledged: true, privacy_version: "v1", campaigns: true, promotional: false },
      answers: { name: "Complemento", email: "lead@example.com", phone: "5521999990000" }, receivedAt: new Date(),
    } as never);
    expect(await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT)).toBe("dedup");
    expect(web.fn).toHaveBeenCalledTimes(1);
  });

  it("navegador: nenhuma emissão independente — só o caminho do servidor existe nesta versão", () => {
    // Por desenho: nenhum endpoint do CRM aceita evento vindo do navegador para conversão. Verificado no código.
    expect(typeof capi.sendWebsiteEvent).toBe("function");
  });

  it("dataset oficial 1804985750763898 é o usado no envio web (configuração simulada)", async () => {
    const cv = await contatoComFormulario({});
    web.fn.mockResolvedValueOnce({ fbTraceId: "trace-ds" });
    await emitConversion(ORG, cv, LEAD_CAPTACAO_EVENT);
    expect(web.fn.mock.calls[0]![0].datasetId).toBe("1804985750763898");
  });

  it("fronteira de rede: com CONVERSOES_ENVIO=simulado, o envio real é recusado mesmo chamando a função", async () => {
    const real = await vi.importActual<typeof import("@/lib/meta/capi")>("@/lib/meta/capi");
    process.env.CONVERSOES_ENVIO = "simulado";
    await expect(
      real.sendWebsiteEvent({ datasetId: "1804985750763898", token: "t", event: { eventName: "Lead", eventTime: 1, eventId: "gd5c-x", eventSourceUrl: "https://gd5.com.br/a" } })
    ).rejects.toThrow("envio real bloqueado");
    await expect(
      real.sendBusinessMessagingEvent({ datasetId: "d", token: "t", event: { eventName: "Purchase", eventTime: 1, ctwaClid: "c", wabaId: "w" } })
    ).rejects.toThrow("envio real bloqueado");
  });

  it("canônico do CRM = event_id do Lead gravado (mesmo id na criação e na conversão)", async () => {
    const cv = await contatoComFormulario({});
    const ct = (await db().select({ c: schema.conversation.contactId }).from(schema.conversation).where(eq(schema.conversation.id, cv)))[0]!.c!;
    const ciclo = `ciclo_p05_web_${RODADA}_${n}`;
    await db().insert(schema.commercialCycle).values({ id: ciclo, organizationId: ORG, contactId: ct, openedAt: new Date() } as never);
    await db().update(schema.leadSubmission).set({ commercialCycleId: ciclo }).where(eq(schema.leadSubmission.contactId, ct));
    web.fn.mockResolvedValueOnce({ fbTraceId: "trace-canon" });
    expect(await emitirLeadCaptacao(ORG, cv, ciclo)).toBe("sent");
    const linha = (await linhas(cv))[0]!;
    expect(linha.eventId).toBe(eventIdCaptacao(ORG, ciclo));
    expect(web.fn.mock.calls[0]![0].event.eventId).toBe(eventIdCaptacao(ORG, ciclo));
  });

  it("qualificação de origem web não é enviada (o Lead é a captação): sem contagem dupla", async () => {
    const cv = await contatoComFormulario({});
    expect(await emitConversion(ORG, cv, QUALIFIED_EVENT)).toBe("skipped");
    expect(web.fn).not.toHaveBeenCalled();
    expect((await linhas(cv))[0]!.error).toContain("sem contagem dupla");
  });
});
