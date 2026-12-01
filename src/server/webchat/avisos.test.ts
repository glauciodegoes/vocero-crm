import { describe, expect, it } from "vitest";
import { precisaFallbackPorEspera, ESPERA_IA_MS } from "@/server/webchat/avisos";

const t = (s: number) => new Date(Date.UTC(2026, 11, 1, 12, 0, s));

describe("precisaFallbackPorEspera", () => {
  it("no avisa con la IA pausada", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: null, aiEnabled: false, agora: t(200) })).toBe(false);
  });
  it("no avisa sin mensaje del visitante", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: null, ultimaSaida: null, aiEnabled: true, agora: t(200) })).toBe(false);
  });
  it("no avisa si la IA ya contestó después de la última entrada", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: t(10), aiEnabled: true, agora: t(200) })).toBe(false);
  });
  it("no avisa antes del tiempo de espera", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: null, aiEnabled: true, agora: new Date(t(0).getTime() + ESPERA_IA_MS - 1000) })).toBe(false);
  });
  it("avisa cuando la IA no contestó dentro del tiempo", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: null, aiEnabled: true, agora: new Date(t(0).getTime() + ESPERA_IA_MS) })).toBe(true);
  });
  it("una respuesta anterior a la última entrada no cuenta", () => {
    expect(precisaFallbackPorEspera({ ultimaEntrada: t(100), ultimaSaida: t(10), aiEnabled: true, agora: t(300), esperaMs: 60000 })).toBe(true);
  });
});
