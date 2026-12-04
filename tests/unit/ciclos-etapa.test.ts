import { describe, expect, it } from "vitest";
import { deveFecharCiclo } from "@/server/ciclos";

describe("deveFecharCiclo (etapa do lead -> ciclo comercial)", () => {
  it("etapa ganha e perdida fecham a oportunidade", () => {
    expect(deveFecharCiclo("won")).toBe(true);
    expect(deveFecharCiclo("lost")).toBe(true);
  });
  it("etapa aberta nao fecha nada", () => {
    expect(deveFecharCiclo("open")).toBe(false);
  });
});
