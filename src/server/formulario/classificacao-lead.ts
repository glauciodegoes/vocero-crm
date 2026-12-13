/**
 * Agente do funil — classificação inicial do lead de formulário (regras puras).
 *
 * Primeira etapa do processo desenhado pelo Glaucio: lead novo cai no CRM, o
 * agente qualifica com o que o formulário já coletou e informa se é lead bom,
 * para observar ou fraco — com pontuação e motivos, em nota interna. Quem
 * entra em contato e marca a reunião continua sendo o Glaucio.
 *
 * Limites desta etapa (de propósito):
 * - NADA é enviado ao lead por aqui; nenhuma mensagem nova é criada.
 * - Etapa do pipeline e prioridade do card NÃO são alteradas: prioridade é
 *   decisão humana (ver schema de `lead.priority`) e mover etapa sem o
 *   detalhamento do processo pelo Glaucio seria presumir o funil dele.
 * - Campo ausente pontua zero e aparece como faltante; nunca vira inferência
 *   negativa. Sem dados de qualificação suficientes, o lead é "observar
 *   (dados insuficientes)", nunca "fraco".
 *
 * Fontes reais de qualificação hoje:
 * - site: `contact.ficha.diagnostico_*` (complemento do diagnóstico, chega
 *   depois da submissão) e `commercial_activity.data` (+ `data.ficha`);
 * - Meta Lead Ads: `lead_submission.answers` já mapeado (goal/segment/ads/
 *   service/timing/budget/region/locations) + `personalizadas`;
 * - contato/consentimento: telefone, e-mail e `lead_submission.consent`.
 *
 * Configurável por ambiente (tudo desligável):
 * - FUNIL_CLASSIFICACAO=off            desliga a classificação
 * - FUNIL_LEAD_BOM_MIN=60              pontuação mínima de "lead bom"
 * - FUNIL_LEAD_OBSERVAR_MIN=35         abaixo disso (com dados) é "fraco"
 * - FUNIL_CLASSIFICACAO_ESPERA_MIN=60  espera pelo complemento do diagnóstico
 *                                      antes de classificar com dados parciais
 * - FUNIL_CLASSIFICACAO_JANELA_HORAS=72 janela da varredura (sem retroativo)
 */

export type ClassificacaoFunil = "lead_bom" | "observar" | "fraco";

export type ConfigClassificacao = {
  ativo: boolean;
  leadBomMin: number;
  observarMin: number;
  esperaMin: number;
  janelaHoras: number;
};

function numeroNaFaixa(
  valor: string | undefined,
  padrao: number,
  min: number,
  max: number
): number {
  const n = Number(valor);
  return Number.isFinite(n) && n >= min && n <= max ? n : padrao;
}

export function lerConfigClassificacao(
  env: Record<string, string | undefined> = process.env
): ConfigClassificacao {
  const leadBomMin = numeroNaFaixa(env.FUNIL_LEAD_BOM_MIN, 60, 1, 100);
  const observarBruto = numeroNaFaixa(env.FUNIL_LEAD_OBSERVAR_MIN, 35, 0, 100);
  return {
    ativo: (env.FUNIL_CLASSIFICACAO ?? "on").toLowerCase() !== "off",
    leadBomMin,
    // Limiar de "observar" nunca passa do de "lead bom": config invertida
    // não pode transformar todo lead bom em fraco.
    observarMin: Math.min(observarBruto, leadBomMin),
    esperaMin: numeroNaFaixa(env.FUNIL_CLASSIFICACAO_ESPERA_MIN, 60, 0, 24 * 60),
    janelaHoras: numeroNaFaixa(env.FUNIL_CLASSIFICACAO_JANELA_HORAS, 72, 1, 24 * 30),
  };
}

export type DadosClassificacao = {
  empresa: string | null;
  segmento: string | null;
  objetivo: string | null;
  anuncios: string | null;
  servico: string | null;
  prazo: string | null;
  orcamento: string | null;
  regiao: string | null;
  cidade: string | null;
  telefone: string | null;
  email: string | null;
  /** campanhas = consentiu campanhas/promocional; contato_solicitado = pediu contato (Meta). */
  consentimento: "campanhas" | "contato_solicitado" | "nenhum" | null;
  concorrentes: string[];
};

type Objeto = Record<string, unknown>;

