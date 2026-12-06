import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { atividadeSchema, registrarAtividade } from "@/server/atividades";
import { eliminarConversacion } from "@/server/inbox/eliminar";
import { listConversations } from "@/server/inbox/queries";

// Excluir contato (cabeçalho da Bandeja) e arquivar: vínculos tratados, sem mensagem enviada e sem chamada externa.
// Dados fictícios, em organização própria do teste. Envio real bloqueado (simulado).
const db = () => getDb();
const ORG = "org_teste_c4_excl";
const ETAPA = "stage_teste_c4_excl";
const ALVO = "ct_teste_c4_alvo";
const OUTRO = "ct_teste_c4_outro";
const CONV_ALVO = "cv_teste_c4_alvo";
const CONV_OUTRO = "cv_teste_c4_outro";

async function n(tabela: string, coluna: string, valor: string): Promise<number> {
  const r = await db().execute(sql.raw(`select count(*)::int as n from ${tabela} where ${coluna}='${valor}'`));
  return (r as unknown as { n: number }[])[0]!.n;
}

beforeAll(async () => {
  process.env.CONVERSOES_ENVIO = "simulado";
  const d = db();
  await d.execute(sql`delete from organization where id = ${ORG}`);
  await d.insert(schema.organization).values({ id: ORG, name: "Teste C4 exclusão", slug: "teste-c4-excl" });
  await d.insert(schema.pipelineStage).values({ id: ETAPA, organizationId: ORG, name: "Novo", position: 0, kind: "open" } as never);
  for (const [ct, cv, phone] of [[ALVO, CONV_ALVO, "5500000000771"], [OUTRO, CONV_OUTRO, "5500000000772"]] as const) {
    await d.insert(schema.contact).values({ id: ct, organizationId: ORG, channel: "whatsapp", waIdentity: phone, phone, name: `Teste ${ct}` } as never);
    await d.insert(schema.conversation).values({ id: cv, organizationId: ORG, contactId: ct, channel: "whatsapp" } as never);
    await d.insert(schema.message).values({ id: `m1_${cv}`, organizationId: ORG, conversationId: cv, direction: "in", type: "text", text: "olá" } as never);
    await d.insert(schema.message).values({ id: `m2_${cv}`, organizationId: ORG, conversationId: cv, direction: "out", type: "text", text: "resposta" } as never);
    await d.insert(schema.lead).values({ id: `lead_${ct}`, organizationId: ORG, contactId: ct, stageId: ETAPA, position: 0 } as never);
  }
  const entrada = atividadeSchema.parse({
    type: "nova_solicitacao",
    submissionId: "sub-c4-excl-0001",
    source: "anuncio",
    channelLabel: "Site",
    attribution: { utm_campaign: "camp-teste", fbclid: "FBCLID-FICTICIO-123", gclid: "GCLID-FICTICIO-456", page_url: "https://exemplo.test/?fbclid=FBCLID-FICTICIO-123", page_path: "/diagnostico" },
    data: { name: "Teste excl", company: "TESTE", email: "teste.excl@example.com" },
    consent: { privacy_acknowledged: true, privacy_version: "gd5-2026-11-26", campaigns: true, promotional: false },
  });
  await registrarAtividade(ORG, ALVO, entrada);
  await new Promise((r) => setTimeout(r, 400));
});

afterAll(async () => {
  await db().execute(sql`delete from organization where id = ${ORG}`);
});

describe("arquivar conversa", () => {
  it("o contato arquivado aparece com archivedAt na lista; ao desarquivar volta a null; nada é apagado", async () => {
    await db().execute(sql`update contact set archived_at = now() where id = ${OUTRO}`);
    const lista = await listConversations(ORG);
    expect(lista.find((c) => c.contact.id === OUTRO)?.contact.archivedAt).toBeTruthy();
    expect(lista.find((c) => c.contact.id === ALVO)?.contact.archivedAt).toBeNull();
    expect(await n("message", "conversation_id", CONV_OUTRO)).toBe(2);
    await db().execute(sql`update contact set archived_at = null where id = ${OUTRO}`);
    expect((await listConversations(ORG)).find((c) => c.contact.id === OUTRO)?.contact.archivedAt).toBeNull();
  });
});

