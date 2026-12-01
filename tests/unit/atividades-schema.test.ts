import { describe, expect, it } from "vitest";
import { atividadeSchema } from "@/server/atividades";

const base = { type: "nova_solicitacao", submissionId: "sub-abcdef12" } as const;

describe("atividadeSchema (código real)", () => {
  it("aceita uma solicitação mínima válida", () => {
    expect(atividadeSchema.safeParse(base).success).toBe(true);
  });
  it("rejeita tipo desconhecido", () => {
    expect(atividadeSchema.safeParse({ ...base, type: "reabrir_oportunidade" }).success).toBe(false);
  });
  it("exige identificador de submissão no formato esperado", () => {
    expect(atividadeSchema.safeParse({ ...base, submissionId: "curto" }).success).toBe(false);
    expect(atividadeSchema.safeParse({ ...base, submissionId: "com espaço!!" }).success).toBe(false);
  });
  it("rejeita origem fora do vocabulário do CRM", () => {
    expect(atividadeSchema.safeParse({ ...base, source: "site-diagnostico" }).success).toBe(false);
    expect(atividadeSchema.safeParse({ ...base, source: "anuncio" }).success).toBe(true);
  });
  it("não aceita campos fora da lista de atribuição permitida", () => {
    expect(atividadeSchema.safeParse({ ...base, attribution: { gclid: "x", ip: "1.2.3.4" } }).success).toBe(false);
  });
  it("não aceita campos extras no nível raiz", () => {
    expect(atividadeSchema.safeParse({ ...base, stageId: "etapa-x" }).success).toBe(false);
  });
  it("valida e-mail nos dados complementares", () => {
    expect(atividadeSchema.safeParse({ ...base, data: { email: "nao-e-email" } }).success).toBe(false);
    expect(atividadeSchema.safeParse({ ...base, data: { email: "a@b.co" } }).success).toBe(true);
  });
});
