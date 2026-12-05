import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { atividadeSchema, registrarAtividade } from "@/server/atividades";
import { eventIdCaptacao } from "@/server/attribution/conversions";

// Oportunidade em contato existente: novo ciclo, submissão, um único Lead elegível e event_id canônico.
// Executa o código real contra o Postgres de teste isolado. Envio real é bloqueado (simulado).
const db = () => getDb();
const ORG = "org_teste_p05_op";
const CONTATO = "ct_teste_p05_op";
const PHONE = "5500000000555";
const ETAPA = "stage_teste_p05_op";
const LEAD = "lead_teste_p05_op";
const CICLO_FECHADO = "ciclo_teste_p05_op_fechado";

const entrada = (sub: string, extra: Partial<Record<string, unknown>> = {}) =>
  atividadeSchema.parse({
    type: "nova_solicitacao",
    submissionId: sub,
    source: "anuncio",
    channelLabel: "Site",
    data: { name: "Teste P05", company: "TESTE EMPRESA", email: "teste.p05@example.com" },
    consent: { privacy_acknowledged: true, privacy_version: "gd5-2026-11-26", campaigns: true, promotional: false },
    ...extra,
  });

async function contar(sqlTexto: string): Promise<number> {
  const r = await db().execute(sql.raw(sqlTexto));
  return (r as unknown as { n: number }[])[0]!.n;
}

async function esperarLead(cicloId: string, ms = 5000): Promise<{ status: string; event_id: string | null }[]> {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const linhas = await db()
      .select({ status: schema.conversionEvent.status, event_id: schema.conversionEvent.eventId })
      .from(schema.conversionEvent)
      .where(and(eq(schema.conversionEvent.organizationId, ORG), eq(schema.conversionEvent.commercialCycleId, cicloId), eq(schema.conversionEvent.eventName, "Lead")));
    if (linhas.length > 0) return linhas;
    await new Promise((r) => setTimeout(r, 150));
  }
  return [];
}

beforeAll(async () => {
  process.env.CONVERSOES_ENVIO = "simulado";
  const d = db();
  await d.execute(sql`delete from organization where id = ${ORG}`);
  await d.insert(schema.organization).values({ id: ORG, name: "Teste P05 oportunidade", slug: "teste-p05-op" });
  await d.insert(schema.pipelineStage).values({ id: ETAPA, organizationId: ORG, name: "Novo", position: 0, kind: "open" } as never);
  await d.insert(schema.contact).values({ id: CONTATO, organizationId: ORG, channel: "whatsapp", waIdentity: PHONE, phone: PHONE, name: "Teste P05" } as never);
  await d.insert(schema.lead).values({ id: LEAD, organizationId: ORG, contactId: CONTATO, stageId: ETAPA, position: 0 } as never);
  // Ciclo anterior já encerrado (oportunidade concluída)
  await d.insert(schema.commercialCycle).values({
    id: CICLO_FECHADO,
    organizationId: ORG,
    contactId: CONTATO,
    openedAt: new Date("2026-11-01T10:00:00Z"),
    closedAt: new Date("2026-11-02T10:00:00Z"),
    closeReason: "teste-p05",
  } as never);
});

