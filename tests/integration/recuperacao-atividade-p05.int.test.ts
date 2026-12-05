import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { atividadeSchema, registrarAtividade } from "@/server/atividades";
import { eventIdCaptacao } from "@/server/attribution/conversions";

// Recuperação de atividade criada pela versão anterior (sem ciclo e sem lead_submission).
// Código real contra o Postgres de teste isolado. Envio real bloqueado (simulado).
const ORG = "org_teste_p05_rec";
const CONTATO_COM_CICLO = "ct_teste_p05_rec_a";
const CONTATO_SEM_CICLO = "ct_teste_p05_rec_b";
const CICLO_ABERTO = "ciclo_teste_p05_rec_a";
const HORA = 3600_000;

const entrada = (sub: string) =>
  atividadeSchema.parse({
    type: "nova_solicitacao",
    submissionId: sub,
    source: "anuncio",
    channelLabel: "Site",
    data: { name: "Teste P05 rec", company: "TESTE EMPRESA", email: "teste.rec@example.com" },
    consent: { privacy_acknowledged: true, privacy_version: "gd5-2026-11-26", campaigns: true, promotional: false },
  });

const db = () => getDb();

async function contar(tabela: string, filtro: string): Promise<number> {
  const r = await db().execute(sql.raw(`select count(*)::int as n from ${tabela} where ${filtro}`));
  return (r as unknown as { n: number }[])[0]!.n;
}

async function inserirAtividadeAntiga(sub: string, contatoId: string, ocorreuEm: Date) {
  await db().insert(schema.commercialActivity).values({
    id: newId("commercialActivity"),
    organizationId: ORG,
    contactId: contatoId,
    leadId: null,
    cycleId: null,
    type: "nova_solicitacao",
    submissionId: sub,
    source: "anuncio",
    channelLabel: "Site",
    data: { name: "Teste P05 rec" },
    occurredAt: ocorreuEm,
  } as never);
}

beforeAll(async () => {
  process.env.CONVERSOES_ENVIO = "simulado";
  const d = db();
  await d.execute(sql`delete from organization where id = ${ORG}`);
  await d.insert(schema.organization).values({ id: ORG, name: "Teste P05 recuperação", slug: "teste-p05-rec" });
  await d.insert(schema.pipelineStage).values({ id: "stage_teste_p05_rec", organizationId: ORG, name: "Novo", position: 0, kind: "open" } as never);
  await d.insert(schema.contact).values({ id: CONTATO_COM_CICLO, organizationId: ORG, channel: "whatsapp", waIdentity: "5500000000661", phone: "5500000000661", name: "Teste rec A" } as never);
  await d.insert(schema.contact).values({ id: CONTATO_SEM_CICLO, organizationId: ORG, channel: "whatsapp", waIdentity: "5500000000662", phone: "5500000000662", name: "Teste rec B" } as never);
  // Ciclo aberto desde 2 dias: cobre atividades ocorridas depois dessa data.
  await d.insert(schema.commercialCycle).values({ id: CICLO_ABERTO, organizationId: ORG, contactId: CONTATO_COM_CICLO, openedAt: new Date(Date.now() - 48 * HORA) } as never);
  // Atividade antiga (1h atrás), criada pela versão anterior: sem ciclo e sem submissão.
  await inserirAtividadeAntiga("sub-rec-0001-aaaa", CONTATO_COM_CICLO, new Date(Date.now() - HORA));
  // Atividade de contato sem nenhum ciclo cobrindo a data (ocorrida há 1 ano).
  await inserirAtividadeAntiga("sub-rec-0002-bbbb", CONTATO_SEM_CICLO, new Date(Date.now() - 365 * 24 * HORA));
  // Atividade para teste de concorrência (ciclo aberto cobre a data).
  await inserirAtividadeAntiga("sub-rec-0003-cccc", CONTATO_COM_CICLO, new Date(Date.now() - 2 * HORA));
});

describe("recuperação de atividade antiga sem lead_submission (código real)", () => {
  it("reenvio associa ao ciclo que cobre a data, devolve event_id canônico e grava submissão", async () => {
    const r = await registrarAtividade(ORG, CONTATO_COM_CICLO, entrada("sub-rec-0001-aaaa"));
    expect(r.duplicate).toBe(true);
    expect(r.eventId).toBe(eventIdCaptacao(ORG, CICLO_ABERTO));
    const [ativ] = await db().select({ cycleId: schema.commercialActivity.cycleId }).from(schema.commercialActivity).where(eq(schema.commercialActivity.submissionId, "sub-rec-0001-aaaa"));
    expect(ativ!.cycleId).toBe(CICLO_ABERTO);
    expect(await contar("lead_submission", `organization_id='${ORG}' and submission_id='sub-rec-0001-aaaa' and commercial_cycle_id='${CICLO_ABERTO}'`)).toBe(1);
  });

  it("reenvios repetidos não duplicam submissão, ciclo nem Lead", async () => {
    const ciclosAntes = await contar("commercial_cycle", `organization_id='${ORG}'`);
    await registrarAtividade(ORG, CONTATO_COM_CICLO, entrada("sub-rec-0001-aaaa"));
    await registrarAtividade(ORG, CONTATO_COM_CICLO, entrada("sub-rec-0001-aaaa"));
    expect(await contar("commercial_cycle", `organization_id='${ORG}'`)).toBe(ciclosAntes);
    expect(await contar("lead_submission", `organization_id='${ORG}' and submission_id='sub-rec-0001-aaaa'`)).toBe(1);
    expect(await contar("conversion_event", `organization_id='${ORG}' and commercial_cycle_id='${CICLO_ABERTO}' and event_name='Lead'`)).toBe(1);
  });

  it("atividade fora de qualquer ciclo: não cria ciclo retroativo nem oportunidade", async () => {
    const ciclosAntes = await contar("commercial_cycle", `organization_id='${ORG}' and contact_id='${CONTATO_SEM_CICLO}'`);
    const r = await registrarAtividade(ORG, CONTATO_SEM_CICLO, entrada("sub-rec-0002-bbbb"));
    expect(r.duplicate).toBe(true);
    expect(r.eventId).toBeNull();
    expect(await contar("commercial_cycle", `organization_id='${ORG}' and contact_id='${CONTATO_SEM_CICLO}'`)).toBe(ciclosAntes);
    expect(await contar("lead_submission", `organization_id='${ORG}' and submission_id='sub-rec-0002-bbbb'`)).toBe(0);
  });

  it("reenvios concorrentes da mesma atividade geram uma única submissão e um único Lead", async () => {
    await Promise.all([
      registrarAtividade(ORG, CONTATO_COM_CICLO, entrada("sub-rec-0003-cccc")),
      registrarAtividade(ORG, CONTATO_COM_CICLO, entrada("sub-rec-0003-cccc")),
      registrarAtividade(ORG, CONTATO_COM_CICLO, entrada("sub-rec-0003-cccc")),
    ]);
    await new Promise((x) => setTimeout(x, 400));
    expect(await contar("lead_submission", `organization_id='${ORG}' and submission_id='sub-rec-0003-cccc'`)).toBe(1);
    const [ativ] = await db().select({ cycleId: schema.commercialActivity.cycleId }).from(schema.commercialActivity).where(eq(schema.commercialActivity.submissionId, "sub-rec-0003-cccc"));
    expect(ativ!.cycleId).toBe(CICLO_ABERTO);
    expect(await contar("conversion_event", `organization_id='${ORG}' and commercial_cycle_id='${CICLO_ABERTO}' and event_name='Lead'`)).toBe(1);
  });
});
