import { describe, expect, it } from "vitest";
import { precisaFallbackPorEspera, ESPERA_IA_MS } from "@/server/webchat/avisos";

const t = (s: number) => new Date(Date.UTC(2026, 11, 1, 12, 0, s));

describe("precisaFallbackPorEspera", () => {
  it("não avisa com a IA pausada", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: null, aiEnabled: false, agora: t(200) })).toBe(false);
  });
  it("não avisa sem mensagem do visitante", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: null, ultimaSaida: null, aiEnabled: true, agora: t(200) })).toBe(false);
  });
  it("não avisa se a IA já respondeu depois da última entrada", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: t(10), aiEnabled: true, agora: t(200) })).toBe(false);
  });
  it("não avisa antes do tempo de espera", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: null, aiEnabled: true, agora: new Date(t(0).getTime() + ESPERA_IA_MS - 1000) })).toBe(false);
  });
  it("avisa quando a IA não respondeu dentro do tempo", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: null, aiEnabled: true, agora: new Date(t(0).getTime() + ESPERA_IA_MS) })).toBe(true);
  });
  it("uma resposta anterior à última entrada não conta", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(100), ultimaSaida: t(10), aiEnabled: true, agora: t(300), esperaMs: 60000 })).toBe(true);
  });
});
