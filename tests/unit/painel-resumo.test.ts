import { describe, expect, it } from "vitest";
import { janelas, parseSemRespostaHoras, resumirTempos } from "@/server/painel/resumo";

describe("parseSemRespostaHoras", () => {
  it("padrão 4h sem parâmetro ou inválido", () => {
    expect(parseSemRespostaHoras(null)).toBe(4);
    expect(parseSemRespostaHoras("")).toBe(4);
    expect(parseSemRespostaHoras("abc")).toBe(4);
    expect(parseSemRespostaHoras("-2")).toBe(4);
    expect(parseSemRespostaHoras("0")).toBe(4);
  });
  it("aceita e limita entre 1 e 168", () => {
    expect(parseSemRespostaHoras("1")).toBe(1);
    expect(parseSemRespostaHoras("12")).toBe(12);
    expect(parseSemRespostaHoras("9999")).toBe(168);
  });
});

describe("resumirTempos", () => {
  it("sem amostra devolve null, nunca zero", () => {
    expect(resumirTempos([])).toEqual({ medianaSegundos: null, mediaSegundos: null, amostra: 0 });
    expect(resumirTempos([NaN, -5])).toEqual({
      medianaSegundos: null,
      mediaSegundos: null,
      amostra: 0,
    });
  });
  it("mediana protege do outlier, média mostra o arrasto", () => {
    const r = resumirTempos([60, 120, 180, 28800]);
    expect(r.amostra).toBe(4);
    expect(r.medianaSegundos).toBe(150);
    expect(r.mediaSegundos).toBeGreaterThan(7000);
  });
});

describe("janelas", () => {
  it("hoje/semana/mês civis no fuso do negócio", () => {
    // 13/12/2026 15:00 em São Paulo = 18:00 UTC.
    const j = janelas(new Date("2026-12-13T18:00:00Z"), "America/Sao_Paulo");
    expect(j.hojeInicio.toISOString()).toBe("2026-12-13T03:00:00.000Z");
    expect(j.semanaInicio.toISOString()).toBe("2026-12-07T03:00:00.000Z");
    expect(j.mesInicio.toISOString()).toBe("2026-11-14T03:00:00.000Z");
  });
});
