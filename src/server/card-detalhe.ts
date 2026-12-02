import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

/**
 * Dados do card comercial, agrupados para o painel de detalhes.
 * Somente dados existentes no CRM: nada é inventado (campo ausente vem como null).
 */

/** Campos de qualificação do formulário que aparecem para o usuário. */
const RESPOSTAS_QUALIFICACAO = ["goal", "segment", "service", "ads", "timing", "budget", "region", "locations"];

const CHAVES_UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid", "gbraid", "wbraid", "fbclid"] as const;

function textoDe(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** Só os campos de rastreamento vindos do formulário (sem página, consentimento nem respostas). */
export function formularioUtm(origem: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of CHAVES_UTM) {
    const v = textoDe(origem[k]);
    if (v) out[k] = v;
  }
  return out;
}

/** Canal a partir dos UTMs; sem UTM, o identificador de clique indica a plataforma. */
export function canalDoFormulario(origem: Record<string, unknown>): string | null {
  const fonte = textoDe(origem.utm_source);
  const meio = textoDe(origem.utm_medium);
  if (fonte) return meio ? `${fonte} · ${meio}` : fonte;
  if (textoDe(origem.gclid) || textoDe(origem.gbraid) || textoDe(origem.wbraid)) return "Google (clique)";
  if (textoDe(origem.fbclid)) return "Meta (clique)";
  return null;
}

/** Canal do card: origem de anúncio, depois a origem inicial do formulário, depois o rótulo da atividade. */
export function escolherCanal(input: { sourceAnuncio: string | null; origemInicial: string | null; rotuloAtividade: string | null }): string | null {
  return input.sourceAnuncio ?? input.origemInicial ?? input.rotuloAtividade ?? null;
}

export type CardDetalhe = {
  identificacao: { nome: string; empresa: string | null; telefone: string | null; email: string | null; cidade: string | null };
  qualificacao: { respostas: { chave: string; valor: string }[] };
  gestao: {
    etapa: { id: string; nome: string } | null;
    responsavel: string | null;
    prioridade: string | null;
    valorCentavos: number | null;
    moeda: string | null;
    proximaAcao: { tipo: "agendamento"; quando: string } | null;
    agendamentos: { quando: string; status: string }[];
  };
  origem: {
    canal: string | null;
    paginaOrigem: string | null;
    paginaEntrada: string | null;
    campanha: string | null;
    midia: string | null;
    conteudo: string | null;
    termo: string | null;
    ultimaOrigem: { canal: string | null; campanha: string | null } | null;
    parametros: { chave: string; valor: string }[];
    dataEntrada: string;
  };
  historico: {
    solicitacoes: { quando: string; canal: string | null }[];
    mudancasEtapa: { quando: string; de: string | null; para: string | null }[];
    anotacoes: string | null;
  };
  arquivado: boolean;
};

