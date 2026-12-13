import { beforeAll, describe, expect, it } from "vitest";
import { eq, like, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { atividadeSchema, registrarAtividade } from "@/server/atividades";
import { complementarAtividade } from "@/server/atividades-complemento";
import { gerarDossiePreReuniao } from "@/server/formulario/dossie-pre-reuniao";

// Ponta a ponta em Postgres descartável: DATABASE_URL isolada, nunca produção/staging.
if (!String(process.env.DATABASE_URL ?? "").includes("vocero_teste_dossie")) {
  throw new Error("DATABASE_URL deve apontar para vocero_teste_dossie");
}

const ORG = "org_teste_dossie";
const CONTATO = "ct_teste_dossie";
const ETAPA = "stage_teste_dossie";
const LEAD = "lead_teste_dossie";
const SUB = "sub-dossie-0001";

async function notasDossie() {
  return getDb()
    .select({ texto: schema.conversationNote.texto })
    .from(schema.conversationNote)
    .where(
      eq(schema.conversationNote.organizationId, ORG)
    )
    .then((rows) => rows.filter((r) => r.texto.includes("[dossie-pre-reuniao:")));
}

beforeAll(async () => {
  const d = getDb();
  await d.execute(sql`delete from organization where id = ${ORG}`);
  await d.insert(schema.organization).values({ id: ORG, name: "Teste Dossiê", slug: "teste-dossie" });
  await d.insert(schema.pipelineStage).values({
    id: ETAPA,
    organizationId: ORG,
    name: "Novo",
    position: 0,
    kind: "open",
  } as never);
  await d.insert(schema.contact).values({
    id: CONTATO,
    organizationId: ORG,
    channel: "whatsapp",
    waIdentity: "5500000000201",
    phone: "5500000000201",
    name: "Lead Fictício",
  } as never);
  await d.insert(schema.lead).values({
    id: LEAD,
    organizationId: ORG,
    contactId: CONTATO,
    stageId: ETAPA,
    position: 0,
  } as never);
});

describe("dossiê pré-reunião ponta a ponta (banco descartável)", () => {
  it("lead com concorrentes citados gera dossiê uma única vez", async () => {
    const entrada = atividadeSchema.parse({
      type: "nova_solicitacao",
      submissionId: SUB,
      source: "anuncio",
      data: {
        name: "Lead Fictício",
        company: "Empresa Fictícia",
        segment: "piscinas",
        city: "Rio de Janeiro",
        competitor_1: "Alfa Piscinas Fictícia",
        competitor_2: "Beta Piscinas Fictícia",
        competitor_3: "Gama Piscinas Fictícia",
      },
    });
    const r = await registrarAtividade(ORG, CONTATO, entrada);
    expect(r.duplicate).toBe(false);

    const notas = await notasDossie();
    expect(notas).toHaveLength(1);
    expect(notas[0]!.texto).toContain("Alfa Piscinas Fictícia");
    expect(notas[0]!.texto).toContain("a verificar");
    expect(notas[0]!.texto).toContain("HIPÓTESE:");
    expect(notas[0]!.texto).toContain("PERGUNTAS PARA A REUNIÃO");
    expect(notas[0]!.texto).toContain("Nada foi enviado ao lead");

    // Idempotente: gerar de novo com o mesmo conjunto não duplica.
    expect(await gerarDossiePreReuniao(ORG, CONTATO, SUB)).toBe(false);
    expect(await notasDossie()).toHaveLength(1);

    // Nenhuma mensagem foi criada para o lead.
    const msgs = await getDb()
      .select({ id: schema.message.id })
      .from(schema.message)
      .where(eq(schema.message.organizationId, ORG));
    expect(msgs).toHaveLength(0);
  });

  it("complemento etapa 2 com aspiracional gera dossiê atualizado destacado", async () => {
    const r = await complementarAtividade(ORG, CONTATO, {
      submissionId: SUB,
      ficha: { diagnostico_concorrente_aspiracional: "Ômega Piscinas Fictícia" },
    });
    expect(r).not.toBeNull();
    expect(await gerarDossiePreReuniao(ORG, CONTATO, SUB)).toBe(true);
    const notas = await notasDossie();
    expect(notas).toHaveLength(2);
    const atualizado = notas.find((n) => n.texto.includes("Ômega Piscinas Fictícia"))!;
    expect(atualizado.texto).toContain("⭐ CONCORRENTE ASPIRACIONAL");
    expect(atualizado.texto).toContain("ovos de ouro");
  });

  it("submissão sem concorrente não gera dossiê", async () => {
    const entrada = atividadeSchema.parse({
      type: "nova_solicitacao",
      submissionId: "sub-dossie-0002",
      data: { name: "Lead Fictício", competitor_1: "nenhum" },
    });
    await registrarAtividade(ORG, CONTATO, entrada);
    expect(await notasDossie()).toHaveLength(2);
    const marcador = await getDb()
      .select({ id: schema.conversationNote.id })
      .from(schema.conversationNote)
      .where(like(schema.conversationNote.texto, "%dossie-pre-reuniao:sub-dossie-0002%"));
    expect(marcador).toHaveLength(0);
  });
});
