import { describe, expect, it } from "vitest";
import { cotaIAEsgotada, intervaloSuficiente, limiteRetencao } from "@/server/webchat/protecoes";

describe("intervaloSuficiente", () => {
  const agora = new Date("2026-12-01T12:00:10Z");
  it("aceita a primeira mensagem", () => expect(intervaloSuficiente(null, agora)).toBe(true));
  it("recusa mensagem dentro do intervalo mínimo", () => expect(intervaloSuficiente(new Date("2026-12-01T12:00:09.500Z"), agora, 2000)).toBe(false));
  it("aceita após o intervalo mínimo", () => expect(intervaloSuficiente(new Date("2026-12-01T12:00:07Z"), agora, 2000)).toBe(true));
});

describe("cotaIAEsgotada", () => {
  it("bloqueia ao atingir a cota", () => expect(cotaIAEsgotada(40, 40)).toBe(true));
  it("permite abaixo da cota", () => expect(cotaIAEsgotada(39, 40)).toBe(false));
});

describe("limiteRetencao", () => {
  it("retorna 90 dias antes do instante informado", () => {
    expect(limiteRetencao(new Date("2026-12-01T00:00:00Z"), 90).toISOString()).toBe("2026-09-02T00:00:00.000Z");
  });
});
