/**
 * Dossiê pré-reunião do lead de formulário — regras puras (sem banco, sem rede).
 *
 * Quando o lead cita concorrentes no formulário (três + um aspiracional, o
 * "concorrente dos ovos de ouro" — captura que o Glaucio decidiu manter), o
 * sistema monta uma nota interna ligada à conversa do lead com: resumo do
 * lead, cada concorrente citado, campos públicos a verificar com links de
 * busca prontos, hipóteses de ataque (rotuladas como hipótese) e perguntas
 * para a reunião.
 *
 * Honestidade: NENHUM dado de concorrente é coletado automaticamente aqui
 * (sem custo novo e sem serviço externo). Tudo que não veio do próprio lead
 * sai marcado "a verificar", com o link para o Glaucio conferir na fonte
 * pública antes da reunião. Nada é enviado ao lead.
 *
 * Configurável por ambiente: DOSSIE_PRE_REUNIAO=off desliga a geração.
 */

export type DossieConfig = { ativo: boolean };

export function lerConfigDossie(
  env: Record<string, string | undefined> = process.env
): DossieConfig {
  return { ativo: (env.DOSSIE_PRE_REUNIAO ?? "on").toLowerCase() !== "off" };
}

export type ConcorrentesCitados = {
  /** Até três concorrentes diretos, na ordem citada pelo lead. */
  diretos: string[];
  /** O aspiracional ("ovos de ouro"), se citado e distinto dos diretos. */
  aspiracional: string | null;
};

const NEGATIVAS = new Set([
  "nenhum",
  "nenhuma",
  "nao sei",
  "não sei",
  "n/a",
  "na",
  "-",
  "sem concorrente",
  "sem concorrentes",
  "nao tenho",
  "não tenho",
  "desconheco",
  "desconheço",
]);

/** Limpa um nome citado: uma linha, sem colchetes (não injeta marcador), teto de tamanho. */
export function limparNomeConcorrente(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const nome = String(v).replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160).trim();
  if (!nome) return null;
  if (NEGATIVAS.has(nome.toLowerCase())) return null;
  return nome;
}