function comoObjeto(v: unknown): Objeto {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Objeto) : {};
}

function texto(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim().slice(0, 300);
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function primeiro(...valores: Array<string | null>): string | null {
  return valores.find((v) => v !== null) ?? null;
}

/** Concorrentes citados em qualquer fonte (chave com "concorrent"/"competitor"). */
function extrairConcorrentes(fontes: Objeto[]): string[] {
  const nomes: string[] = [];
  for (const fonte of fontes) {
    for (const [chave, valor] of Object.entries(fonte)) {
      if (!/concorrent|competitor/i.test(chave)) continue;
      const itens = Array.isArray(valor) ? valor : [valor];
      for (const item of itens) {
        const t = texto(item);
        if (!t) continue;
        for (const parte of t.split(/[,;|\n]/)) {
          const nome = parte.trim().slice(0, 120);
          if (nome && !nomes.some((n) => n.toLowerCase() === nome.toLowerCase())) {
            nomes.push(nome);
          }
        }
      }
    }
  }
  return nomes.slice(0, 10);
}

/**
 * Junta as fontes reais de qualificação numa forma só. Precedência: atividade
 * da própria submissão (direta e `data.ficha`) > ficha do contato
 * (`diagnostico_*`) > `answers` da submissão. Nada é inventado: o que não
 * veio em nenhuma fonte fica null e aparece como faltante na nota.
 */
export function extrairDadosClassificacao(input: {
  answers?: unknown;
  fichaContato?: unknown;
  atividadeData?: unknown;
  consent?: unknown;
  telefoneContato?: string | null;
  emailContato?: string | null;
}): DadosClassificacao {
  const answers = comoObjeto(input.answers);
  const ficha = comoObjeto(input.fichaContato);
  const atividade = comoObjeto(input.atividadeData);
  const atividadeFicha = comoObjeto(atividade.ficha);
  const personalizadas = comoObjeto(answers.personalizadas);
  const consent = comoObjeto(input.consent);

  const campo = (direto: string, diagnostico: string): string | null =>
    primeiro(
      texto(atividade[direto]),
      texto(atividadeFicha[diagnostico]),
      texto(ficha[diagnostico]),
      texto(answers[direto])
    );

  return {
    empresa: primeiro(
      texto(atividade.company),
      texto(atividadeFicha.diagnostico_empresa),
      texto(ficha.diagnostico_empresa),
      texto(answers.company)
    ),
    segmento: campo("segment", "diagnostico_segmento"),
    objetivo: primeiro(texto(atividade.goal), texto(answers.goal)),
    anuncios: campo("ads", "diagnostico_anuncios"),
    servico: campo("service", "diagnostico_servico"),
    prazo: campo("timing", "diagnostico_prazo"),
    orcamento: campo("budget", "diagnostico_orcamento"),
    regiao: campo("region", "diagnostico_regiao"),
    cidade: primeiro(
      texto(atividade.city),
      texto(atividadeFicha.diagnostico_cidade),
      texto(ficha.diagnostico_cidade),
      texto(answers.city)
    ),
    telefone: primeiro(texto(answers.phone), texto(input.telefoneContato)),
    email: primeiro(texto(answers.email), texto(input.emailContato)),
    consentimento:
      consent.campaigns === true || consent.promotional === true
        ? "campanhas"
        : consent.contato_solicitado === true
          ? "contato_solicitado"
          : Object.keys(consent).length > 0
            ? "nenhum"
            : null,
    concorrentes: extrairConcorrentes([
      atividade,
      atividadeFicha,
      ficha,
      answers,
      personalizadas,
    ]),
  };
}

function normalizar(v: string): string {
  return v
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function ehDesconhecido(v: string | null): boolean {
  if (!v) return true;
  const n = normalizar(v);
  return (
    n.includes("nao sei") ||
    n.includes("indefinid") ||
    n.includes("orientacao") ||
    n.includes("ainda nao sei") ||
    n === "null"
  );
}

/**
 * Faixa de orçamento em reais a partir do código do site (contract do
 * diagnóstico), do rótulo ("R$ 3.000 a R$ 4.999", "Acima de R$ 5.000",
 * "Até R$ 1.000") ou de um valor solto. Desconhecido devolve null.
 */
export function faixaOrcamento(
  bruto: string | null
): { piso: number; teto: number | null } | null {
  if (!bruto || ehDesconhecido(bruto)) return null;
  const codigo = normalizar(bruto).replace(/[^a-z0-9_]/g, "");
  const codigos: Record<string, { piso: number; teto: number | null }> = {
    ate2999: { piso: 0, teto: 2999 },
    de3000: { piso: 3000, teto: 4999 },
    de5000: { piso: 5000, teto: 7999 },
    de8000: { piso: 8000, teto: 14999 },
    de15000: { piso: 15000, teto: null },
    v4_ate1000: { piso: 0, teto: 1000 },
    v4_de1000: { piso: 1000, teto: 3000 },
    v4_de3000: { piso: 3000, teto: 5000 },
    v4_acima5000: { piso: 5000, teto: null },
  };
  if (codigos[codigo]) return codigos[codigo];

  const numeros = [...bruto.matchAll(/\d[\d.]*(?:,\d+)?/g)]
    .map((m) => Number(m[0].replace(/\./g, "").replace(",", ".")))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (numeros.length === 0) return null;
  const n = normalizar(bruto);
  if (n.includes("acima") || n.includes("mais de") || n.includes("+")) {
    return { piso: Math.min(...numeros), teto: null };
  }
  if (n.includes("ate")) return { piso: 0, teto: Math.max(...numeros) };
  if (numeros.length >= 2) {
    return { piso: Math.min(...numeros), teto: Math.max(...numeros) };
  }
  const unico = numeros[0] as number;
  return { piso: unico, teto: unico };
}

export type CriterioPontuado = {
  chave: string;
  rotulo: string;
  pontos: number;
  maximo: number;
  /** O lead respondeu algo aproveitável neste critério (não é "não sei"). */
  informado: boolean;
  motivo: string;
};

export type ResultadoClassificacao = {
  classificacao: ClassificacaoFunil;
  rotulo: string;
  pontuacao: number;
  maximo: number;
  criterios: CriterioPontuado[];
  faltantes: string[];
  dadosSuficientes: boolean;
  concorrentes: string[];
  proximaAcao: string;
};

const MAXIMO_TOTAL = 100;

function pontuarOrcamento(d: DadosClassificacao): CriterioPontuado {
  const faixa = faixaOrcamento(d.orcamento);
  if (!faixa) {
    return {
      chave: "orcamento",
      rotulo: "Orçamento",
      pontos: 0,
      maximo: 25,
      informado: false,
      motivo: d.orcamento
        ? `ainda não sabe quanto investir ("${d.orcamento}")`
        : "não informado",
    };
  }
  // Conservador: pontua pelo piso da faixa; faixa só com teto pontua pelo teto.
  let pontos: number;
  if (faixa.piso >= 8000) pontos = 25;
  else if (faixa.piso >= 5000) pontos = 23;
  else if (faixa.piso >= 3000) pontos = 20;
  else if (faixa.piso >= 1000) pontos = 14;
  else if (faixa.teto !== null && faixa.teto <= 1000) pontos = 7;
  else if (faixa.teto !== null && faixa.teto <= 3000) pontos = 12;
  else pontos = 7;
  return {
    chave: "orcamento",
    rotulo: "Orçamento",
    pontos,
    maximo: 25,
    informado: true,
    motivo: `faixa informada "${d.orcamento}"`,
  };
}

function pontuarPrazo(d: DadosClassificacao): CriterioPontuado {
  const base = { chave: "prazo", rotulo: "Prazo para começar", maximo: 20 };
  if (!d.prazo || ehDesconhecido(d.prazo)) {
    return { ...base, pontos: 0, informado: false, motivo: "não informado" };
  }
  const n = normalizar(d.prazo);
  let pontos = 6;
  if (/quanto antes|mais rapido|imediat|agora|esta semana|urgent/.test(n)) pontos = 20;
  else if (/30 dias|este mes|proximo mes|um mes/.test(n)) pontos = 16;
  else if (/3 meses|tres meses|trimestre/.test(n)) pontos = 8;
  else if (/pesquisando|sem pressa|futuro|depois/.test(n)) pontos = 2;
  return { ...base, pontos, informado: true, motivo: `"${d.prazo}"` };
}

function pontuarAnuncios(d: DadosClassificacao): CriterioPontuado {
  const base = { chave: "anuncios", rotulo: "Experiência com anúncios", maximo: 15 };
  if (!d.anuncios) {
    return { ...base, pontos: 0, informado: false, motivo: "não informado" };
  }
  const n = normalizar(d.anuncios);
  let pontos: number;
  let informado = true;
  if (/nao sei/.test(n)) {
    pontos = 2;
    informado = false;
  } else if (/parei|ja investi|ja anunciei/.test(n)) pontos = 10;
  else if (/nunca|nao invisto|nao anuncio|^nao\b/.test(n)) pontos = 5;
  else if (/sim|invisto|anuncio|google|instagram|facebook|meta/.test(n)) pontos = 15;
  else pontos = 6;
  return { ...base, pontos, informado, motivo: `"${d.anuncios}"` };
}

function pontuarServico(d: DadosClassificacao): CriterioPontuado {
  const base = { chave: "servico", rotulo: "Estrutura de atendimento", maximo: 10 };
  if (!d.servico) {
    return { ...base, pontos: 0, informado: false, motivo: "não informado" };
  }
  const n = normalizar(d.servico);
  let pontos: number;
  if (/equipe/.test(n)) pontos = 10;
  else if (/responsavel|automatizad/.test(n)) pontos = 8;
  else if (/eu mesmo|sozinho|eu faco/.test(n)) pontos = 4;
  else if (/sem processo|nao tenho|indefinid|nenhum/.test(n)) pontos = 2;
  else pontos = 5;
  return { ...base, pontos, informado: true, motivo: `"${d.servico}"` };
}

function pontuarObjetivo(d: DadosClassificacao): CriterioPontuado {
  const base = { chave: "objetivo", rotulo: "Objetivo claro", maximo: 5 };
  if (!d.objetivo || ehDesconhecido(d.objetivo)) {
    return { ...base, pontos: 0, informado: false, motivo: "não informado" };
  }
  return { ...base, pontos: 5, informado: true, motivo: `"${d.objetivo}"` };
}

function pontuarEmpresaSegmento(d: DadosClassificacao): CriterioPontuado {
  const pontos = (d.empresa ? 6 : 0) + (d.segmento ? 4 : 0);
  const partes = [
    d.empresa ? `empresa "${d.empresa}"` : "empresa não informada",
    d.segmento ? `segmento "${d.segmento}"` : "segmento não informado",
  ];
  return {
    chave: "empresa_segmento",
    rotulo: "Empresa e segmento",
    pontos,
    maximo: 10,
    informado: Boolean(d.segmento),
    motivo: partes.join(" · "),
  };
}

function pontuarContato(d: DadosClassificacao): CriterioPontuado {
  const digitos = (d.telefone ?? "").replace(/\D/g, "");
  const pontosTelefone = digitos.length >= 10 ? 6 : digitos.length >= 7 ? 3 : 0;
  const pontosEmail = d.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email) ? 3 : 0;
  const pontosConsentimento =
    d.consentimento === "campanhas" ? 6 : d.consentimento === "contato_solicitado" ? 3 : 0;
  const partes = [
    pontosTelefone > 0 ? "telefone informado" : "sem telefone aproveitável",
    pontosEmail > 0 ? "e-mail informado" : "sem e-mail",
    d.consentimento === "campanhas"
      ? "consentimento de campanhas registrado"
      : d.consentimento === "contato_solicitado"
        ? "pediu contato no formulário (sem consentimento de campanhas)"
        : "sem consentimento de campanhas registrado",
  ];
  return {
    chave: "contato",
    rotulo: "Contatabilidade e consentimento",
    pontos: pontosTelefone + pontosEmail + pontosConsentimento,
    maximo: 15,
    informado: pontosTelefone > 0,
    motivo: partes.join(" · "),
  };
}

/**
 * Pontuação inicial do lead (0–100) só com o que o formulário coletou.
 * "Lead bom" e "fraco" exigem dados de qualificação suficientes (pelo menos
 * 3 critérios de qualificação informados, ou orçamento + prazo): sem isso é
 * "observar (dados insuficientes)" e a nota lista o que falta coletar.
 */
export function classificarLead(
  dados: DadosClassificacao,
  config: ConfigClassificacao = lerConfigClassificacao()
): ResultadoClassificacao {
  const criterios = [
    pontuarOrcamento(dados),
    pontuarPrazo(dados),
    pontuarAnuncios(dados),
    pontuarServico(dados),
    pontuarObjetivo(dados),
    pontuarEmpresaSegmento(dados),
    pontuarContato(dados),
  ];
  const pontuacao = criterios.reduce((soma, c) => soma + c.pontos, 0);
  const porChave = new Map(criterios.map((c) => [c.chave, c]));
  const qualificacaoInformada = [
    "orcamento",
    "prazo",
    "anuncios",
    "servico",
    "objetivo",
    "empresa_segmento",
  ].filter((chave) => porChave.get(chave)?.informado).length;
  const dadosSuficientes =
    qualificacaoInformada >= 3 ||
    (Boolean(porChave.get("orcamento")?.informado) &&
      Boolean(porChave.get("prazo")?.informado));

  const faltantes = criterios
    .filter((c) => !c.informado)
    .map((c) => c.rotulo.toLowerCase());

  let classificacao: ClassificacaoFunil;
  if (!dadosSuficientes) classificacao = "observar";
  else if (pontuacao >= config.leadBomMin) classificacao = "lead_bom";
  else if (pontuacao >= config.observarMin) classificacao = "observar";
  else classificacao = "fraco";

  const rotulo =
    classificacao === "lead_bom"
      ? "LEAD BOM"
      : classificacao === "fraco"
        ? "FRACO"
        : dadosSuficientes
          ? "OBSERVAR"
          : "OBSERVAR (dados insuficientes)";

  const proximaAcao =
    classificacao === "lead_bom"
      ? "Glaucio: contato prioritário dentro do SLA de primeira resposta e marcação da reunião de diagnóstico; agente prepara o dossiê pré-reunião (concorrentes quando informados)."
      : classificacao === "fraco"
        ? "Não descartar automaticamente: Glaucio decide se aborda agora, nutre ou encerra com motivo. Cadência interna continua valendo até a primeira resposta."
        : dadosSuficientes
          ? "Glaucio: contato dentro do SLA de primeira resposta, confirmando orçamento e prazo antes de marcar a reunião."
          : `Coletar no primeiro contato o que falta (${faltantes.join(", ") || "qualificação"}) antes de julgar o lead; SLA de primeira resposta continua valendo.`;

  return {
    classificacao,
    rotulo,
    pontuacao,
    maximo: MAXIMO_TOTAL,
    criterios,
    faltantes,
    dadosSuficientes,
    concorrentes: dados.concorrentes,
    proximaAcao,
  };
}

export const marcadorClassificacao = (submissionId: string) =>
  `[classificacao-funil:${submissionId}]`;

/** Nota interna da classificação. É o aviso ao Glaucio — nada vai ao lead. */
export function textoNotaClassificacao(input: {
  submissionId: string;
  canalLabel?: string;
  nome: string;
  resultado: ResultadoClassificacao;
}): string {
  const r = input.resultado;
  const linhas = [
    `🧭 Classificação do funil — ${r.rotulo} (${r.pontuacao}/${r.maximo}) ${marcadorClassificacao(input.submissionId)}`,
    `${input.nome} · lead do ${input.canalLabel ?? "formulário"}. Pontuação inicial só com o que o formulário coletou (regras v1, limiares configuráveis):`,
    ...r.criterios.map(
      (c) => `• ${c.rotulo}: ${c.pontos}/${c.maximo} — ${c.motivo}`
    ),
  ];
  if (r.faltantes.length > 0) {
    linhas.push(`Faltando coletar: ${r.faltantes.join(", ")}.`);
  }
  linhas.push(
    r.concorrentes.length > 0
      ? `Concorrentes citados pelo lead: ${r.concorrentes.join(", ")} (insumo do dossiê pré-reunião).`
      : "Concorrentes: não informados — o formulário atual não captura; sem isso o dossiê pré-reunião nasce incompleto."
  );
  linhas.push(`Próxima ação: ${r.proximaAcao}`);
  linhas.push(
    "Nota interna do agente do funil. Nenhuma mensagem foi enviada ao lead; etapa do pipeline e prioridade do card não foram alteradas — quem decide e entra em contato é o Glaucio."
  );
  return linhas.join("\n");
}
