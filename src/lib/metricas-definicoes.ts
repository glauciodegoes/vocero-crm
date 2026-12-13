/**
 * GD5 13/12/2026 — Definições únicas das métricas do CRM.
 *
 * A análise clínica achou Pipeline, Origens e Resultados divergindo porque
 * cada tela media uma coisa sem dizer o quê: estoque × fluxo × coorte,
 * arquivado dentro/fora, Laboratório dentro/fora, três "ganhos" e fuso
 * herdado do upstream. Este módulo é a fonte única: a API de leitura do
 * painel (`/api/v1/painel/resumo`), Resultados, Origens e Pipeline usam os
 * mesmos textos e o mesmo predicado de ganho. Mudar uma definição aqui muda
 * o rótulo em todas as telas — e exige subir `DEFINICOES_VERSAO`.
 *
 * Universo (todas as telas e a API): organização; conversas reais
 * (`is_test = false`, Laboratório fora); contatos não arquivados; fuso da
 * agenda do negócio (GD5: America/Sao_Paulo; padrão de instância nova
 * também America/Sao_Paulo).
 *
 * Ganho é UM só: o desenlace do lead é a etapa `won`. O que muda entre
 * telas é a janela, sempre rotulada:
 *  - fluxo no período: o último movimento DENTRO do período terminou em
 *    `won` (Resultados/Vendas);
 *  - coorte: lead criado no período cujo desenlace ATUAL é `won`
 *    (Resultados/Anúncios e o passo final do funil);
 *  - estoque atual: lead hoje na etapa `won` (Pipeline e API do painel).
 * "Já esteve em won algum dia" não é ganho em nenhuma tela: quem ganhou,
 * voltou ao funil e perdeu não conta como venda.
 */

export const DEFINICOES_VERSAO = 3;

export const FUSO_PADRAO = "America/Sao_Paulo";

export const UNIVERSO_TEXTO =
  "Universo: conversas reais (Laboratório fora) e contatos não arquivados.";

export const GANHO_TEXTO =
  "Ganho = desenlace do lead na etapa de ganho (won). No período (fluxo): último movimento do período em won. Na coorte: criado no período e hoje em won. No estoque: hoje em won. Quem ganhou e voltou ao funil não conta.";

export function rotuloFluxoPeriodo(timezone: string): string {
  return `Fluxo no período · dias civis em ${timezone}`;
}

export function rotuloCoorte(timezone: string): string {
  return `Coorte de quem entrou no período · dias civis em ${timezone}`;
}

export const ROTULO_ESTOQUE = "Estoque atual · não depende do período";

/** O predicado único de ganho: desenlace (último movimento/etapa atual) won. */
export function ehDesenlaceGanho(kind: string | null | undefined): boolean {
  return kind === "won";
}

const ORIGEM_ROTULOS: Record<string, string> = {
  anuncio: "Anúncio",
  organico: "Orgânico",
  referido: "Indicado",
  conocido: "Conhecido",
  otro: "Outro",
  desconocida: "Não identificado",
  sem_identificar: "Não identificado",
};

export function rotuloOrigem(valor: string | null | undefined): string {
  if (!valor) return "Não identificado";
  return ORIGEM_ROTULOS[valor] ?? valor;
}

const CANAL_ROTULOS: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  tiktok: "TikTok",
  webchat: "Chat do site",
  formulario: "Formulário do site",
};

export function rotuloCanal(valor: string | null | undefined): string {
  if (!valor) return "Sem canal";
  return CANAL_ROTULOS[valor] ?? valor;
}

export type SubmissaoUtm = {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  pagePath: string | null;
};

export type LinhaFormularioUtm = {
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  pagePath: string;
  /** true quando a submissão não trouxe nenhum UTM estruturado. */
  semUtm: boolean;
  total: number;
};

const limpo = (v: string | null | undefined): string | null => {
  const t = v?.trim();
  return t ? t : null;
};

/**
 * Agrupa submissões do formulário pelos campos ESTRUTURADOS de
 * `lead_submission.source` (utm_source/medium/campaign + page_path).
 * Nunca parseia nota em texto livre: submissão sem UTM cai no balde honesto
 * "sem UTM registrado", página ausente em "sem página registrada".
 */
export function agruparFormularioUtm(submissoes: SubmissaoUtm[]): LinhaFormularioUtm[] {
  const mapa = new Map<string, LinhaFormularioUtm>();
  for (const s of submissoes) {
    const source = limpo(s.utmSource);
    const medium = limpo(s.utmMedium);
    const campaign = limpo(s.utmCampaign);
    const page = limpo(s.pagePath);
    const semUtm = !source && !medium && !campaign;
    const linha: LinhaFormularioUtm = {
      utmSource: source ?? "sem UTM registrado",
      utmMedium: medium ?? "—",
      utmCampaign: campaign ?? "sem campanha registrada",
      pagePath: page ?? "sem página registrada",
      semUtm,
      total: 0,
    };
    const chave = [linha.utmSource, linha.utmMedium, linha.utmCampaign, linha.pagePath].join("\u0000");
    const atual = mapa.get(chave) ?? linha;
    atual.total += 1;
    mapa.set(chave, atual);
  }
  return [...mapa.values()].sort(
    (a, b) => b.total - a.total || a.utmSource.localeCompare(b.utmSource)
  );
}
