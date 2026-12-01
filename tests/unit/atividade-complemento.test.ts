import { describe, expect, it } from "vitest";
import { complementoSchema } from "@/server/atividades-complemento";

describe("complementoSchema", () => {
  const base = { submissionId: "a1b2c3d4-e5f6-4789-8abc-123456789abc" };

  it("aceita chaves diagnostico_* com texto e nulo", () => {
    const r = complementoSchema.safeParse({ ...base, ficha: { diagnostico_cidade: "Niterói", diagnostico_servico: null } });
    expect(r.success).toBe(true);
  });

  it("recusa chave fora do padrão da ficha", () => {
    expect(complementoSchema.safeParse({ ...base, ficha: { nome: "x" } }).success).toBe(false);
  });

  it("recusa campos extras no envelope", () => {
    expect(complementoSchema.safeParse({ ...base, ficha: { diagnostico_cidade: "x" }, contact_id: "y" }).success).toBe(false);
  });

  it("recusa ficha vazia e submissionId inválido", () => {
    expect(complementoSchema.safeParse({ ...base, ficha: {} }).success).toBe(false);
    expect(complementoSchema.safeParse({ submissionId: "curto", ficha: { diagnostico_cidade: "x" } }).success).toBe(false);
  });
});
