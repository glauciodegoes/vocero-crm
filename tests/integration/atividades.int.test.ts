import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { atividadeSchema, registrarAtividade, AtividadeError, listarAtividades } from "@/server/atividades";

// Executa o código real contra o Postgres de teste (DATABASE_URL isolada, nunca o staging).
const db = () => getDb();
const ORG_A = "org_teste_a";
const ORG_B = "org_teste_b";
const CONTATO_A = "ct_teste_a";
const CONTATO_SEM_LEAD = "ct_teste_sem_lead";
const CONTATO_B = "ct_teste_b";
const LEAD_A = "lead_teste_a";
const ETAPA_A = "stage_teste_a";

const entrada = (sub: string, extra: Partial<Record<string, unknown>> = {}) =>
  atividadeSchema.parse({ type: "nova_solicitacao", submissionId: sub, source: "anuncio", channelLabel: "Google Ads (clique rastreado)", data: { company: "TESTE", city: "Teste" }, ...extra });

beforeAll(async () => {
  const d = db();
  await d.execute(sql`truncate table commercial_activity, lead_stage_event, lead_submission, lead, contact, pipeline_stage, organization restart identity cascade`);
  await d.insert(schema.organization).values([{ id: ORG_A, name: "Teste A", slug: "teste-a" }, { id: ORG_B, name: "Teste B", slug: "teste-b" }]);
  await d.insert(schema.pipelineStage).values({ id: ETAPA_A, organizationId: ORG_A, name: "Novo", position: 0, kind: "open" } as never);
  await d.insert(schema.contact).values([
    { id: CONTATO_A, organizationId: ORG_A, channel: "whatsapp", waIdentity: "5500000000101", phone: "5500000000101", name: "Contato A" } as never,
    { id: CONTATO_SEM_LEAD, organizationId: ORG_A, channel: "whatsapp", waIdentity: "5500000000102", phone: "5500000000102", name: "Sem lead" } as never,
    { id: CONTATO_B, organizationId: ORG_B, channel: "whatsapp", waIdentity: "5500000000103", phone: "5500000000103", name: "Contato B" } as never,
  ]);
  await d.insert(schema.lead).values({ id: LEAD_A, organizationId: ORG_A, contactId: CONTATO_A, stageId: ETAPA_A, position: 0 } as never);
});

async function contar(tabela: "commercial_activity" | "lead_stage_event") {
  const r = await db().execute(sql.raw(`select count(*)::int as n from ${tabela}`));
  return (r as unknown as { n: number }[])[0]!.n;
}

describe("nova solicitação como atividade (código real)", () => {
  it("registra a solicitação no lead existente, sinaliza a equipe e não muda o estágio", async () => {
    const etapaAntes = (await db().select({ s: schema.lead.stageId }).from(schema.lead).where(eq(schema.lead.id, LEAD_A)))[0]!.s;
    const eventosAntes = await contar("lead_stage_event");
    const r = await registrarAtividade(ORG_A, CONTATO_A, entrada("sub-novo-0001"));
    expect(r.duplicate).toBe(false);
    expect(r.leadId).toBe(LEAD_A);
    expect(r.notified).toBe(true);
    const etapaDepois = (await db().select({ s: schema.lead.stageId }).from(schema.lead).where(eq(schema.lead.id, LEAD_A)))[0]!.s;
    expect(etapaDepois).toBe(etapaAntes);
    expect(await contar("lead_stage_event")).toBe(eventosAntes);
    const linha = (await db().select().from(schema.commercialActivity).where(eq(schema.commercialActivity.id, r.id)))[0]!;
    expect(linha.source).toBe("anuncio");
    expect(linha.channelLabel).toBe("Google Ads (clique rastreado)");
    expect(linha.teamNotifiedAt).not.toBeNull();
    expect(linha.occurredAt).toBeInstanceOf(Date);
  });

  it("reenvio da mesma submissão não cria nova atividade (idempotência)", async () => {
    const antes = await contar("commercial_activity");
    const r = await registrarAtividade(ORG_A, CONTATO_A, entrada("sub-novo-0001"));
    expect(r.duplicate).toBe(true);
    expect(await contar("commercial_activity")).toBe(antes);
  });

  it("envios concorrentes da mesma submissão geram exatamente uma atividade", async () => {
    const antes = await contar("commercial_activity");
    const resultados = await Promise.allSettled(Array.from({ length: 6 }, () => registrarAtividade(ORG_A, CONTATO_A, entrada("sub-concorr-0002"))));
    const sucesso = resultados.filter((x) => x.status === "fulfilled").length;
    expect(sucesso).toBeGreaterThanOrEqual(1);
    expect(await contar("commercial_activity")).toBe(antes + 1);
  });

  it("nova submissão legítima do mesmo contato é atividade distinta", async () => {
    const antes = await contar("commercial_activity");
    const r = await registrarAtividade(ORG_A, CONTATO_A, entrada("sub-novo-0003"));
    expect(r.duplicate).toBe(false);
    expect(await contar("commercial_activity")).toBe(antes + 1);
  });

  it("contato sem lead registra a atividade sem lead", async () => {
    const r = await registrarAtividade(ORG_A, CONTATO_SEM_LEAD, entrada("sub-sem-lead-0004"));
    expect(r.leadId).toBeNull();
    expect(r.duplicate).toBe(false);
  });

  it("isolamento: contato de outra organização não é acessível", async () => {
    await expect(registrarAtividade(ORG_A, CONTATO_B, entrada("sub-cruzado-0005"))).rejects.toBeInstanceOf(AtividadeError);
    const listadas = await listarAtividades(ORG_B, CONTATO_A);
    expect(listadas).toHaveLength(0);
  });

  it("restrição lead_contact_uq permanece: um segundo lead para o contato é recusado", async () => {
    await expect(db().insert(schema.lead).values({ id: "lead_dup", organizationId: ORG_A, contactId: CONTATO_A, stageId: ETAPA_A, position: 1 } as never)).rejects.toThrow();
  });

  it("listagem devolve as atividades do contato da organização", async () => {
    const lista = await listarAtividades(ORG_A, CONTATO_A);
    expect(lista.length).toBeGreaterThanOrEqual(3);
    expect(lista.every((a) => a.type === "nova_solicitacao")).toBe(true);
  });
});
