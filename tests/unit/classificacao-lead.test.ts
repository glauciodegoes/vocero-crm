import { describe, expect, it } from "vitest";
import {
  classificarLead,
  extrairDadosClassificacao,
  faixaOrcamento,
  lerConfigClassificacao,
  textoNotaClassificacao,
} from "@/server/formulario/classificacao-lead";

const config = lerConfigClassificacao({});

describe("agente do funil — classificação inicial do lead", () => {
  it("config padrão ligada, limiares 60/35, espera 60min, janela 72h; desligável", () => {
    expect(config).toEqual({
      ativo: true,
      leadBomMin: 60,
      observarMin: 35,
      esperaMin: 60,
      janelaHoras: 72,
    });
    expect(lerConfigClassificacao({ FUNIL_CLASSIFICACAO: "off" }).ativo).toBe(false);
    // Limiar invertido não pode passar do de lead bom; lixo cai no padrão.
    const invertida = lerConfigClassificacao({
      FUNIL_LEAD_BOM_MIN: "50",
      FUNIL_LEAD_OBSERVAR_MIN: "90",
      FUNIL_CLASSIFICACAO_ESPERA_MIN: "abc",
    });
    expect(invertida.observarMin).toBe(50);
    expect(invertida.esperaMin).toBe(60);
  });

  it("orçamento: códigos do site, rótulos e desconhecido", () => {
    expect(faixaOrcamento("de3000")).toEqual({ piso: 3000, teto: 4999 });
    expect(faixaOrcamento("v4_acima5000")).toEqual({ piso: 5000, teto: null });
    expect(faixaOrcamento("R$ 3.000 a R$ 4.999")).toEqual({ piso: 3000, teto: 4999 });
    expect(faixaOrcamento("Até R$ 1.000")).toEqual({ piso: 0, teto: 1000 });
    expect(faixaOrcamento("Acima de R$ 5.000")).toEqual({ piso: 5000, teto: null });
    expect(faixaOrcamento("indefinido")).toBeNull();
    expect(faixaOrcamento("Preciso de orientação")).toBeNull();
    expect(faixaOrcamento(null)).toBeNull();
  });

  it("lead completo do diagnóstico do site é lead bom, com motivos", () => {
    const dados = extrairDadosClassificacao({
      answers: {
        name: "Maria",
        company: "Clínica Exemplo",
        email: "maria@exemplo.com.br",
        phone: "5521999999999",
      },
      fichaContato: {
        diagnostico_segmento: "Saúde",
        diagnostico_anuncios: "Sim, no Google.",
        diagnostico_servico: "Uma equipe.",
        diagnostico_prazo: "O quanto antes.",
        diagnostico_orcamento: "de5000",
        diagnostico_regiao: "cidade",
        diagnostico_cidade: "Niterói",
      },
      consent: { privacy_acknowledged: true, campaigns: true, promotional: false },
    });
    const r = classificarLead(dados, config);
    expect(r.classificacao).toBe("lead_bom");
    // 23 orçamento + 20 prazo + 15 anúncios + 10 equipe + 0 objetivo +
    // 10 empresa/segmento + 15 contato = 93
    expect(r.pontuacao).toBe(93);
    expect(r.dadosSuficientes).toBe(true);
    expect(r.faltantes).toContain("objetivo claro");
  });

  it("só nome/telefone (Meta sem qualificação) é observar, nunca fraco", () => {
    const dados = extrairDadosClassificacao({
      answers: { name: "João", phone: "5521988887777", email: null, company: null },
      consent: { contato_solicitado: true, campaigns: false, promotional: false },
    });
    const r = classificarLead(dados, config);
    expect(r.classificacao).toBe("observar");
    expect(r.rotulo).toContain("dados insuficientes");
    expect(r.dadosSuficientes).toBe(false);
    expect(r.faltantes).toContain("orçamento");
  });

  it("lead com dados e sinais fracos é fraco, sem descarte automático", () => {
    const dados = extrairDadosClassificacao({
      answers: { name: "Ana", phone: "5521977776666" },
      fichaContato: {
        diagnostico_anuncios: "Nunca investi em anúncios.",
        diagnostico_servico: "Ainda não tenho um processo definido.",
        diagnostico_prazo: "Estou apenas pesquisando.",
        diagnostico_orcamento: "v4_ate1000",
      },
      consent: { campaigns: false, promotional: false },
    });
    const r = classificarLead(dados, config);
    expect(r.dadosSuficientes).toBe(true);
    expect(r.classificacao).toBe("fraco");
    expect(r.proximaAcao).toContain("Não descartar automaticamente");
  });

  it("atividade da submissão tem precedência e concorrentes são extraídos", () => {
    const dados = extrairDadosClassificacao({
      answers: { company: "Empresa antiga", budget: "v4_ate1000" },
      fichaContato: { diagnostico_orcamento: "de3000" },
      atividadeData: {
        budget: "de8000",
        timing: "Nos próximos 30 dias.",
        ads: "Sim, invisto atualmente.",
        ficha: { diagnostico_segmento: "Varejo" },
        concorrentes: "Loja A, Loja B; Loja A",
      },
      consent: { campaigns: true },
    });
    expect(dados.orcamento).toBe("de8000");
    expect(dados.segmento).toBe("Varejo");
    expect(dados.concorrentes).toEqual(["Loja A", "Loja B"]);
    const r = classificarLead(dados, config);
    expect(r.concorrentes).toEqual(["Loja A", "Loja B"]);
  });

  it("nota interna diz classificação, motivos, concorrentes e que nada foi enviado", () => {
    const dados = extrairDadosClassificacao({
      answers: {
        name: "Maria",
        company: "Clínica Exemplo",
        phone: "5521999999999",
        concorrente_aspiracional: "Rede Grande",
      },
      fichaContato: {
        diagnostico_prazo: "O quanto antes.",
        diagnostico_orcamento: "de3000",
        diagnostico_anuncios: "Sim, nos dois.",
      },
      consent: { campaigns: true },
    });
    const texto = textoNotaClassificacao({
      submissionId: "sub-456",
      nome: "Maria",
      resultado: classificarLead(dados, config),
    });
    expect(texto).toContain("[classificacao-funil:sub-456]");
    expect(texto).toContain("LEAD BOM");
    expect(texto).toContain("Concorrentes citados pelo lead: Rede Grande");
    expect(texto).toContain("Nenhuma mensagem foi enviada ao lead");
    expect(texto).toContain("etapa do pipeline e prioridade do card não foram alteradas");
  });

  it("sem concorrentes, a nota aponta o buraco do formulário atual", () => {
    const dados = extrairDadosClassificacao({
      answers: { name: "João", phone: "5521988887777" },
      consent: { contato_solicitado: true },
    });
    const texto = textoNotaClassificacao({
      submissionId: "meta-lead-123",
      canalLabel: "Meta Lead Ads",
      nome: "João",
      resultado: classificarLead(dados, config),
    });
    expect(texto).toContain("formulário atual não captura");
  });
});
