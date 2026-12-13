/**
 * Meta Lead Ads (formulário instantâneo) — regras puras, sem banco nem rede.
 *
 * O webhook `leadgen` NÃO traz as respostas: traz só IDs
 * (`leadgen_id`, `page_id`, `form_id`, `ad_id`, `adgroup_id`, `created_time`).
 * As respostas vêm depois, de `GET /{leadgen_id}` na Graph API com o token da
 * Página (permissão `leads_retrieval`). Este módulo só traduz as duas formas
 * para o vocabulário que o CRM já usa no lead de formulário do site:
 * `lead_submission.source` (UTM estruturado, lido por Origens/painel),
 * `answers` (lido pelo card e pelo alerta de primeiro contato) e `consent`.
 *
 * Consentimento: submeter o formulário instantâneo é pedir contato do
 * anunciante sobre aquela oferta — NÃO é consentimento de campanhas/
 * promocional. Por isso `campaigns`/`promotional` nascem `false`: o alerta de
 * primeiro contato diz exatamente isso e nada é enviado ao lead sem decisão
 * humana. Se um formulário futuro tiver pergunta explícita de opt-in, ela fica
 * preservada em `answers.campos` para revisão, sem virar consentimento sozinha.
 */

export type EventoLeadgen = {
  leadgenId: string;
  pageId: string;
  formId: string | null;
  adId: string | null;
  adgroupId: string | null;
  /** `created_time` do webhook (segundos desde epoch), quando veio. */
  criadoEm: Date | null;
};

/** Resposta de `GET /{leadgen_id}` (subconjunto que consumimos). */
export type LeadGraph = {
  id?: string;
  created_time?: string;
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  form_id?: string;
  is_organic?: boolean;
  platform?: string;
  field_data?: Array<{ name?: string; values?: unknown[] }>;
};

export type RespostasLead = {
  nome: string | null;
  email: string | null;
  /** Telefone normalizado em dígitos com código do país, ou null. */
  telefone: string | null;
  empresa: string | null;
  cidade: string | null;
  /** Todas as respostas como vieram: chave do campo → valores. */
  campos: Record<string, string[]>;
  /** Perguntas personalizadas (fora dos campos padrão), 1º valor de cada. */
  personalizadas: Record<string, string>;
  /** Qualificação nas chaves que o card já sabe mostrar. */
  qualificacao: Record<string, string>;
};

/** Kill switch: `META_LEAD_ADS=off` desliga a ingestão sem deploy. */
export function leadAdsAtivo(
  env: Record<string, string | undefined> = process.env
): boolean {
  return (env.META_LEAD_ADS ?? "on").toLowerCase() !== "off";
}

/** Idempotência: o mesmo `leadgen_id` é sempre a mesma submissão. */
export function submissionIdLeadAds(leadgenId: string): string {
  return `meta-lead-${leadgenId}`;
}

function textoId(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number" && Number.isFinite(v) && v !== 0) return String(Math.trunc(v));
  return null;
}

function dataDeSegundos(v: unknown): Date | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const d = new Date(n * 1000);
  return Number.isNaN(d.getTime()) ? null : d;
}

type PayloadPagina = {
  object?: string;
  entry?: Array<{
    id?: unknown;
    changes?: Array<{ field?: string; value?: Record<string, unknown> }>;
  }>;
};

/**
 * Extrai os eventos `leadgen` de um payload `object: "page"`. É o mesmo
 * callback do Messenger: a Meta tem UM callback por objeto no app, então o
 * Lead Ads entra pelo pipeline da Página, não por uma URL separada.
 */
export function extrairEventosLeadgen(payload: unknown): EventoLeadgen[] {
  const body = payload as PayloadPagina | null;
  if (!body || typeof body !== "object" || body.object !== "page") return [];
  const out: EventoLeadgen[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "leadgen" || !change.value) continue;
      const v = change.value;
      const leadgenId = textoId(v.leadgen_id);
      const pageId = textoId(v.page_id) ?? textoId(entry.id);
      if (!leadgenId || !pageId) continue;
      out.push({
        leadgenId,
        pageId,
        formId: textoId(v.form_id),
        adId: textoId(v.ad_id),
        adgroupId: textoId(v.adgroup_id),
        criadoEm: dataDeSegundos(v.created_time),
      });
    }
  }
  return out;
}

