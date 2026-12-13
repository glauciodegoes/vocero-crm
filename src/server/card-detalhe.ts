import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

/**
 * Dados do card comercial, agrupados para o painel de detalhes.
 * Somente dados existentes no CRM: nada é inventado (campo ausente vem como null).
 */

/** Campos de qualificação do formulário que aparecem para o usuário. */
const RESPOSTAS_QUALIFICACAO = ["goal", "segment", "service", "ads", "timing", "budget", "region", "locations", "competitor_1", "competitor_2", "competitor_3", "competitor_aspirational"];

const RESPOSTAS_COMPLEMENTO: Record<string, string> = {
  diagnostico_empresa: "company",
  diagnostico_cidade: "city",
  diagnostico_segmento: "segment",
  diagnostico_anuncios: "ads",
  diagnostico_servico: "service",
  diagnostico_prazo: "timing",
  diagnostico_orcamento: "budget",
  diagnostico_regiao: "region",
  diagnostico_locais: "locations",
  diagnostico_concorrente_1: "competitor_1",
  diagnostico_concorrente_2: "competitor_2",
  diagnostico_concorrente_3: "competitor_3",
  diagnostico_concorrente_aspiracional: "competitor_aspirational",
};

/** Combina a resposta inicial com o complemento gravado na atividade da mesma submissão. */
export function mesclarRespostasComplementares(
  iniciais: Record<string, unknown>,
  ficha: unknown
): Record<string, unknown> {
  if (!ficha || typeof ficha !== "object" || Array.isArray(ficha)) return iniciais;
  const complemento = ficha as Record<string, unknown>;
  const mescladas = { ...iniciais };
  for (const [chaveFicha, chaveResposta] of Object.entries(RESPOSTAS_COMPLEMENTO)) {
    const valor = complemento[chaveFicha];
    if ((typeof valor === "string" && valor.trim() !== "") || typeof valor === "number") {
      mescladas[chaveResposta] = valor;
    }
  }
  return mescladas;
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
    campanha: string | null;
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
  const primeira = submissoes[0];
  const ultima = submissoes[submissoes.length - 1];
  const respostasIniciais = (ultima?.answers ?? {}) as Record<string, unknown>;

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

  const atividadeUltima = ultima?.submissionId
    ? atividades.find((atividade) => atividade.submissionId === ultima.submissionId)
    : undefined;
  const dadosAtividade = (atividadeUltima?.data ?? {}) as Record<string, unknown>;
  const respostasUltima = mesclarRespostasComplementares(
    respostasIniciais,
    dadosAtividade.ficha
  );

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
  const rastro = (primeiraAtrib?.raw ?? {}) as Record<string, unknown>;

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
      // Respostas conhecidas do formulário + perguntas personalizadas do
      // Meta Lead Ads (a pergunta é o rótulo); cidade/contato já aparecem na
      // identificação. Personalizada com o mesmo valor de uma conhecida não
      // duplica (segmento/desafio já foram mapeados na ingestão).
      respostas: (() => {
        const conhecidas = Object.entries(respostasUltima)
          .filter(([k, v]) => RESPOSTAS_QUALIFICACAO.includes(k) && v !== null && v !== "")
          .map(([chave, valor]) => ({ chave, valor: String(valor) }));
        const valores = new Set(conhecidas.map((r) => r.valor));
        const personalizadas =
          respostasUltima.personalizadas &&
          typeof respostasUltima.personalizadas === "object" &&
          !Array.isArray(respostasUltima.personalizadas)
            ? Object.entries(respostasUltima.personalizadas as Record<string, unknown>)
                .filter(([, v]) => typeof v === "string" && v !== "" && !valores.has(v))
                .map(([chave, valor]) => ({ chave, valor: String(valor) }))
            : [];
        return [...conhecidas, ...personalizadas];
      })(),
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
      canal:
        atividades[0]?.channelLabel ??
        (texto((primeira?.source as Record<string, unknown> | undefined)?.canal_captacao) ===
        "meta_lead_ads"
          ? "Meta Lead Ads"
          : null) ??
        texto(primeiraAtrib?.sourceType),
      paginaOrigem:
        texto((primeira?.source as Record<string, unknown> | undefined)?.page_path) ??
        (texto((primeira?.source as Record<string, unknown> | undefined)?.form_id)
          ? `Formulário Meta ${texto((primeira?.source as Record<string, unknown> | undefined)?.form_id)}`
          : null) ??
        texto(primeiraAtrib?.sourceUrl),
      campanha:
        texto(rastro.utm_campaign) ??
        texto((primeira?.source as Record<string, unknown> | undefined)?.campaign_name) ??
        texto((primeira?.source as Record<string, unknown> | undefined)?.utm_campaign),
      parametros: Object.entries(
        Object.keys(rastro).length
          ? rastro
          : ((primeira?.source as Record<string, unknown> | undefined) ?? {})
      )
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