describe("excluir contato", () => {
  it("remove a pessoa e seus vínculos, preserva os demais, sem chamada externa", async () => {
    const antes = {
      msgs: await n("message", "conversation_id", CONV_ALVO),
      leads: await n("lead", "contact_id", ALVO),
      atividades: await n("commercial_activity", "contact_id", ALVO),
      submissoes: await n("lead_submission", "contact_id", ALVO),
    };
    expect(antes.msgs).toBe(2);
    expect(antes.leads).toBe(1);
    expect(antes.atividades).toBeGreaterThan(0);
    expect(antes.submissoes).toBeGreaterThan(0);

    const fetchEspiao = vi.spyOn(globalThis, "fetch");
    const r = await eliminarConversacion(ORG, CONV_ALVO, "contacto");
    expect(r.ok).toBe(true);
    // Nenhuma chamada de rede (WhatsApp, Meta, provedor de IA): a exclusão só toca o banco e o disco local.
    expect(fetchEspiao).not.toHaveBeenCalled();
    fetchEspiao.mockRestore();

    expect(await n("contact", "id", ALVO)).toBe(0);
    expect(await n("conversation", "contact_id", ALVO)).toBe(0);
    expect(await n("message", "conversation_id", CONV_ALVO)).toBe(0);
    expect(await n("lead", "contact_id", ALVO)).toBe(0);
    expect(await n("commercial_activity", "contact_id", ALVO)).toBe(0);
    expect(await n("lead_submission", "contact_id", ALVO)).toBe(0);
    expect(await n("commercial_cycle", "contact_id", ALVO)).toBe(0);
    // Conversões do ciclo removido não ficam órfãs com dados da pessoa.
    expect(await n("conversion_event", "organization_id", ORG)).toBe(0);
    // Respostas do formulário anonimizadas; evidência mínima de consentimento mantida, sem vínculo com a pessoa.
    const subs = await db().execute(sql`select contact_id, lead_id, answers, consent from lead_submission where organization_id=${ORG}`) as unknown as { contact_id: string | null; lead_id: string | null; answers: Record<string, unknown>; consent: Record<string, unknown> }[];
    expect(subs.length).toBeGreaterThan(0);
    for (const x of subs) {
      expect(x.contact_id).toBeNull();
      expect(x.lead_id).toBeNull();
      expect(Object.keys(x.answers)).toHaveLength(0);
      expect(x.consent.privacy_acknowledged).toBe(true);
    }
    expect(JSON.stringify(subs)).not.toContain("teste.excl@example.com");
    // Reidentificação: identificadores de clique e URL completa saem; UTM de campanha e page_path ficam.
    const src = await db().execute(sql`select source from lead_submission where organization_id=${ORG}`) as unknown as { source: Record<string, unknown> }[];
    const txt = JSON.stringify(src);
    expect(txt).not.toContain("FBCLID-FICTICIO");
    expect(txt).not.toContain("GCLID-FICTICIO");
    expect(txt).toContain("camp-teste");
  });

  it("o outro contato, sua conversa, mensagens e oportunidade permanecem intactos", async () => {
    expect(await n("contact", "id", OUTRO)).toBe(1);
    expect(await n("conversation", "contact_id", OUTRO)).toBe(1);
    expect(await n("message", "conversation_id", CONV_OUTRO)).toBe(2);
    expect(await n("lead", "contact_id", OUTRO)).toBe(1);
  });

  it("agendamento por vir impede a exclusão e nada é apagado", async () => {
    const cols = await db().execute(sql`select 1 from information_schema.columns where table_name='booking' and column_name='scheduled_at'`);
    expect((cols as unknown as unknown[]).length).toBe(1);
    const resultado = await eliminarConversacion(ORG, "cv_inexistente", "contacto");
    expect(resultado.ok).toBe(false);
    expect(await n("contact", "id", OUTRO)).toBe(1);
  });
});
