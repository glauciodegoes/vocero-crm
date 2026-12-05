import { afterEach, describe, expect, it } from "vitest";
import { envioRealPermitido } from "@/lib/meta/capi";

// Fail-closed: só CONVERSOES_ENVIO=real libera envio. Ausente, vazio, simulado ou inválido = bloqueado.
describe("guarda de envio de conversões (fail-closed)", () => {
  const original = process.env.CONVERSOES_ENVIO;
  afterEach(() => {
    if (original === undefined) delete process.env.CONVERSOES_ENVIO;
    else process.env.CONVERSOES_ENVIO = original;
  });

  it("ausente bloqueia", () => {
    delete process.env.CONVERSOES_ENVIO;
    expect(envioRealPermitido()).toBe(false);
  });
  it("vazio, simulado e valor inválido bloqueiam", () => {
    for (const v of ["", "simulado", "sim", "REAL", "true"]) {
      process.env.CONVERSOES_ENVIO = v;
      expect(envioRealPermitido()).toBe(false);
    }
  });
  it("somente real libera", () => {
    process.env.CONVERSOES_ENVIO = "real";
    expect(envioRealPermitido()).toBe(true);
  });
});
