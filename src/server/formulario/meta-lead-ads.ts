import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { graphRequest, MetaApiError } from "@/lib/meta/client";
import { publish } from "@/server/events/bus";
import { cicloParaChegada } from "@/server/ciclos";
import { garantirConversaFormulario } from "@/server/formulario/conversa";
import { alertarLeadFormulario } from "@/server/formulario/primeiro-contato";
import { gerarDossiePreReuniao } from "@/server/formulario/dossie-pre-reuniao";
import {
  dataRecebimento,
  extrairEventosLeadgen,
  leadAdsAtivo,
  mapearRespostas,
  montarAnswersLeadAds,
  montarConsentLeadAds,
  montarSourceLeadAds,
  notaContatoLeadAds,
  submissionIdLeadAds,
  type EventoLeadgen,
  type LeadGraph,
  type RespostasLead,
} from "@/server/formulario/meta-lead-ads-parse";
import { createLeadForContact } from "@/server/inbox/lead-activity";
import {
  getMessengerCredentialsByPageId,
  markMessengerReconnectRequired,
} from "@/server/messenger/credentials";

/**
 * Ingestão do Meta Lead Ads (formulário instantâneo) para o CRM.
 *
 * Caminho: webhook da Página (`object: "page"`, campo `leadgen`, mesmo
 * callback do Messenger) → evento guardado antes do 200 (`webhooks/recibir`)
 * → aqui. Para cada `leadgen_id`: busca as respostas na Graph API com o token
 * da Página guardado em Ajustes → Messenger (fonte Meta), cria/reaproveita
 * contato + card do pipeline + conversa de formulário + submissão com origem/
 * campanha/formulário e consentimento, e dispara o alerta/SLA de primeiro
 * contato que já existe. NADA é enviado ao lead por aqui.
 *
 * Idempotência por `leadgen_id` (submissionId `meta-lead-<id>`, único por
 * organização): reentrega da Meta, retry do barrido ou reinício não duplicam
 * contato, card, submissão nem alerta. Falha de configuração/permissão LANÇA
 * de propósito: o evento fica pendente, o barrido retenta com espera e, se
 * esgotar, aparece em Ajustes → Webhook com o motivo — lead pago não some em
 * silêncio por falta de `leads_retrieval`.
 *
 * Sem CAPI de volta: a Meta já sabe que o lead nasceu nela; devolver um evento
 * Lead daqui duplicaria a conversão da campanha.
 */

export type ResultadoLeadAds = {
  processados: number;
  duplicados: number;
  ignorados: number;
};

type Deps = {
  buscarLead: (leadgenId: string, token: string) => Promise<LeadGraph>;
};

const CAMPOS_LEAD =
  "id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,is_organic,platform,field_data";
const CAMPOS_LEAD_MINIMOS = "id,created_time,ad_id,form_id,field_data";

async function buscarLeadGraph(leadgenId: string, token: string): Promise<LeadGraph> {
  try {
    return await graphRequest<LeadGraph>(
      `${encodeURIComponent(leadgenId)}?fields=${CAMPOS_LEAD}`,
      { token }
    );
  } catch (err) {
    // Campo não suportado nesta versão/conta: tenta o conjunto mínimo
    // documentado em vez de perder o lead por um nome de campanha.
    if (err instanceof MetaApiError && err.code === 100) {
      return graphRequest<LeadGraph>(
        `${encodeURIComponent(leadgenId)}?fields=${CAMPOS_LEAD_MINIMOS}`,
        { token }
      );
    }
    throw err;
  }
}

export async function processMetaLeadAdsPayload(
  payload: unknown,
  deps: Deps = { buscarLead: buscarLeadGraph }
): Promise<ResultadoLeadAds> {
  const eventos = extrairEventosLeadgen(payload);
  const resultado: ResultadoLeadAds = { processados: 0, duplicados: 0, ignorados: 0 };
  if (eventos.length === 0) return resultado;

  if (!leadAdsAtivo()) {
    console.warn("[lead-ads] META_LEAD_ADS=off: eventos leadgen ignorados");
    resultado.ignorados = eventos.length;
    return resultado;
  }
  // Fail-closed: sem App Secret a assinatura não foi verificável na rota, e
  // lead pago não entra por payload não autenticado. Em produção o segredo
  // chega pelo bootstrap (META_APP_SECRET_FILE) antes do servidor subir.
  if (!process.env.META_APP_SECRET) {
    throw new Error(
      "lead_ads_sem_app_secret: META_APP_SECRET não configurado; assinatura do webhook não verificável"
    );
  }

  let primeiroErro: unknown = null;
  for (const evento of eventos) {
    try {
      const r = await ingerirEvento(evento, deps);
      if (r === "duplicado") resultado.duplicados++;
      else resultado.processados++;
    } catch (err) {
      primeiroErro ??= err;
    }
  }
  // Um evento ruim não bloqueia os outros da mesma entrega; o retry do
  // barrido reprocessa todos e a idempotência absorve os já feitos.
  if (primeiroErro) throw primeiroErro;
  return resultado;
}

