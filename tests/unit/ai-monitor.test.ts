import { describe, expect, it } from "vitest";
import { classificarUso, lerRespostaOpenRouter } from "@/server/ai/monitor";

describe("classificarUso", () => {
  it("usa as faixas aprovadas", () => {
    expect(classificarUso(10, 50).nivel).toBe("verde");
    expect(classificarUso(35, 50).nivel).toBe("amarelo");
    expect(classificarUso(46, 50).nivel).toBe("laranja");
    expect(classificarUso(50, 50).nivel).toBe("esgotado");
    expect(classificarUso(55, 50)).toEqual({ percentual: 100, nivel: "esgotado" });
  });

  it("sem limite conhecido não inventa percentual", () => {
    expect(classificarUso(5, 0)).toEqual({ percentual: 0, nivel: "sem_limite" });
  });
});

describe("lerRespostaOpenRouter", () => {
  it("lê free_model_daily_requests da fonte oficial", () => {
    const r = lerRespostaOpenRouter(
      { data: { free_model_daily_requests: { used: 25, limit: 50, remaining: 25 } } },
      "openrouter/free"
    );
    expect(r).toMatchObject({ usado: 25, limite: 50, restante: 25, percentual: 50, nivel: "verde", modelo: "openrouter/free" });
  });

  it("sem o campo, devolve sem_limite em vez de estimar", () => {
    const r = lerRespostaOpenRouter({ data: { usage_daily: 3 } }, "openrouter/free");
    expect(r).toMatchObject({ usado: null, limite: null, nivel: "sem_limite" });
  });
});