/** Páginas citadas por eventos leadgen (para resolver a organização). */
export function paginasLeadgen(payload: unknown): string[] {
  return [...new Set(extrairEventosLeadgen(payload).map((e) => e.pageId))];
}

/**
 * Telefone em dígitos com código do país. A Meta costuma mandar com `+55`;
 * sem código e com 10–11 dígitos, assume Brasil (campanha da GD5 é RJ) — um
 * número local sem país jamais casaria com o WhatsApp do lead depois.
 */
export function normalizarTelefone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const texto = raw.trim();
  if (!texto) return null;
  const temCodigoPais = texto.startsWith("+") || texto.startsWith("00");
  let digitos = texto.replace(/\D/g, "");
  if (digitos.startsWith("00")) digitos = digitos.slice(2);
  if (!temCodigoPais) {
    if (digitos.startsWith("0") && (digitos.length === 11 || digitos.length === 12)) {
      digitos = digitos.slice(1);
    }
    if (digitos.length === 10 || digitos.length === 11) digitos = `55${digitos}`;
  }
  if (digitos.length < 10 || digitos.length > 15) return null;
  return digitos;
}

function chaveNormalizada(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const ALIASES = {
  nome: ["full_name", "name", "nome", "nome_completo"],
  email: ["email", "e_mail", "email_address", "endereco_de_email"],
  telefone: [
    "phone_number",
    "phone",
    "telefone",
    "celular",
    "whatsapp",
    "numero_de_whatsapp",
    "telefone_whatsapp",
    "whatsapp_number",
  ],
  empresa: ["company_name", "company", "empresa", "nome_da_empresa"],
  cidade: ["city", "cidade"],
} as const;

/** Pergunta personalizada → chave de qualificação que o card já exibe. */
const QUALIFICACAO_POR_TRECHO: Array<[RegExp, string]> = [
  [/segment/, "segment"],
  [/desafio|challenge|objetivo|goal/, "goal"],
  [/orcamento|budget|investimento/, "budget"],
  [/prazo|timing|quando/, "timing"],
  [/servico|service/, "service"],
  [/anuncio|ads|trafego/, "ads"],
  [/regiao|region/, "region"],
  [/locais|locations|unidades/, "locations"],
];

export function mapearRespostas(
  fieldData: LeadGraph["field_data"] | undefined
): RespostasLead {
  const campos: Record<string, string[]> = {};
  for (const campo of fieldData ?? []) {
    const nome = typeof campo?.name === "string" ? campo.name.trim() : "";
    if (!nome) continue;
    const valores = (Array.isArray(campo.values) ? campo.values : [])
      .map((v) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim()))
      .filter(Boolean)
      .slice(0, 20)
      .map((v) => v.slice(0, 2000));
    if (valores.length) campos[nome] = valores;
  }

  const porChave = new Map<string, string>();
  for (const [nome, valores] of Object.entries(campos)) {
    const chave = chaveNormalizada(nome);
    if (!porChave.has(chave) && valores[0]) porChave.set(chave, valores[0]);
  }
  const buscar = (aliases: readonly string[]): string | null => {
    for (const alias of aliases) {
      const v = porChave.get(alias);
      if (v) return v;
    }
    return null;
  };

  let nome = buscar(ALIASES.nome);
  if (!nome) {
    const partes = [porChave.get("first_name"), porChave.get("last_name")].filter(Boolean);
    nome = partes.length ? partes.join(" ") : null;
  }
  const emailBruto = buscar(ALIASES.email);
  const email =
    emailBruto && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailBruto)
      ? emailBruto.toLowerCase()
      : null;

  const padrao = new Set<string>([...Object.values(ALIASES).flat(), "first_name", "last_name"]);
  const personalizadas: Record<string, string> = {};
  const qualificacao: Record<string, string> = {};
  for (const [nomeCampo, valores] of Object.entries(campos)) {
    const chave = chaveNormalizada(nomeCampo);
    if (padrao.has(chave) || !valores[0]) continue;
    personalizadas[nomeCampo] = valores[0];
    for (const [trecho, destino] of QUALIFICACAO_POR_TRECHO) {
      if (trecho.test(chave) && !qualificacao[destino]) qualificacao[destino] = valores[0];
    }
  }

  return {
    nome: nome?.slice(0, 120) ?? null,
    email,
    telefone: normalizarTelefone(buscar(ALIASES.telefone)),
    empresa: buscar(ALIASES.empresa)?.slice(0, 160) ?? null,
    cidade: buscar(ALIASES.cidade)?.slice(0, 120) ?? null,
    campos,
    personalizadas,
    qualificacao,
  };
}