async function ingerirEvento(
  evento: EventoLeadgen,
  deps: Deps
): Promise<"novo" | "duplicado"> {
  const db = getDb();
  const submissionId = submissionIdLeadAds(evento.leadgenId);

  const creds = await getMessengerCredentialsByPageId(evento.pageId);
  if (!creds) {
    throw new Error(
      `lead_ads_pagina_sem_credencial: página ${evento.pageId} sem conexão em Configurações → Messenger; ` +
        "conecte a Página (fonte Meta) com token que tenha leads_retrieval e reenvie o evento"
    );
  }
  if (creds.source !== "meta") {
    throw new Error(
      `lead_ads_pagina_fonte_${creds.source}: a página ${evento.pageId} está conectada via ${creds.source}; ` +
        "buscar o lead exige token da Página (fonte Meta, permissão leads_retrieval)"
    );
  }
  const organizationId = creds.organizationId;

  const [existente] = await db
    .select({
      contactId: schema.leadSubmission.contactId,
    })
    .from(schema.leadSubmission)
    .where(
      and(
        eq(schema.leadSubmission.organizationId, organizationId),
        eq(schema.leadSubmission.submissionId, submissionId)
      )
    )
    .limit(1);
  if (existente) {
    // Reentrega: só cura o que pode ter faltado (conversa/alerta), sem duplicar.
    if (existente.contactId) {
      await garantirConversaFormulario(organizationId, existente.contactId).catch(() => null);
      await gerarDossiePreReuniao(organizationId, existente.contactId, submissionId).catch(
        () => false
      );
      await alertarLeadFormulario(organizationId, existente.contactId, submissionId).catch(
        () => false
      );
    }
    return "duplicado";
  }

  let lead: LeadGraph;
  try {
    lead = await deps.buscarLead(evento.leadgenId, creds.token);
  } catch (err) {
    if (err instanceof MetaApiError) {
      if (err.isAuthError) {
        await markMessengerReconnectRequired(organizationId).catch(() => undefined);
      }
      throw new Error(
        `lead_ads_graph_falhou: lead ${evento.leadgenId} HTTP ${err.status}` +
          `${err.code ? ` código ${err.code}` : ""}: ${err.message} ` +
          "(confira leads_retrieval, Termos de Lead Ads da Página e acesso do app à Página)"
      );
    }
    throw err;
  }
  if (lead.id && lead.id !== evento.leadgenId) {
    throw new Error(
      `lead_ads_id_divergente: webhook ${evento.leadgenId}, Graph devolveu ${lead.id}`
    );
  }

  const respostas = mapearRespostas(lead.field_data);
  const recebidoEm = dataRecebimento(evento, lead);
  const contato = await resolverContato(organizationId, evento, lead, respostas);
  const leadId = await garantirCard(organizationId, contato.id, recebidoEm);
  const cicloId = await cicloParaChegada(organizationId, contato.id, recebidoEm);

  const source = montarSourceLeadAds(evento, lead);
  const atividadeId = newId("commercialActivity");
  const atividade = await db
    .insert(schema.commercialActivity)
    .values({
      id: atividadeId,
      organizationId,
      contactId: contato.id,
      leadId,
      cycleId: cicloId,
      type: "nova_solicitacao",
      submissionId,
      source: "anuncio",
      channelLabel: "Meta Lead Ads",
      attribution: source,
      data: {
        name: respostas.nome ?? undefined,
        company: respostas.empresa ?? undefined,
        email: respostas.email ?? undefined,
        city: respostas.cidade ?? undefined,
        ...respostas.qualificacao,
      },
      occurredAt: recebidoEm,
      teamNotifiedAt: new Date(),
    })
    .onConflictDoNothing({
      target: [schema.commercialActivity.organizationId, schema.commercialActivity.submissionId],
      where: sql`${schema.commercialActivity.submissionId} is not null`,
    })
    .returning({ id: schema.commercialActivity.id });

  const inserida = await db
    .insert(schema.leadSubmission)
    .values({
      id: newId("leadsub"),
      organizationId,
      submissionId,
      // Sem event_id de navegador: o lead nasceu na Meta, não no site.
      eventId: null,
      commercialCycleId: cicloId,
      contactId: contato.id,
      leadId,
      source,
      consent: montarConsentLeadAds(evento, recebidoEm),
      answers: montarAnswersLeadAds(respostas),
      receivedAt: recebidoEm,
    })
    .onConflictDoNothing({
      target: [schema.leadSubmission.organizationId, schema.leadSubmission.submissionId],
    })
    .returning({ id: schema.leadSubmission.id });
  if (inserida.length === 0) return "duplicado";

  await garantirConversaFormulario(organizationId, contato.id, recebidoEm);
  if (atividade[0]) {
    publish(organizationId, {
      type: "activity.new",
      data: { contactId: contato.id, leadId, activityId: atividade[0].id },
    });
  }
  // Alerta interno com SLA + cadência (primeiro-contato). Nada vai ao lead;
  // falha do alerta não desfaz a captação e a reentrega o cura.
  await alertarLeadFormulario(organizationId, contato.id, submissionId).catch(() => false);
  await gerarDossiePreReuniao(organizationId, contato.id, submissionId).catch(() => false);
  return "novo";
}

