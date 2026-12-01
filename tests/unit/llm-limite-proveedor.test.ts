import { describe, expect, it } from "vitest";
import { clasificarLimiteProveedor } from "@/server/bot/llm-proxy";

const cuotaDiaria = '{"error":{"message":"Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day"}}';

describe("clasificarLimiteProveedor (código real)", () => {
  it("429 con cuota diaria agotada: no reintentar", () => {
    expect(clasificarLimiteProveedor(429, cuotaDiaria, null)).toEqual({ categoria: "cuota_diaria_agotada", reintentarTrasSegundos: null });
  });
  it("429 temporal con Retry-After en segundos", () => {
    expect(clasificarLimiteProveedor(429, '{"error":{"message":"too many requests per minute"}}', "12")).toEqual({ categoria: "limite_temporal", reintentarTrasSegundos: 12 });
  });
  it("429 temporal sin Retry-After usa 60 s", () => {
    expect(clasificarLimiteProveedor(429, "rate limited", null)).toEqual({ categoria: "limite_temporal", reintentarTrasSegundos: 60 });
  });
  it("Retry-After como fecha HTTP futura se convierte en segundos", () => {
    const ahora = Date.parse("2026-12-01T13:00:00Z");
    const fecha = new Date(ahora + 90_000).toUTCString();
    expect(clasificarLimiteProveedor(429, "x", fecha, ahora)).toEqual({ categoria: "limite_temporal", reintentarTrasSegundos: 90 });
  });
  it("Retry-After enorme se limita a 3600 s", () => {
    expect(clasificarLimiteProveedor(429, "x", "999999").reintentarTrasSegundos).toBe(3600);
  });
  it("respuestas que no son 429 no son limite", () => {
    expect(clasificarLimiteProveedor(500, cuotaDiaria, "10")).toEqual({ categoria: "no_es_limite", reintentarTrasSegundos: null });
    expect(clasificarLimiteProveedor(401, "bad key", null).categoria).toBe("no_es_limite");
  });
});
