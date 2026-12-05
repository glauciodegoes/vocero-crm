import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { cicloParaChegada } from "@/server/ciclos";
import { createLeadForContact } from "@/server/inbox/lead-activity";
import { recuperarSubmissaoParcial } from "@/server/submissao-recuperacao";

// P0.5 — recuperação de falha parcial, banco de TESTE isolado (vocero_teste_p04). Nunca homolog nem staging.
const ORG = "org_p05_recup";
const ORG_OUTRA = "org_p05_recup_outra";
const FONE = "5500000005001";
const FONE_NOVO = "5500000005002";
const db = () => getDb();

const base = (submissionId: string, eventId: string | null, phone = FONE) => ({
  organizationId: ORG, phone, submissionId, eventId,
  source: {}, consent: {}, answers: { name: "Teste" },
});

beforeAll(async () => {
  if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_p04")) throw new Error("DATABASE_URL deve apontar para vocero_teste_p04");
  await db().insert(schema.organization).values([
    { id: ORG, name: "P0.5 recuperação", slug: "p05-recup" },
    { id: ORG_OUTRA, name: "P0.5 recuperação outra", slug: "p05-recup-outra" },
  ] as never).onConflictDoNothing();
  await db().insert(schema.pipelineStage).values({ id: "stg_p05_recup", organizationId: ORG, name: "Novo", position: 1, kind: "open" } as never).onConflictDoNothing();
  // Estado após a queda: contato gravado, com lead criado antes; submissão ausente.
  await db().insert(schema.contact).values([
    { id: "ct_p05_recup", organizationId: ORG, channel: "whatsapp", waIdentity: FONE, phone: FONE, name: "Parcial" },
    { id: "ct_p05_recup_outra", organizationId: ORG_OUTRA, channel: "whatsapp", waIdentity: FONE, phone: FONE, name: "Outra org" },
  ] as never).onConflictDoNothing();
  await createLeadForContact({ organizationId: ORG, contactId: "ct_p05_recup", source: "sistema" });
});

afterAll(async () => {
  for (const org of [ORG, ORG_OUTRA]) {
    await db().delete(schema.leadSubmission).where(eq(schema.leadSubmission.organizationId, org));
    await db().delete(schema.commercialCycle).where(eq(schema.commercialCycle.organizationId, org));
    await db().delete(schema.lead).where(eq(schema.lead.organizationId, org));
    await db().delete(schema.contact).where(eq(schema.contact.organizationId, org));
    await db().delete(schema.pipelineStage).where(eq(schema.pipelineStage.organizationId, org));
    await db().delete(schema.organization).where(eq(schema.organization.id, org));
  }
});

const submissoes = (sub: string) =>
  db().select().from(schema.leadSubmission).where(and(eq(schema.leadSubmission.organizationId, ORG), eq(schema.leadSubmission.submissionId, sub)));

describe("P0.5 — recuperação de falha parcial", () => {
  it("contato sem submissão: recupera, reaproveita o lead e liga ao ciclo da chegada", async () => {
    const [leadAntes] = await db().select({ id: schema.lead.id }).from(schema.lead).where(eq(schema.lead.contactId, "ct_p05_recup"));
    const r = await recuperarSubmissaoParcial(base("sub-recup-0001", "evt-recup-0001"));
    expect(r).not.toBeNull();
    expect(r!.contactId).toBe("ct_p05_recup");
    expect(r!.leadId).toBe(leadAntes!.id);
    const [linha] = await submissoes("sub-recup-0001");
    expect(linha!.eventId).toBe("evt-recup-0001");
    expect(linha!.commercialCycleId).toBe(r!.cicloId);
    expect(linha!.contactId).toBe("ct_p05_recup");
    expect(linha!.leadId).toBe(leadAntes!.id);
    const leads = await db().select({ id: schema.lead.id }).from(schema.lead).where(eq(schema.lead.contactId, "ct_p05_recup"));
    expect(leads).toHaveLength(1);
  });

  it("não recupera quando a submissão já existe (reenvio comum)", async () => {
    expect(await recuperarSubmissaoParcial(base("sub-recup-0001", "evt-recup-0009"))).toBeNull();
    expect(await submissoes("sub-recup-0001")).toHaveLength(1);
  });

  it("não recupera quando o event_id já pertence a outra submissão da organização", async () => {
    expect(await recuperarSubmissaoParcial(base("sub-recup-0002", "evt-recup-0001"))).toBeNull();
    expect(await submissoes("sub-recup-0002")).toHaveLength(0);
  });

  it("não recupera contato inexistente nesta organização (identidade de outra organização não conta)", async () => {
    expect(await recuperarSubmissaoParcial(base("sub-recup-0003", null, FONE_NOVO))).toBeNull();
    expect(await submissoes("sub-recup-0003")).toHaveLength(0);
    const contatosNovos = await db().select({ id: schema.contact.id }).from(schema.contact).where(and(eq(schema.contact.organizationId, ORG), eq(schema.contact.waIdentity, FONE_NOVO)));
    expect(contatosNovos).toHaveLength(0);
  });

  it("cinco recuperações simultâneas da mesma submissão geram uma única linha", async () => {
    await db().delete(schema.leadSubmission).where(and(eq(schema.leadSubmission.organizationId, ORG), eq(schema.leadSubmission.submissionId, "sub-recup-0004")));
    const res = await Promise.all(Array.from({ length: 5 }, (_, i) => recuperarSubmissaoParcial(base("sub-recup-0004", `evt-recup-c${i}`))));
    expect(res.filter((r) => r !== null).length).toBeGreaterThanOrEqual(1);
    expect(await submissoes("sub-recup-0004")).toHaveLength(1);
    const ciclo = await cicloParaChegada(ORG, "ct_p05_recup");
    const [linha] = await submissoes("sub-recup-0004");
    expect(linha!.commercialCycleId).toBe(ciclo);
  });
});