type ContatoResolvido = { id: string; criado: boolean };

async function resolverContato(
  organizationId: string,
  evento: EventoLeadgen,
  lead: LeadGraph,
  respostas: RespostasLead
): Promise<ContatoResolvido> {
  const db = getDb();
  const identidade = respostas.telefone
    ? { channel: "whatsapp" as const, waIdentity: respostas.telefone }
    : respostas.email
      ? { channel: "formulario" as const, waIdentity: `email:${respostas.email}` }
      : { channel: "formulario" as const, waIdentity: `meta-lead:${evento.leadgenId}` };

  const buscar = async (condicao: ReturnType<typeof and>) => {
    const [row] = await db
      .select()
      .from(schema.contact)
      .where(condicao)
      .limit(1);
    return row ?? null;
  };

  // Mesma pessoa, nesta ordem: telefone (identidade WhatsApp), e-mail,
  // identidade sintética deste lead. Nunca funde por nome.
  let contato = respostas.telefone
    ? await buscar(
        and(
          eq(schema.contact.organizationId, organizationId),
          eq(schema.contact.channel, "whatsapp"),
          eq(schema.contact.waIdentity, respostas.telefone)
        )
      )
    : null;
  if (!contato && respostas.email) {
    contato = await buscar(
      and(
        eq(schema.contact.organizationId, organizationId),
        sql`lower(${schema.contact.email}) = ${respostas.email}`
      )
    );
  }
  if (!contato) {
    contato = await buscar(
      and(
        eq(schema.contact.organizationId, organizationId),
        eq(schema.contact.channel, identidade.channel),
        eq(schema.contact.waIdentity, identidade.waIdentity)
      )
    );
  }

  if (contato) {
    const updates: Partial<typeof schema.contact.$inferInsert> = { updatedAt: new Date() };
    if (!contato.email && respostas.email) updates.email = respostas.email;
    if (!contato.phone && respostas.telefone) updates.phone = respostas.telefone;
    if (!contato.source) updates.source = "anuncio";
    if (contato.archivedAt) updates.archivedAt = null;
    const nomeGenerico =
      !contato.name.trim() ||
      /^lead\b/i.test(contato.name.trim()) ||
      /^\+?\d[\d\s()-]*$/.test(contato.name.trim());
    if (respostas.nome && contato.nameSource !== "manual" && nomeGenerico) {
      updates.name = respostas.nome;
    }
    await db
      .update(schema.contact)
      .set(updates)
      .where(
        and(
          eq(schema.contact.organizationId, organizationId),
          eq(schema.contact.id, contato.id)
        )
      );
    return { id: contato.id, criado: false };
  }

  const id = newId("contact");
  const inserido = await db
    .insert(schema.contact)
    .values({
      id,
      organizationId,
      channel: identidade.channel,
      waIdentity: identidade.waIdentity,
      phone: respostas.telefone,
      email: respostas.email,
      name: respostas.nome ?? "Lead Meta Lead Ads",
      nameSource: "perfil",
      notes: notaContatoLeadAds(evento, lead, respostas),
      source: "anuncio",
    })
    .onConflictDoNothing({
      target: [
        schema.contact.organizationId,
        schema.contact.channel,
        schema.contact.waIdentity,
      ],
    })
    .returning({ id: schema.contact.id });
  if (inserido[0]) return { id: inserido[0].id, criado: true };

  // Corrida: outro caminho criou o mesmo contato; reaproveita.
  const vencedor = await buscar(
    and(
      eq(schema.contact.organizationId, organizationId),
      eq(schema.contact.channel, identidade.channel),
      eq(schema.contact.waIdentity, identidade.waIdentity)
    )
  );
  if (!vencedor) throw new Error("lead_ads_contato_inconsistente");
  return { id: vencedor.id, criado: false };
}

async function garantirCard(
  organizationId: string,
  contactId: string,
  recebidoEm: Date
): Promise<string> {
  const db = getDb();
  const [existente] = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(
      and(
        eq(schema.lead.organizationId, organizationId),
        eq(schema.lead.contactId, contactId)
      )
    )
    .limit(1);
  if (existente) {
    await db
      .update(schema.lead)
      .set({ lastActivityAt: recebidoEm, updatedAt: new Date() })
      .where(eq(schema.lead.id, existente.id));
    return existente.id;
  }
  const criado = await createLeadForContact({
    organizationId,
    contactId,
    at: recebidoEm,
    source: "sistema",
  });
  if (criado) return criado.id;
  // Null aqui é corrida (outro caminho criou) ou pipeline sem etapa aberta.
  const [vencedor] = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(
      and(
        eq(schema.lead.organizationId, organizationId),
        eq(schema.lead.contactId, contactId)
      )
    )
    .limit(1);
  if (vencedor) return vencedor.id;
  throw new Error(
    "lead_ads_sem_etapa: o pipeline não tem etapa aberta para o card do lead Meta"
  );
}