function chaveNome(nome: string): string {
  return nome
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

const CHAVES_DIRETOS: string[][] = [
  ["competitor_1", "concorrente_1", "diagnostico_concorrente_1", "competitor1", "concorrente1"],
  ["competitor_2", "concorrente_2", "diagnostico_concorrente_2", "competitor2", "concorrente2"],
  ["competitor_3", "concorrente_3", "diagnostico_concorrente_3", "competitor3", "concorrente3"],
];
const CHAVES_ASPIRACIONAL = [
  "competitor_aspirational",
  "concorrente_aspiracional",
  "diagnostico_concorrente_aspiracional",
  "competitor_aspiracional",
  "concorrente_ovos_de_ouro",
  "diagnostico_concorrente_ovos_de_ouro",
];
const CHAVES_LISTA = ["competitors", "concorrentes", "diagnostico_concorrentes"];

function comoObjeto(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

/**
 * Extrai os concorrentes citados de uma ou mais fontes (answers da submissão,
 * data/ficha da atividade, ficha do contato, perguntas personalizadas do
 * Meta Lead Ads). Fontes posteriores só preenchem lacunas — nunca sobrescrevem
 * o que uma fonte anterior já trouxe. Deduplica sem diferenciar caixa/acento.
 */
export function extrairConcorrentes(
  fontes: Array<Record<string, unknown> | null | undefined>
): ConcorrentesCitados {
  const diretos: (string | null)[] = [null, null, null];
  const candidatosAsp: string[] = [];
  let aspiracional: string | null = null;

  const preencherDireto = (indice: number, valor: unknown) => {
    if (diretos[indice]) return;
    const nome = limparNomeConcorrente(valor);
    if (nome) diretos[indice] = nome;
  };
  const preencherLivre = (valor: unknown) => {
    const nome = limparNomeConcorrente(valor);
    if (!nome) return;
    const i = diretos.findIndex((d) => !d);
    if (i >= 0) diretos[i] = nome;
  };

  for (const fonte of fontes) {
    if (!fonte) continue;
    CHAVES_DIRETOS.forEach((chaves, i) => {
      for (const chave of chaves) preencherDireto(i, fonte[chave]);
    });
    for (const chave of CHAVES_ASPIRACIONAL) {
      const nome = limparNomeConcorrente(fonte[chave]);
      if (nome) candidatosAsp.push(nome);
    }
    for (const chave of CHAVES_LISTA) {
      const lista = fonte[chave];
      if (Array.isArray(lista)) lista.forEach(preencherLivre);
      else if (typeof lista === "string") lista.split(/[;\n]/).forEach(preencherLivre);
    }
    // Perguntas personalizadas (Meta Lead Ads): a pergunta é a chave.
    const personalizadas = comoObjeto(fonte.personalizadas);
    if (personalizadas) {
      for (const [pergunta, resposta] of Object.entries(personalizadas)) {
        const p = pergunta.toLowerCase();
        if (!/concorrente|competitor/.test(p)) continue;
        if (/aspiracional|ovos de ouro|refer[êe]ncia|admira|igualar/.test(p)) {
          const nome = limparNomeConcorrente(resposta);
          if (nome) candidatosAsp.push(nome);
        } else if (typeof resposta === "string" && /[;\n]/.test(resposta)) {
          resposta.split(/[;\n]/).forEach(preencherLivre);
        } else {
          preencherLivre(resposta);
        }
      }
    }
  }

  const vistos = new Set<string>();
  const diretosFinais: string[] = [];
  for (const nome of diretos) {
    if (!nome) continue;
    const k = chaveNome(nome);
    if (vistos.has(k)) continue;
    vistos.add(k);
    diretosFinais.push(nome);
  }
  aspiracional = candidatosAsp.find((n) => !vistos.has(chaveNome(n))) ?? null;
  return { diretos: diretosFinais, aspiracional };
}

export function temConcorrentes(c: ConcorrentesCitados): boolean {
  return c.diretos.length > 0 || c.aspiracional !== null;
}

/** Hash curto e estável do conjunto citado: mesmo conjunto = mesmo dossiê (idempotente). */
export function hashConcorrentes(c: ConcorrentesCitados): string {
  const base = [...c.diretos.map(chaveNome), `asp:${c.aspiracional ? chaveNome(c.aspiracional) : ""}`].join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < base.length; i++) {
    h ^= base.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export const marcadorDossie = (submissionId: string, c: ConcorrentesCitados) =>
  `[dossie-pre-reuniao:${submissionId}:${hashConcorrentes(c)}]`;

/** Links de busca pública prontos para verificar um concorrente citado. */
export function linksVerificacao(
  nome: string,
  contexto: { segmento?: string | null; cidade?: string | null } = {}
): { rotulo: string; url: string }[] {
  const comContexto = [nome, contexto.segmento, contexto.cidade].filter(Boolean).join(" ");
  const q = encodeURIComponent(comContexto);
  const qNome = encodeURIComponent(nome);
  return [
    { rotulo: "Google (site e presença)", url: `https://www.google.com/search?q=${q}` },
    { rotulo: "Google Maps / Meu Negócio (avaliações)", url: `https://www.google.com/maps/search/?api=1&query=${q}` },
    { rotulo: "Instagram (perfil e conteúdo)", url: `https://www.instagram.com/explore/search/keyword/?q=${qNome}` },
    {
      rotulo: "Biblioteca de Anúncios da Meta (anúncios ativos)",
      url: `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=BR&q=${qNome}&search_type=keyword_unordered`,
    },
    {
      rotulo: "Central de Transparência de Anúncios do Google",
      url: `https://adstransparency.google.com/?region=BR&query=${qNome}`,
    },
  ];
}

export type ResumoLeadDossie = {
  nome: string;
  empresa: string | null;
  segmento: string | null;
  cidade: string | null;
  objetivo: string | null;
  servico: string | null;
  anuncios: string | null;
  orcamento: string | null;
  prazo: string | null;
  origem: string | null;
  recebidoEm: Date;
};

function blocoConcorrente(
  titulo: string,
  nome: string,
  resumo: ResumoLeadDossie
): string[] {
  const linhas = [
    `${titulo}: ${nome} (citado pelo lead no formulário; identidade a confirmar — pode haver homônimo)`,
    "  O que faz publicamente — tudo A VERIFICAR na fonte antes de afirmar na reunião:",
    "  • Site/landing e oferta principal: a verificar",
    "  • Instagram (frequência, conteúdo, prova social): a verificar",
    "  • Google Meu Negócio (nota, nº de avaliações, fotos): a verificar",
    "  • Anúncios ativos (Meta/Google) e promessa usada: a verificar",
    "  • Posicionamento/preço público, se houver: a verificar",
    "  Buscas prontas:",
  ];
  for (const link of linksVerificacao(nome, { segmento: resumo.segmento, cidade: resumo.cidade })) {
    linhas.push(`  • ${link.rotulo}: ${link.url}`);
  }
  return linhas;
}

/**
 * Monta o texto do dossiê. Só afirma o que o lead escreveu; o resto é
 * "a verificar" ou HIPÓTESE rotulada. Retorna null sem concorrente citado.
 */
export function textoDossiePreReuniao(input: {
  submissionId: string;
  resumo: ResumoLeadDossie;
  concorrentes: ConcorrentesCitados;
}): string | null {
  const { resumo, concorrentes } = input;
  if (!temConcorrentes(concorrentes)) return null;
  const fmt = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

  const linhas: string[] = [
    `🗂️ Dossiê pré-reunião — concorrentes citados pelo lead ${marcadorDossie(input.submissionId, concorrentes)}`,
    "Nota interna automática. Nada foi enviado ao lead e nenhum dado de concorrente foi coletado: o que não veio do formulário está marcado \"a verificar\" com busca pronta.",
    "",
    "RESUMO DO LEAD (do formulário)",
    `Nome: ${resumo.nome}${resumo.empresa ? ` · Empresa: ${resumo.empresa}` : ""}`,
  ];
  const campos: [string, string | null][] = [
    ["Segmento", resumo.segmento],
    ["Cidade/região", resumo.cidade],
    ["Objetivo", resumo.objetivo],
    ["Serviço procurado", resumo.servico],
    ["Já anuncia?", resumo.anuncios],
    ["Orçamento citado", resumo.orcamento],
    ["Prazo", resumo.prazo],
    ["Origem", resumo.origem],
  ];
  for (const [rotulo, valor] of campos) if (valor) linhas.push(`${rotulo}: ${valor}`);
  linhas.push(`Recebido em ${fmt(resumo.recebidoEm)}.`);

  linhas.push("", "CONCORRENTES CITADOS PELO LEAD");
  if (concorrentes.diretos.length === 0) linhas.push("Nenhum concorrente direto citado.");
  concorrentes.diretos.forEach((nome, i) => {
    linhas.push(...blocoConcorrente(`Concorrente ${i + 1}`, nome, resumo), "");
  });

  if (concorrentes.aspiracional) {
    linhas.push(
      "⭐ CONCORRENTE ASPIRACIONAL — o \"concorrente dos ovos de ouro\"",
      "É quem o lead gostaria de igualar: use como régua do que ele admira (oferta, presença, prova), não como alvo direto.",
      ...blocoConcorrente("Aspiracional", concorrentes.aspiracional, resumo),
      ""
    );
  } else {
    linhas.push("Concorrente aspiracional: não citado — perguntar na reunião quem ele gostaria de igualar.", "");
  }

  const primeiro = concorrentes.diretos[0];
  linhas.push(
    "ONDE A GD5 PODE ATACAR (hipóteses — confirmar na verificação e na reunião, não afirmar como fato)",
    `• HIPÓTESE: se ${primeiro ?? "os concorrentes citados"} anunciar com promessa genérica, um ângulo específico do segmento${resumo.segmento ? ` (${resumo.segmento})` : ""} diferencia a oferta do lead. Verificar na Biblioteca de Anúncios antes.`,
    "• HIPÓTESE: se os citados tiverem presença fraca no Google Meu Negócio/avaliações, prova social local é o ataque mais rápido. Verificar nota e nº de avaliações de cada um e do lead.",
    "• HIPÓTESE: se o Instagram dos citados for vitrine sem CTA, conteúdo com chamada para diagnóstico/WhatsApp gera demanda que eles não capturam. Verificar frequência e CTA dos perfis.",
    resumo.anuncios
      ? `• HIPÓTESE: o lead respondeu sobre anúncios ("${resumo.anuncios}"); se os citados já anunciarem e ele não, a conversa é de custo de ficar parado — confirmar quem anuncia de fato.`
      : "• HIPÓTESE: se os citados já anunciarem e o lead não, a conversa é de custo de ficar parado — confirmar quem anuncia de fato e se o lead já anuncia.",
    concorrentes.aspiracional
      ? `• HIPÓTESE: o que o lead admira em ${concorrentes.aspiracional} indica o padrão que ele quer atingir; transformar isso em meta de presença (sem prometer igualar resultado) ancora a proposta.`
      : "• HIPÓTESE: descobrir o aspiracional na reunião revela o padrão que o lead quer atingir e ancora a proposta.",
    "",
    "PERGUNTAS PARA A REUNIÃO",
    `1. Dos citados${primeiro ? ` (${concorrentes.diretos.join(", ")})` : ""}, qual tira mais cliente de você hoje — e por quê: preço, presença, indicação ou velocidade de resposta?`,
    "2. O que esses concorrentes fazem que você já tentou copiar ou gostaria de fazer igual?",
    concorrentes.aspiracional
      ? `3. Em ${concorrentes.aspiracional}, o que exatamente você admira: oferta, conteúdo, avaliações, tamanho ou posicionamento?`
      : "3. Quem é o concorrente que você gostaria muito de igualar — o seu \"concorrente dos ovos de ouro\"? O que ele faz que você admira?",
    "4. Onde o cliente compara você com eles antes de decidir: Google, Instagram, indicação ou preço?",
    "5. Você já perdeu venda para algum deles? O que o cliente disse?",
    "6. Se pudesse superar um deles em um único ponto nos próximos 90 dias, qual seria?",
    "",
    "Antes da reunião: abrir as buscas acima, confirmar a identidade de cada citado e anotar só o que a fonte pública mostrar (com data). Sem fonte, não afirmar."
  );
  return linhas.join("\n");
}
