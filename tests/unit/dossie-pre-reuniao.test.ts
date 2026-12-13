import { describe, expect, it } from "vitest";
import {
  extrairConcorrentes,
  hashConcorrentes,
  lerConfigDossie,
  linksVerificacao,
  marcadorDossie,
  textoDossiePreReuniao,
} from "@/server/formulario/dossie-pre-reuniao-config";

const resumo = {
  nome: "Maria Fictícia",
  empresa: "Empresa Fictícia",
  segmento: "piscinas",
  cidade: "Rio de Janeiro",
  objetivo: "vender mais",
  servico: null,
  anuncios: "não anuncio",
  orcamento: null,
  prazo: null,
  origem: "instagram",
  recebidoEm: new Date("2026-12-13T10:00:00Z"),
};

describe("dossiê pré-reunião — regras puras", () => {
  it("config ligada por padrão e desligável por ambiente", () => {
    expect(lerConfigDossie({}).ativo).toBe(true);
    expect(lerConfigDossie({ DOSSIE_PRE_REUNIAO: "off" }).ativo).toBe(false);
    expect(lerConfigDossie({ DOSSIE_PRE_REUNIAO: "OFF" }).ativo).toBe(false);
  });

  it("extrai três diretos + aspiracional das chaves canônicas e da ficha", () => {
    const c = extrairConcorrentes([
      { competitor_1: "Alfa Piscinas" },
      {
        diagnostico_concorrente_2: "Beta Piscinas",
        diagnostico_concorrente_3: "Gama Piscinas",
        diagnostico_concorrente_aspiracional: "Ômega Piscinas",
      },
    ]);
    expect(c.diretos).toEqual(["Alfa Piscinas", "Beta Piscinas", "Gama Piscinas"]);
    expect(c.aspiracional).toBe("Ômega Piscinas");
  });

  it("fonte posterior não sobrescreve; duplicado e aspiracional repetido caem", () => {
    const c = extrairConcorrentes([
      { competitor_1: "Alfa", competitor_2: "alfa ", competitor_aspirational: "ALFA" },
      { competitor_1: "Outra", concorrente_aspiracional: "Ômega" },
    ]);
    expect(c.diretos).toEqual(["Alfa"]);
    // Aspiracional duplicado do direto cai; o próximo candidato válido entra.
    expect(c.aspiracional).toBe("Ômega");
  });

  it("respostas negativas e vazias não viram concorrente", () => {
    const c = extrairConcorrentes([
      { competitor_1: "nenhum", competitor_2: "  ", competitor_3: "não sei", competitor_aspirational: "n/a" },
    ]);
    expect(c).toEqual({ diretos: [], aspiracional: null });
  });

  it("lê lista e perguntas personalizadas do Meta Lead Ads", () => {
    const c = extrairConcorrentes([
      {
        personalizadas: {
          "Quais são seus principais concorrentes?": "Alfa; Beta",
          "Qual concorrente você gostaria de igualar?": "Ômega",
          "Qual seu segmento?": "piscinas",
        },
      },
    ]);
    expect(c.diretos).toEqual(["Alfa", "Beta"]);
    expect(c.aspiracional).toBe("Ômega");
  });

  it("nome citado não injeta marcador nem quebra linha", () => {
    const c = extrairConcorrentes([{ competitor_1: "[dossie-pre-reuniao:x]\nAlfa" }]);
    expect(c.diretos[0]).not.toContain("[");
    expect(c.diretos[0]).not.toContain("\n");
  });

  it("marcador é estável para o mesmo conjunto e muda com conjunto novo", () => {
    const a = { diretos: ["Alfa", "Beta"], aspiracional: null };
    const b = { diretos: ["alfa", "BETA"], aspiracional: null };
    const c = { diretos: ["Alfa", "Beta", "Gama"], aspiracional: null };
    expect(hashConcorrentes(a)).toBe(hashConcorrentes(b));
    expect(marcadorDossie("sub-1", a)).not.toBe(marcadorDossie("sub-1", c));
  });

  it("links de verificação são buscas públicas com o nome codificado", () => {
    const links = linksVerificacao("Alfa & Beta", { segmento: "piscinas", cidade: "Rio" });
    expect(links.length).toBe(5);
    for (const link of links) {
      expect(link.url).toMatch(/^https:\/\//);
      expect(link.url).toContain(encodeURIComponent("Alfa & Beta").slice(0, 10));
    }
    expect(links[0]!.url).toContain("piscinas");
  });

  it("texto traz resumo, citados, aspiracional destacado, hipóteses e perguntas — sem inventar dado", () => {
    const texto = textoDossiePreReuniao({
      submissionId: "sub-123",
      resumo,
      concorrentes: { diretos: ["Alfa Piscinas", "Beta Piscinas"], aspiracional: "Ômega Piscinas" },
    })!;
    expect(texto).toContain("[dossie-pre-reuniao:sub-123:");
    expect(texto).toContain("Maria Fictícia");
    expect(texto).toContain("Concorrente 1: Alfa Piscinas");
    expect(texto).toContain("⭐ CONCORRENTE ASPIRACIONAL");
    expect(texto).toContain("Ômega Piscinas");
    expect(texto).toContain("a verificar");
    expect(texto).toContain("HIPÓTESE:");
    expect(texto).toContain("PERGUNTAS PARA A REUNIÃO");
    expect(texto).toContain("Nada foi enviado ao lead");
    expect(texto).toContain("facebook.com/ads/library");
    // Nenhum número de avaliação/seguidor/preço inventado sobre concorrente.
    expect(texto).not.toMatch(/\d+([.,]\d+)?\s*(estrelas|seguidores|avaliações)/);
  });

  it("sem concorrente citado não há dossiê; só aspiracional já gera", () => {
    expect(
      textoDossiePreReuniao({ submissionId: "s", resumo, concorrentes: { diretos: [], aspiracional: null } })
    ).toBeNull();
    const texto = textoDossiePreReuniao({
      submissionId: "s",
      resumo,
      concorrentes: { diretos: [], aspiracional: "Ômega" },
    })!;
    expect(texto).toContain("Nenhum concorrente direto citado");
    expect(texto).toContain("Ômega");
  });
});