describe("oportunidade em contato existente (código real)", () => {
  let cicloNovo = "";
  let eventoNovo = "";

  it("contato com ciclo encerrado: nova submissão abre ciclo, grava submissão com consentimento e devolve event_id canônico", async () => {
    const r = await registrarAtividade(ORG, CONTATO, entrada("sub-op-0001-aaaa"));
    expect(r.duplicate).toBe(false);
    const [ativ] = await db().select({ cycleId: schema.commercialActivity.cycleId }).from(schema.commercialActivity).where(eq(schema.commercialActivity.id, r.id));
    cicloNovo = ativ!.cycleId!;
    expect(cicloNovo).not.toBe(CICLO_FECHADO);
    expect(r.eventId).toBe(eventIdCaptacao(ORG, cicloNovo));
    eventoNovo = r.eventId!;

    const [sub] = await db().select().from(schema.leadSubmission).where(and(eq(schema.leadSubmission.organizationId, ORG), eq(schema.leadSubmission.submissionId, "sub-op-0001-aaaa")));
    expect(sub).toBeDefined();
    expect(sub!.commercialCycleId).toBe(cicloNovo);
    expect(sub!.contactId).toBe(CONTATO);
    expect((sub!.consent as Record<string, unknown>).campaigns).toBe(true);
    expect((sub!.consent as Record<string, unknown>).privacy_acknowledged).toBe(true);
  });

  it("emite exatamente um Lead para o ciclo novo, com o mesmo event_id canônico", async () => {
    const linhas = await esperarLead(cicloNovo);
    expect(linhas.length).toBe(1);
    expect(linhas[0]!.event_id).toBe(eventoNovo);
  });

  it("reenvio da mesma submissão não cria ciclo, submissão nem Lead adicional", async () => {
    const ciclosAntes = await contar(`select count(*)::int as n from commercial_cycle where organization_id='${ORG}'`);
    const subsAntes = await contar(`select count(*)::int as n from lead_submission where organization_id='${ORG}'`);
    const r = await registrarAtividade(ORG, CONTATO, entrada("sub-op-0001-aaaa"));
    expect(r.duplicate).toBe(true);
    expect(r.eventId).toBe(eventoNovo);
    await new Promise((x) => setTimeout(x, 300));
    expect(await contar(`select count(*)::int as n from commercial_cycle where organization_id='${ORG}'`)).toBe(ciclosAntes);
    expect(await contar(`select count(*)::int as n from lead_submission where organization_id='${ORG}'`)).toBe(subsAntes);
    expect((await esperarLead(cicloNovo)).length).toBe(1);
  });

  it("atividade criada antes da regra é recuperada na reexecução: grava submissão e um Lead do ciclo", async () => {
    // Simula atividade antiga sem submissão de oportunidade (estado produzido antes desta correção)
    await db().execute(sql`delete from lead_submission where organization_id=${ORG} and submission_id='sub-op-0001-aaaa'`);
    await db().execute(sql`delete from conversion_event where organization_id=${ORG} and commercial_cycle_id=${cicloNovo}`);
    const r = await registrarAtividade(ORG, CONTATO, entrada("sub-op-0001-aaaa"));
    expect(r.duplicate).toBe(true);
    expect(r.eventId).toBe(eventoNovo);
    const subs = await contar(`select count(*)::int as n from lead_submission where organization_id='${ORG}' and submission_id='sub-op-0001-aaaa'`);
    expect(subs).toBe(1);
    expect((await esperarLead(cicloNovo)).length).toBe(1);
  });

  it("nova submissão legítima com ciclo ainda aberto: reutiliza o ciclo e não duplica o Lead", async () => {
    const r = await registrarAtividade(ORG, CONTATO, entrada("sub-op-0002-bbbb"));
    expect(r.duplicate).toBe(false);
    expect(r.eventId).toBe(eventoNovo);
    await new Promise((x) => setTimeout(x, 300));
    expect((await esperarLead(cicloNovo)).length).toBe(1);
  });

  it("não cria contato duplicado", async () => {
    expect(await contar(`select count(*)::int as n from contact where organization_id='${ORG}' and phone='${PHONE}'`)).toBe(1);
  });

  it("contato sem consentimento publicitário: submissão gravada com campaigns=false e nenhum Lead enviado", async () => {
    // Ciclo do contato fecha e uma nova submissão sem campanhas abre outro ciclo
    await db().update(schema.commercialCycle).set({ closedAt: new Date(), closeReason: "teste-p05-consent" }).where(and(eq(schema.commercialCycle.organizationId, ORG), eq(schema.commercialCycle.contactId, CONTATO), sql`closed_at is null`));
    const r = await registrarAtividade(ORG, CONTATO, entrada("sub-op-0003-cccc", { consent: { privacy_acknowledged: true, privacy_version: "gd5-2026-11-26", campaigns: false, promotional: false } }));
    expect(r.duplicate).toBe(false);
    const [sub] = await db().select().from(schema.leadSubmission).where(and(eq(schema.leadSubmission.organizationId, ORG), eq(schema.leadSubmission.submissionId, "sub-op-0003-cccc")));
    expect((sub!.consent as Record<string, unknown>).campaigns).toBe(false);
    const linhas = await esperarLead(sub!.commercialCycleId!, 1500);
    // Elegibilidade web exige consentimento de campanhas: a conversão, se criada, fica fora de envio
    for (const l of linhas) expect(l.status).not.toBe("sent");
  });
});
