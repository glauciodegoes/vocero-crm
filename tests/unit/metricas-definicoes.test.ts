import { describe, expect, it } from "vitest";
import {
  DEFINICOES_VERSAO,
  FUSO_PADRAO,
  GANHO_TEXTO,
  ROTULO_ESTOQUE,
  UNIVERSO_TEXTO,
  agruparFormularioUtm,
  ehDesenlaceGanho,
  rotuloCanal,
  rotuloCoorte,
  rotuloFluxoPeriodo,
  rotuloOrigem,
} from "@/lib/metricas-definicoes";
import { armarEmbudo, clasificarCierres, type Desenlace } from "@/server/analytics/sales";

/**
 * GD5 13/12/2026 — definições únicas de métrica (Resultados × Origens ×
 * Pipeline × API do painel). Estes testes travam o contrato: se alguém
 * voltar a parsear nota, reintroduzir um segundo "ganho" ou tirar o rótulo
 * de janela/fuso, quebra aqui antes de divergir na tela.
 */

describe("definições únicas", () => {
  it("versão e fuso padrão da GD5", () => {
    expect(DEFINICOES_VERSAO).toBe(3);
    expect(FUSO_PADRAO).toBe("America/Sao_Paulo");
  });

  it("rótulos dizem a janela: fluxo, coorte, estoque e fuso", () => {
    expect(rotuloFluxoPeriodo("America/Sao_Paulo")).toContain("Fluxo no período");
    expect(rotuloFluxoPeriodo("America/Sao_Paulo")).toContain("America/Sao_Paulo");
    expect(rotuloCoorte("America/Sao_Paulo")).toContain("Coorte");
    expect(ROTULO_ESTOQUE).toContain("Estoque atual");
    expect(UNIVERSO_TEXTO).toContain("Laboratório fora");
    expect(UNIVERSO_TEXTO).toContain("não arquivados");
  });

  it("ganho é um só: desenlace won, nas três janelas rotuladas", () => {
    expect(ehDesenlaceGanho("won")).toBe(true);
    expect(ehDesenlaceGanho("open")).toBe(false);
    expect(ehDesenlaceGanho("lost")).toBe(false);
    expect(ehDesenlaceGanho(null)).toBe(false);
    expect(GANHO_TEXTO).toContain("fluxo");
    expect(GANHO_TEXTO).toContain("coorte");
    expect(GANHO_TEXTO).toContain("estoque");
    expect(GANHO_TEXTO).toContain("voltou ao funil não conta");
  });

  it("fluxo (Vendas) e coorte (funil) usam o mesmo predicado", () => {
    const desenlace = (kind: Desenlace["kind"]): Desenlace => ({
      leadId: kind,
      kind,
      lossReason: null,
      amountCents: null,
      currency: null,
    });
    // Fluxo: último movimento do período em won conta; open/lost não.
    const fluxo = clasificarCierres(
      [desenlace("won"), desenlace("open"), desenlace("lost")],
      "BRL"
    );
    expect(fluxo.won).toEqual(["won"]);
    // Coorte: passo final = desenlace ATUAL won (won=1), não "já esteve won".
    const etapas = [
      { id: "s1", name: "Novo", kind: "open" as const, position: 0 },
      { id: "sw", name: "Ganho", kind: "won" as const, position: 1 },
    ];
    const funil = armarEmbudo(etapas, [
      { maxOpenPos: 0, won: 1 }, // desenlace atual won
      { maxOpenPos: 0, won: 0 }, // ganhou um dia, voltou/perdeu: fora
    ]);
    expect(funil.at(-1)).toMatchObject({ kind: "won", reached: 1 });
  });
});

describe("agruparFormularioUtm (estruturado, sem parsear nota)", () => {
  it("agrupa por utm_source/medium/campaign e página", () => {
    const linhas = agruparFormularioUtm([
      { utmSource: "google", utmMedium: "cpc", utmCampaign: "assessoria", pagePath: "/assessoria" },
      { utmSource: "google", utmMedium: "cpc", utmCampaign: "assessoria", pagePath: "/assessoria" },
      { utmSource: "instagram", utmMedium: null, utmCampaign: null, pagePath: "/" },
    ]);
    expect(linhas).toEqual([
      {
        utmSource: "google",
        utmMedium: "cpc",
        utmCampaign: "assessoria",
        pagePath: "/assessoria",
        semUtm: false,
        total: 2,
      },
      {
        utmSource: "instagram",
        utmMedium: "—",
        utmCampaign: "sem campanha registrada",
        pagePath: "/",
        semUtm: false,
        total: 1,
      },
    ]);
  });

  it("fallback honesto: sem UTM e sem página caem em baldes nomeados", () => {
    const linhas = agruparFormularioUtm([
      { utmSource: null, utmMedium: null, utmCampaign: null, pagePath: "/assessoria" },
      { utmSource: "  ", utmMedium: "", utmCampaign: null, pagePath: null },
    ]);
    expect(linhas).toHaveLength(2);
    expect(linhas.every((l) => l.semUtm)).toBe(true);
    expect(linhas.map((l) => l.utmSource)).toEqual([
      "sem UTM registrado",
      "sem UTM registrado",
    ]);
    expect(linhas.map((l) => l.pagePath).sort()).toEqual([
      "/assessoria",
      "sem página registrada",
    ]);
  });

  it("vazio não inventa linha", () => {
    expect(agruparFormularioUtm([])).toEqual([]);
  });
});

describe("rótulos de origem/canal", () => {
  it("traduz os valores estruturados e não inventa o ausente", () => {
    expect(rotuloOrigem("anuncio")).toBe("Anúncio");
    expect(rotuloOrigem(null)).toBe("Não identificado");
    expect(rotuloOrigem("desconocida")).toBe("Não identificado");
    expect(rotuloCanal("formulario")).toBe("Formulário do site");
    expect(rotuloCanal(null)).toBe("Sem canal");
  });
});
