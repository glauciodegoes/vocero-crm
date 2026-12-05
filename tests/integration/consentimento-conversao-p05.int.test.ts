import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { emitConversion, eventIdEstavel, reenviarConversoesFalhas } from "@/server/attribution/conversions";

// Decisão P05: modo REAL com consentimento de campanhas recusado não envia nada e a linha fica skipped.
// Mudança posterior de preferência não reenvia o evento bloqueado. Banco de teste isolado; graph não é chamado.
const ORG = "org_teste_p05_cons";
const CONTATO = "ct_teste_p05_cons";
const CONVERSA = "cv_teste_p05_cons";
const CICLO = "ciclo_teste_p05_cons";

const db = () => getDb();

beforeAll(async () => {
  process.env.CONVERSOES_ENVIO = "real";
  const d = db();
  await d.execute(sql`delete from organization where id = ${ORG}`);
  await d.insert(schema.organization).values({ id: ORG, name: "Teste P05 consentimento", slug: "teste-p05-cons" });
  await d.insert(schema.contact).values({ id: CONTATO, organizationId: ORG, channel: "whatsapp", waIdentity: "5500000000881", phone: "5500000000881", name: "Teste cons" } as never);
  await d.insert(schema.conversation).values({ id: CONVERSA, organizationId: ORG, contactId: CONTATO, channel: "whatsapp" } as never);
  await d.insert(schema.commercialCycle).values({ id: CICLO, organizationId: ORG, contactId: CONTATO, openedAt: new Date(Date.now() - 3600_000) } as never);
  await d.insert(schema.leadSubmission).values({
    id: "lsub_teste_p05_cons",
    organizationId: ORG,
    submissionId: "sub-cons-0001",
    eventId: null,
    commercialCycleId: CICLO,
    contactId: CONTATO,
    leadId: null,
    source: { page_url: "https://gd5.com.br/" },
    consent: { privacy_acknowledged: true, privacy_version: "gd5-2026-11-26", campaigns: false, promotional: false },
    answers: { name: "Teste cons", phone: "5500000000881", email: "teste.cons@example.com" },
  } as never);
});

describe("consentimento de campanhas bloqueia envio no modo real (código real)", () => {
  it("campanhas recusadas: evento fica skipped com o motivo de consentimento, sem envio", async () => {
    const out = await emitConversion(ORG, CONVERSA, "Lead", undefined, CICLO);
    expect(out).toBe("skipped");
    const [linha] = await db()
      .select({ status: schema.conversionEvent.status, error: schema.conversionEvent.error })
      .from(schema.conversionEvent)
      .where(eq(schema.conversionEvent.eventId, eventIdEstavel(ORG, CICLO, "", "Lead")));
    expect(linha!.status).toBe("skipped");
    expect(linha!.error).toMatch(/consentimento de campanhas/);
  });

  it("mudança posterior de preferência não reenvia o evento bloqueado", async () => {
    await db().execute(sql`update lead_submission set consent = jsonb_set(consent, '{campaigns}', 'true'::jsonb) where submission_id = 'sub-cons-0001'`);
    await reenviarConversoesFalhas(ORG);
    const [linha] = await db()
      .select({ status: schema.conversionEvent.status })
      .from(schema.conversionEvent)
      .where(eq(schema.conversionEvent.eventId, eventIdEstavel(ORG, CICLO, "", "Lead")));
    expect(linha!.status).toBe("skipped");
  });

  it("evento emitido de novo para o mesmo ciclo continua deduplicado (sem nova linha)", async () => {
    const out = await emitConversion(ORG, CONVERSA, "Lead", undefined, CICLO);
    expect(out).toBe("dedup");
    const linhas = await db()
      .select({ id: schema.conversionEvent.id })
      .from(schema.conversionEvent)
      .where(eq(schema.conversionEvent.commercialCycleId, CICLO));
    expect(linhas).toHaveLength(1);
  });
});