/**
 * Quando o lead foi submetido (base do SLA). `created_time` da Graph manda;
 * sem ele, o do webhook; valores absurdos (futuro/fósseis) caem para agora —
 * SLA não pode nascer vencido por relógio errado nem no futuro.
 */
export function dataRecebimento(
  evento: EventoLeadgen,
  lead: LeadGraph,
  agora: Date = new Date()
): Date {
  const candidatos = [
    lead.created_time ? new Date(lead.created_time) : null,
    evento.criadoEm,
  ];
  for (const c of candidatos) {
    if (!c || Number.isNaN(c.getTime())) continue;
    const idadeMs = agora.getTime() - c.getTime();
    if (idadeMs >= -5 * 60_000 && idadeMs <= 90 * 24 * 3_600_000) return c;
  }
  return agora;
}

function semNulos(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== null && v !== undefined && v !== ""));
}

/**
 * Origem estruturada da submissão. Os `utm_*` fazem o lead aparecer em
 * Origens/painel na mesma definição do formulário do site; os IDs da Meta
 * ficam ao lado, sem inventar campanha quando a Graph não devolve o nome.
 */
export function montarSourceLeadAds(
  evento: EventoLeadgen,
  lead: LeadGraph
): Record<string, unknown> {
  const formId = textoId(lead.form_id) ?? evento.formId;
  const adId = textoId(lead.ad_id) ?? evento.adId;
  return semNulos({
    canal_captacao: "meta_lead_ads",
    utm_source: "meta",
    utm_medium: "lead_ads",
    utm_campaign: lead.campaign_name?.trim() || textoId(lead.campaign_id),
    utm_content: lead.ad_name?.trim() || adId,
    utm_term: lead.adset_name?.trim() || textoId(lead.adset_id),
    form_id: formId,
    leadgen_id: evento.leadgenId,
    page_id: evento.pageId,
    ad_id: adId,
    adgroup_id: evento.adgroupId,
    adset_id: textoId(lead.adset_id),
    adset_name: lead.adset_name?.trim() || null,
    campaign_id: textoId(lead.campaign_id),
    campaign_name: lead.campaign_name?.trim() || null,
    ad_name: lead.ad_name?.trim() || null,
    platform: lead.platform?.trim() || null,
    is_organic: typeof lead.is_organic === "boolean" ? lead.is_organic : null,
  });
}

/** Consentimento registrado tal como ele é: contato pedido, sem campanhas. */
export function montarConsentLeadAds(
  evento: EventoLeadgen,
  recebidoEm: Date
): Record<string, unknown> {
  return semNulos({
    canal: "meta_lead_ads",
    origem_consentimento: "submissao_formulario_instantaneo_meta",
    contato_solicitado: true,
    campaigns: false,
    promotional: false,
    leadgen_id: evento.leadgenId,
    form_id: evento.formId,
    page_id: evento.pageId,
    registrado_em: recebidoEm.toISOString(),
  });
}

/** `answers` no formato que card/alerta/cadência já leem, sem perder nada. */
export function montarAnswersLeadAds(r: RespostasLead): Record<string, unknown> {
  return {
    name: r.nome,
    company: r.empresa,
    email: r.email,
    phone: r.telefone,
    city: r.cidade,
    ...r.qualificacao,
    campos: r.campos,
    personalizadas: r.personalizadas,
  };
}

/** Resumo legível para as notas do contato novo (nunca sobrescreve nota humana). */
export function notaContatoLeadAds(
  evento: EventoLeadgen,
  lead: LeadGraph,
  r: RespostasLead
): string {
  const linhas = [
    "Lead do Meta Lead Ads (formulário instantâneo).",
    lead.campaign_name ? `Campanha: ${lead.campaign_name}` : null,
    evento.formId ? `Formulário: ${evento.formId}` : null,
    r.empresa ? `Empresa: ${r.empresa}` : null,
    ...Object.entries(r.personalizadas).map(([k, v]) => `${k}: ${v}`),
  ].filter(Boolean) as string[];
  return linhas.join("\n").slice(0, 4000);
}
