import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { atividadeSchema, registrarAtividade } from "@/server/atividades";
import { eventIdCaptacao } from "@/server/attribution/conversions";
import { recuperarSubmissaoParcial } from "@/server/submissao-recuperacao";
import { gravarComEventoCanonico } from "@/server/lead-submission-evento";

// event_id canônico em lead_submission (P05): contato existente, segunda submissão do ciclo,
// reenvio e recuperação. Código real contra o Postgres de teste isolado. Envio real bloqueado (simulado).
const ORG = "org_teste_p05_evid";
const CONTATO = "ct_teste_p05_evid";
const TELEFONE = "5500000000771";

const entrada = (sub: string, nome: string) =>
  atividadeSchema.parse({
    type: "nova_solicitacao",
    submissionId: sub,
    source: "anuncio",
    channelLabel: "Site",
    data: { name: nome, company: "TESTE EMPRESA", email: "teste.evid@example.com" },
    consent: { privacy_acknowledged: true, privacy_version: "gd5-2026-11-26", campaigns: true, promotional: false },
  });

const db = () => getDb();

async function linhaSubmissao(sub: string) {
  const [l] = await db()
    .select({ eventId: schema.leadSubmission.eventId, cicloId: schema.leadSubmission.commercialCycleId })
    .from(schema.leadSubmission)
    .where(eq(schema.leadSubmission.submissionId, sub));
  return l;
}

beforeAll(async () => {
  process.env.CONVERSOES_ENVIO = "simulado";
  const d = db();
  await d.execute(sql`delete from organization where id = ${ORG}`);
  await d.insert(schema.organization).values({ id: ORG, name: "Teste P05 event_id", slug: "teste-p05-evid" });
  await d.insert(schema.pipelineStage).values({ id: "stage_teste_p05_evid", organizationId: ORG, name: "Novo", position: 0, kind: "open" } as never);
  await d.insert(schema.contact).values({ id: CONTATO, organizationId: ORG, channel: "whatsapp", waIdentity: TELEFONE, phone: TELEFONE, name: "Teste evid" } as never);
});

describe("event_id canônico persistido em lead_submission (código real)", () => {
  it("primeira submissão do ciclo grava o canônico e a resposta devolve o mesmo valor", async () => {
    const r = await registrarAtividade(ORG, CONTATO, entrada("sub-evid-0001", "Teste evid 1"));
    expect(r.duplicate).toBe(false);
    const linha = await linhaSubmissao("sub-evid-0001");
    expect(linha).toBeTruthy();
    expect(linha!.eventId).toBe(eventIdCaptacao(ORG, linha!.cicloId!));
    expect(r.eventId).toBe(linha!.eventId);
  });

  it("segunda submissão do mesmo ciclo é gravada sem erro, sem novo identificador (event_id nulo)", async () => {
    const primeira = await linhaSubmissao("sub-evid-0001");
    const r = await registrarAtividade(ORG, CONTATO, entrada("sub-evid-0002", "Teste evid 2"));
    expect(r.duplicate).toBe(false);
    const segunda = await linhaSubmissao("sub-evid-0002");
    expect(segunda).toBeTruthy();
    expect(segunda!.cicloId).toBe(primeira!.cicloId);
    expect(segunda!.eventId).toBeNull();
    expect(r.eventId).toBe(primeira!.eventId);
  });

  it("reenvio da mesma submissão não cria linha nova nem altera o identificador", async () => {
    const antes = await linhaSubmissao("sub-evid-0001");
    const r = await registrarAtividade(ORG, CONTATO, entrada("sub-evid-0001", "Teste evid 1"));
    expect(r.duplicate).toBe(true);
    const linhas = await db().select({ id: schema.leadSubmission.id }).from(schema.leadSubmission).where(eq(schema.leadSubmission.submissionId, "sub-evid-0001"));
    expect(linhas).toHaveLength(1);
    expect((await linhaSubmissao("sub-evid-0001"))!.eventId).toBe(antes!.eventId);
    expect(r.eventId).toBe(antes!.eventId);
  });

  it("recuperação com o mesmo ciclo grava a submissão sem disputar o evento já ocupado", async () => {
    const r = await recuperarSubmissaoParcial({
      organizationId: ORG,
      phone: TELEFONE,
      submissionId: "sub-evid-0003",
      eventId: null,
      source: { channelLabel: "Site" },
      consent: { privacy_acknowledged: true },
      answers: { name: "Teste evid 3", company: null, email: "teste.evid@example.com", phone: TELEFONE },
    });
    expect(r).not.toBeNull();
    const linha = await linhaSubmissao("sub-evid-0003");
    expect(linha).toBeTruthy();
    expect(linha!.eventId).toBeNull();
    expect(linha!.cicloId).toBe((await linhaSubmissao("sub-evid-0001"))!.cicloId);
  });
});

describe("gravarComEventoCanonico (regra de dono único do evento)", () => {
  const erro = (constraint: string) => ({ cause: { code: "23505", constraint_name: constraint } });

  it("conflito do evento canônico grava novamente com null", async () => {
    const tentativas: Array<string | null> = [];
    const r = await gravarComEventoCanonico("gd5c-" + "a".repeat(32), async (ev) => {
      tentativas.push(ev);
      if (ev !== null) throw erro("lead_submission_org_event_uq");
      return "ok";
    });
    expect(r).toBe("ok");
    expect(tentativas).toEqual(["gd5c-" + "a".repeat(32), null]);
  });

  it("conflito de submissão ou outro erro não é mascarado", async () => {
    await expect(
      gravarComEventoCanonico("gd5c-" + "b".repeat(32), async () => {
        throw erro("lead_submission_org_sub_uq");
      })
    ).rejects.toBeTruthy();
    await expect(
      gravarComEventoCanonico("gd5c-" + "c".repeat(32), async () => {
        throw new Error("falha de rede");
      })
    ).rejects.toThrow("falha de rede");
  });
});
