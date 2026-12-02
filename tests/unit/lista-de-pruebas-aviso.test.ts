import { describe, expect, it } from "vitest";
import { computeBrainStatus, contarListaDePruebas } from "@/server/bot/status";

describe("contarListaDePruebas", () => {
  it("sin variable o vacía: cero", () => {
    expect(contarListaDePruebas(undefined)).toBe(0);
    expect(contarListaDePruebas("")).toBe(0);
  });

  it("cuenta entradas separadas por comas, ignorando vacías", () => {
    expect(contarListaDePruebas("5521900000001")).toBe(1);
    expect(contarListaDePruebas("5521900000001,5521900000002")).toBe(2);
    expect(contarListaDePruebas(" 5521900000001 , ,5521900000002,")).toBe(2);
  });
});

describe("computeBrainStatus — allowlistCount", () => {
  const base = {
    aiConfigured: true,
    agentEnabled: true,
    botKeyConfigured: true,
    lastSeenAt: null,
    health: null,
    now: new Date("2026-12-02T12:00:00Z"),
  };

  it("sin contagem informada, el estado trae cero", () => {
    expect(computeBrainStatus(base).allowlistCount).toBe(0);
  });

  it("refleja la contagem sin exponer los números", () => {
    const status = computeBrainStatus({ ...base, allowlistCount: 2 });
    expect(status.allowlistCount).toBe(2);
    expect(JSON.stringify(status)).not.toContain("5521900000001");
  });
});