export async function getCardDetalhe(organizationId: string, contactId: string): Promise<CardDetalhe | null> {
  const db = getDb();
  const [contato] = await db
    .select()
    .from(schema.contact)
    .where(and(eq(schema.contact.organizationId, organizationId), eq(schema.contact.id, contactId)))
    .limit(1);
  if (!contato) return null;

  const [lead] = await db
    .select()
    .from(schema.lead)
    .where(and(eq(schema.lead.organizationId, organizationId), eq(schema.lead.contactId, contactId)))
    .limit(1);
  const [etapa] = lead
    ? await db.select({ id: schema.pipelineStage.id, nome: schema.pipelineStage.name }).from(schema.pipelineStage).where(eq(schema.pipelineStage.id, lead.stageId)).limit(1)
    : [];

  const submissoes = await db
    .select()
    .from(schema.leadSubmission)
    .where(and(eq(schema.leadSubmission.organizationId, organizationId), eq(schema.leadSubmission.contactId, contactId)))
    .orderBy(asc(schema.leadSubmission.receivedAt));
  const ultima = submissoes[submissoes.length - 1];
  const respostasUltima = (ultima?.answers ?? {}) as Record<string, unknown>;

  const atribuicoes = await db
    .select()
    .from(schema.adAttribution)
    .where(and(eq(schema.adAttribution.organizationId, organizationId), eq(schema.adAttribution.contactId, contactId)))
    .orderBy(asc(schema.adAttribution.createdAt));

  const atividades = await db
    .select()
    .from(schema.commercialActivity)
    .where(and(eq(schema.commercialActivity.organizationId, organizationId), eq(schema.commercialActivity.contactId, contactId)))
    .orderBy(asc(schema.commercialActivity.occurredAt));

  const agora = new Date();
  const agendamentos = await db
    .select({ quando: schema.booking.scheduledAt, status: schema.booking.status })
    .from(schema.booking)
    .where(and(eq(schema.booking.organizationId, organizationId), eq(schema.booking.contactId, contactId), isNotNull(schema.booking.scheduledAt)))
    .orderBy(asc(schema.booking.scheduledAt))
    .limit(20);
  const proximo = agendamentos.find((a) => a.quando && a.quando > agora);

  const eventos = lead
    ? await db
        .select()
        .from(schema.leadStageEvent)
        .where(and(eq(schema.leadStageEvent.organizationId, organizationId), eq(schema.leadStageEvent.leadId, lead.id)))
        .orderBy(desc(schema.leadStageEvent.occurredAt))
        .limit(50)
    : [];

  const ficha = (contato.ficha ?? {}) as Record<string, unknown>;
  const texto = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v));
  const primeiraAtrib = atribuicoes[0];
  // Origem inicial: a primeira submissão do contato (não é sobrescrita por retornos).
  // Os UTMs do formulário são a base; a atribuição de anúncio (ad_attribution), quando existe, prevalece.
  // Toques de origem: submissões do formulário e interações de retorno com atribuição (commercialActivity).
  // Ordenados por tempo: o primeiro é a origem inicial; o último, a origem mais recente.
  const toques: { quando: number; id: string; origem: Record<string, unknown> }[] = [
    ...submissoes.map((s) => ({ quando: s.receivedAt.getTime(), id: `sub:${s.id}`, origem: (s.source ?? {}) as Record<string, unknown> })),
    ...atividades
      .filter((a) => a.attribution && typeof a.attribution === "object")
      .map((a) => ({ quando: a.occurredAt.getTime(), id: `act:${a.id}`, origem: a.attribution as Record<string, unknown> })),
  ].sort((a, b) => a.quando - b.quando);
  const primeiroToque = toques[0];
  const ultimoToque = toques[toques.length - 1];
  const origemInicial = (primeiroToque?.origem ?? {}) as Record<string, unknown>;
  const origemRecente = (ultimoToque?.origem ?? {}) as Record<string, unknown>;
  const rastro: Record<string, unknown> = {
    ...formularioUtm(origemInicial),
    ...((primeiraAtrib?.raw ?? {}) as Record<string, unknown>),
  };

  return {
    arquivado: contato.archivedAt !== null,
    identificacao: {
      nome: contato.name,
      empresa: texto(respostasUltima.company),
      telefone: contato.phone ? `+${contato.phone}` : null,
      email: contato.email ?? texto(respostasUltima.email),
      cidade: texto(respostasUltima.city) ?? texto(ficha.diagnostico_cidade),
    },
    qualificacao: {
      // Só respostas conhecidas do formulário (sem chaves técnicas); cidade e contato já aparecem na identificação.
      respostas: Object.entries(respostasUltima)
        .filter(([k, v]) => RESPOSTAS_QUALIFICACAO.includes(k) && v !== null && v !== "")
        .map(([chave, valor]) => ({ chave, valor: String(valor) })),
    },
    gestao: {
      etapa: etapa ? { id: etapa.id, nome: etapa.nome } : null,
      responsavel: null,
      prioridade: lead?.priority ?? null,
      valorCentavos: lead?.amountCents ?? null,
      moeda: lead?.currency ?? null,
      proximaAcao: proximo?.quando ? { tipo: "agendamento", quando: proximo.quando.toISOString() } : null,
      agendamentos: agendamentos.filter((a) => a.quando).map((a) => ({ quando: a.quando!.toISOString(), status: a.status })),
    },
    origem: {
      canal: escolherCanal({ sourceAnuncio: texto(primeiraAtrib?.sourceType), origemInicial: canalDoFormulario(origemInicial), rotuloAtividade: atividades[0]?.channelLabel ?? null }),
      paginaOrigem: texto(origemInicial.page_path) ?? texto(origemInicial.page_url) ?? texto(primeiraAtrib?.sourceUrl),
      paginaEntrada: texto(origemInicial.entry_page_path) ?? texto(origemInicial.page_path),
      campanha: texto(rastro.utm_campaign),
      midia: texto(rastro.utm_medium),
      conteudo: texto(rastro.utm_content),
      termo: texto(rastro.utm_term),
      // Última interação, só quando difere da origem inicial (não substitui a origem).
      ultimaOrigem:
        ultimoToque && primeiroToque && ultimoToque.id !== primeiroToque.id
          ? { canal: canalDoFormulario(origemRecente), campanha: texto(origemRecente.utm_campaign) }
          : null,
      parametros: Object.entries(rastro)
        .filter(([, v]) => typeof v === "string" && v !== "")
        .map(([chave, valor]) => ({ chave, valor: String(valor) })),
      dataEntrada: contato.createdAt.toISOString(),
    },
    historico: {
      solicitacoes: atividades.map((a) => ({ quando: a.occurredAt.toISOString(), canal: a.channelLabel ?? null })),
      mudancasEtapa: eventos.map((e) => ({ quando: e.occurredAt.toISOString(), de: e.fromStageName ?? null, para: e.toStageName ?? null })),
      anotacoes: contato.notes ?? null,
    },
  };
}

/** Cards arquivados da organização (para restaurar). */
export async function listarArquivados(organizationId: string) {
  return getDb()
    .select({ contactId: schema.contact.id, nome: schema.contact.name, telefone: schema.contact.phone, arquivadoEm: schema.contact.archivedAt, etapa: schema.pipelineStage.name })
    .from(schema.contact)
    .leftJoin(schema.lead, eq(schema.lead.contactId, schema.contact.id))
    .leftJoin(schema.pipelineStage, eq(schema.pipelineStage.id, schema.lead.stageId))
    .where(and(eq(schema.contact.organizationId, organizationId), isNotNull(schema.contact.archivedAt)))
    .orderBy(desc(schema.contact.archivedAt));
}

