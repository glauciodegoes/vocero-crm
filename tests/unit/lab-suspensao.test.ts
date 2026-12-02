import { describe, expect, it } from "vitest";
import { laboratorioSuspenso } from "@/server/lab/suspensao";

describe("laboratorioSuspenso", () => {
  it("fica desligado por padrão", () => {
    expect(laboratorioSuspenso({})).toBe(false);
    expect(laboratorioSuspenso({ LAB_SUSPENSO: "" })).toBe(false);
  });
  it("suspende somente com o valor 1", () => {
    expect(laboratorioSuspenso({ LAB_SUSPENSO: "1" })).toBe(true);
    expect(laboratorioSuspenso({ LAB_SUSPENSO: " 1 " })).toBe(true);
    expect(laboratorioSuspenso({ LAB_SUSPENSO: "0" })).toBe(false);
    expect(laboratorioSuspenso({ LAB_SUSPENSO: "true" })).toBe(false);
  });
});
