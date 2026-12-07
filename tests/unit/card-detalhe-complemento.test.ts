import { describe, expect, it } from "vitest";
import { mesclarRespostasComplementares } from "@/server/card-detalhe";

describe("complemento do formulário no card comercial", () => {
  it("combina respostas da atividade da mesma submissão com as respostas iniciais", () => {
    expect(
      mesclarRespostasComplementares(
        { name: "Contato fictício", goal: "crescer" },
        {
          diagnostico_empresa: "Empresa fictícia",
          diagnostico_cidade: "Cidade fictícia",
          diagnostico_segmento: "Serviços",
          diagnostico_anuncios: "Não",
          diagnostico_servico: "Equipe",
          diagnostico_prazo: "Em breve",
          diagnostico_orcamento: "de5000",
          diagnostico_regiao: "indefinida",
          diagnostico_locais: "Região fictícia",
          diagnostico_submissao: "id-interno",
        }
      )
    ).toEqual({
      name: "Contato fictício",
      goal: "crescer",
      company: "Empresa fictícia",
      city: "Cidade fictícia",
      segment: "Serviços",
      ads: "Não",
      service: "Equipe",
      timing: "Em breve",
      budget: "de5000",
      region: "indefinida",
      locations: "Região fictícia",
    });
  });

  it("ignora ficha ausente, valores vazios e campos internos desconhecidos", () => {
    expect(mesclarRespostasComplementares({ name: "Contato fictício" }, null)).toEqual({ name: "Contato fictício" });
    expect(
      mesclarRespostasComplementares({ company: "Inicial" }, { diagnostico_empresa: "", diagnostico_submissao: "id" })
    ).toEqual({ company: "Inicial" });
  });
});
