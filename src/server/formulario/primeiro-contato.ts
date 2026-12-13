import { and, asc, desc, eq, gt, gte, isNotNull, like, lte, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { publish } from "@/server/events/bus";
import { garantirConversaFormulario } from "@/server/formulario/conversa";
import {
  lerConfigPrimeiroContato,
  lembretesReuniaoVencidos,
  marcadorAlerta,
  marcadorCadencia,
  marcadorReuniao,
  marcosVencidos,
  prontidaoTemplate,
  textoAlertaLead,
  textoCadencia,
  textoLembreteReuniao,
} from "@/server/formulario/primeiro-contato-config";
import {
  classificarLead,
  extrairDadosClassificacao,
  lerConfigClassificacao,
  marcadorClassificacao,
  textoNotaClassificacao,
} from "@/server/formulario/classificacao-lead";

/**
 * Primeiro contato do lead de formulário (opção segura):
 * alerta interno imediato com SLA + cadência de lembretes internos +
 * lembrete interno de reunião. Nenhuma mensagem é enviada ao lead por aqui.
 *
 * Idempotência por marcador na nota interna + advisory lock por conversa:
 * reenvio da submissão, varredura repetida ou reinício não duplicam alerta.
 */

async function criarNotaSeAusente(input: {
  organizationId: string;
  conversationId: string;
  marcador: string;
  texto: string;
  agora: Date;
}): Promise<boolean> {
  const db = getDb();
  const criada = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`primeiro-contato:${input.conversationId}`}))`
    );
    const [existente] = await tx
      .select({ id: schema.conversationNote.id })
      .from(schema.conversationNote)
      .where(
        and(
          eq(schema.conversationNote.organizationId, input.organizationId),
          eq(schema.conversationNote.conversationId, input.conversationId),
          like(schema.conversationNote.texto, `%${input.marcador}%`)
        )
      )
      .limit(1);
    if (existente) return false;
    await tx.insert(schema.conversationNote).values({
      id: newId("conversationNote"),
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      authorUserId: null,
      texto: input.texto,
      createdAt: input.agora,
    });
    await tx
      .update(schema.conversation)
      .set({
        unreadCount: sql`${schema.conversation.unreadCount} + 1`,
        updatedAt: input.agora,
      })
      .where(eq(schema.conversation.id, input.conversationId));
    return true;
  });
  if (criada) {
    publish(input.organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: input.conversationId } },
    });
  }
  return criada;
}

function textoOuNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Alerta imediato de uma submissão de formulário. Chamado nos três caminhos
 * de captação (contato novo, nova solicitação, garantia da conversa).
 * Falha aqui nunca desfaz a captação: quem chama trata o erro.
 */
export async function alertarLeadFormulario(
  organizationId: string,
  contactId: string,
  submissionId?: string,
  agora: Date = new Date()
): Promise<boolean> {
  const config = lerConfigPrimeiroContato();
  if (!config.ativo) return false;
  const db = getDb();

  const [sub] = await db
    .select()
    .from(schema.leadSubmission)
    .where(
      and(
        eq(schema.leadSubmission.organizationId, organizationId),
        eq(schema.leadSubmission.contactId, contactId),
        submissionId ? eq(schema.leadSubmission.submissionId, submissionId) : undefined
      )
    )
    .orderBy(desc(schema.leadSubmission.receivedAt))
    .limit(1);
  if (!sub) return false;

  const [contato] = await db
    .select({
      name: schema.contact.name,
      phone: schema.contact.phone,
      email: schema.contact.email,
      archivedAt: schema.contact.archivedAt,
    })
    .from(schema.contact)
    .where(
      and(eq(schema.contact.organizationId, organizationId), eq(schema.contact.id, contactId))
    )
    .limit(1);
  if (!contato || contato.archivedAt) return false;

  const conversa = await garantirConversaFormulario(organizationId, contactId, agora);
  if (!conversa) return false;

  const aprovados = await db
    .select({ name: schema.template.name })
    .from(schema.template)
    .where(
      and(
        eq(schema.template.organizationId, organizationId),
        eq(schema.template.status, "approved")
      )
    );
  const answers = (sub.answers ?? {}) as Record<string, unknown>;
  const source = (sub.source ?? {}) as Record<string, unknown>;
  const ehMetaLeadAds = source.canal_captacao === "meta_lead_ads";
  const origem = ehMetaLeadAds
    ? [
        "Meta Lead Ads",
        textoOuNull(source.campaign_name) ?? textoOuNull(source.utm_campaign)
          ? `campanha ${textoOuNull(source.campaign_name) ?? textoOuNull(source.utm_campaign)}`
          : null,
        textoOuNull(source.form_id) ? `formulário ${textoOuNull(source.form_id)}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : (textoOuNull(source.utm_source) ??
      textoOuNull(source.utm_campaign) ??
      textoOuNull(source.page_path));
  const telefone = textoOuNull(answers.phone) ?? contato.phone;

  const alertaCriado = await criarNotaSeAusente({
    organizationId,
    conversationId: conversa.id,
    marcador: marcadorAlerta(sub.submissionId),
    agora,
    texto: textoAlertaLead({
      submissionId: sub.submissionId,
      canalLabel: ehMetaLeadAds ? "Meta Lead Ads" : undefined,
      nome: textoOuNull(answers.name) ?? contato.name,
      empresa: textoOuNull(answers.company),
      email: textoOuNull(answers.email) ?? contato.email,
      telefone,
      origem,
      recebidoEm: sub.receivedAt,
      slaHoras: config.slaHoras,
      prontidao: prontidaoTemplate({
        templatesAprovados: aprovados.map((t) => t.name),
        templatePreferido: config.templatePreferido,
        consent: (sub.consent ?? {}) as Record<string, unknown>,
        telefone,
      }),
    }),
  });

  // Agente do funil: classificação inicial em nota interna (lead bom /
  // observar / fraco, com motivos). Falha aqui nunca desfaz o alerta nem a
  // captação; sem dados suficientes ainda, a varredura classifica depois
  // que o complemento do diagnóstico chegar (ver classificarLeadFormulario).
  await classificarLeadFormulario(organizationId, contactId, sub.submissionId, agora).catch(
    () => false
  );

  return alertaCriado;
}

/**
 * Classificação inicial do agente do funil para uma submissão: nota interna
 * idempotente com pontuação e motivos (regras puras em classificacao-lead).
 * Não envia nada ao lead, não move etapa e não toca na prioridade do card.
 *
 * O diagnóstico do site chega em duas etapas: a submissão cria contato/card/
 * alerta e o complemento (`diagnostico_*`) vem depois, em outra requisição.
 * Classificar na hora com dados parciais travaria a nota em "dados
 * insuficientes" pelo marcador; por isso, sem dados suficientes e dentro da
 * espera configurada, devolve false e a varredura tenta de novo. Passada a
 * espera, classifica com o que houver — dizendo o que falta.
 */
export async function classificarLeadFormulario(
  organizationId: string,
  contactId: string,
  submissionId?: string,
  agora: Date = new Date()
): Promise<boolean> {
  const config = lerConfigClassificacao();
  if (!config.ativo) return false;
  const db = getDb();

  const [sub] = await db
    .select()
    .from(schema.leadSubmission)
    .where(
      and(
        eq(schema.leadSubmission.organizationId, organizationId),
        eq(schema.leadSubmission.contactId, contactId),
        submissionId ? eq(schema.leadSubmission.submissionId, submissionId) : undefined
      )
    )
    .orderBy(desc(schema.leadSubmission.receivedAt))
    .limit(1);
  if (!sub) return false;

  const [contato] = await db
    .select({
      name: schema.contact.name,
      phone: schema.contact.phone,
      email: schema.contact.email,
      ficha: schema.contact.ficha,
      archivedAt: schema.contact.archivedAt,
    })
    .from(schema.contact)
    .where(
      and(eq(schema.contact.organizationId, organizationId), eq(schema.contact.id, contactId))
    )
    .limit(1);
  if (!contato || contato.archivedAt) return false;

  const [atividade] = await db
    .select({ data: schema.commercialActivity.data })
    .from(schema.commercialActivity)
    .where(
      and(
        eq(schema.commercialActivity.organizationId, organizationId),
        eq(schema.commercialActivity.contactId, contactId),
        eq(schema.commercialActivity.submissionId, sub.submissionId)
      )
    )
    .limit(1);

  const answers = (sub.answers ?? {}) as Record<string, unknown>;
  const source = (sub.source ?? {}) as Record<string, unknown>;
  const dados = extrairDadosClassificacao({
    answers,
    fichaContato: contato.ficha,
    atividadeData: atividade?.data,
    consent: sub.consent,
    telefoneContato: contato.phone,
    emailContato: contato.email,
  });
  const resultado = classificarLead(dados, config);

  const idadeMin = (agora.getTime() - sub.receivedAt.getTime()) / 60_000;
  if (!resultado.dadosSuficientes && idadeMin < config.esperaMin) return false;

  const conversa = await garantirConversaFormulario(organizationId, contactId, agora);
  if (!conversa) return false;

  return criarNotaSeAusente({
    organizationId,
    conversationId: conversa.id,
    marcador: marcadorClassificacao(sub.submissionId),
    agora,
    texto: textoNotaClassificacao({
      submissionId: sub.submissionId,
      canalLabel: source.canal_captacao === "meta_lead_ads" ? "Meta Lead Ads" : undefined,
      nome: textoOuNull(answers.name) ?? contato.name,
      resultado,
    }),
  });
}

/**
 * Varredura da classificação: submissões recentes ainda sem nota do funil
 * (complemento do diagnóstico que chegou depois do alerta, ou alerta
 * desligado). Janela curta de propósito: nada de nota retroativa em lead
 * antigo. Idempotente pelo marcador da nota.
 */
export async function varreduraClassificacaoFunil(
  agora: Date = new Date()
): Promise<number> {
  const config = lerConfigClassificacao();
  if (!config.ativo) return 0;
  const db = getDb();
  const limite = new Date(agora.getTime() - config.janelaHoras * 3_600_000);
  const subs = await db
    .select({
      organizationId: schema.leadSubmission.organizationId,
      contactId: schema.leadSubmission.contactId,
      submissionId: schema.leadSubmission.submissionId,
    })
    .from(schema.leadSubmission)
    .where(
      and(
        isNotNull(schema.leadSubmission.contactId),
        gte(schema.leadSubmission.receivedAt, limite)
      )
    )
    .orderBy(asc(schema.leadSubmission.receivedAt))
    .limit(100);

  let criadas = 0;
  for (const sub of subs) {
    if (!sub.contactId) continue;
    const ok = await classificarLeadFormulario(
      sub.organizationId,
      sub.contactId,
      sub.submissionId,
      agora
    ).catch(() => false);
    if (ok) criadas++;
  }
  return criadas;
}

/** Houve alguma resposta (mensagem de saída) ao contato desde a submissão? */
async function jaRespondeu(
  organizationId: string,
  contactId: string,
  desde: Date
): Promise<boolean> {
  const [msg] = await getDb()
    .select({ id: schema.message.id })
    .from(schema.message)
    .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
    .where(
      and(
        eq(schema.conversation.organizationId, organizationId),
        eq(schema.conversation.contactId, contactId),
        eq(schema.conversation.isTest, false),
        eq(schema.message.direction, "out"),
        gte(schema.message.createdAt, desde)
      )
    )
    .limit(1);
  return Boolean(msg);
}

/**
 * Cadência mínima: lembretes internos nos marcos configurados para lead de
 * formulário sem primeira resposta. Não envia nada ao lead.
 */
export async function varreduraCadenciaFormulario(
  agora: Date = new Date()
): Promise<number> {
  const config = lerConfigPrimeiroContato();
  if (!config.ativo || config.cadenciaHoras.length === 0) return 0;
  const db = getDb();
  const maiorMarco = Math.max(...config.cadenciaHoras);
  const limite = new Date(agora.getTime() - maiorMarco * 3_600_000 - 7 * 24 * 3_600_000);
  const subs = await db
    .select({
      organizationId: schema.leadSubmission.organizationId,
      contactId: schema.leadSubmission.contactId,
      submissionId: schema.leadSubmission.submissionId,
      receivedAt: schema.leadSubmission.receivedAt,
      answers: schema.leadSubmission.answers,
      source: schema.leadSubmission.source,
    })
    .from(schema.leadSubmission)
    .where(
      and(
        isNotNull(schema.leadSubmission.contactId),
        gte(schema.leadSubmission.receivedAt, limite)
      )
    )
    .orderBy(asc(schema.leadSubmission.receivedAt))
    .limit(200);

  let criadas = 0;
  for (const sub of subs) {
    if (!sub.contactId) continue;
    const vencidos = marcosVencidos(sub.receivedAt, agora, config.cadenciaHoras);
    if (vencidos.length === 0) continue;
    // Só o maior marco vencido: quem volta de um fim de semana recebe um
    // lembrete atual, não uma pilha de lembretes velhos.
    const marco = Math.max(...vencidos);
    if (await jaRespondeu(sub.organizationId, sub.contactId, sub.receivedAt)) continue;
    const conversa = await garantirConversaFormulario(sub.organizationId, sub.contactId, agora);
    if (!conversa) continue;
    const answers = (sub.answers ?? {}) as Record<string, unknown>;
    const sourceCadencia = (sub.source ?? {}) as Record<string, unknown>;
    const ok = await criarNotaSeAusente({
      organizationId: sub.organizationId,
      conversationId: conversa.id,
      marcador: marcadorCadencia(sub.submissionId, marco),
      agora,
      texto: textoCadencia({
        submissionId: sub.submissionId,
        canalLabel:
          sourceCadencia.canal_captacao === "meta_lead_ads" ? "Meta Lead Ads" : undefined,
        nome: textoOuNull(answers.name) ?? "Lead",
        horas: marco,
        recebidoEm: sub.receivedAt,
      }),
    });
    if (ok) criadas++;
  }
  return criadas;
}

/** Lembrete interno de reunião agendada (marcos antes do horário). */
export async function varreduraLembretesReuniao(
  agora: Date = new Date()
): Promise<number> {
  const config = lerConfigPrimeiroContato();
  if (!config.ativo || config.reuniaoLembreteHoras.length === 0) return 0;
  const db = getDb();
  const horizonte = new Date(
    agora.getTime() + Math.max(...config.reuniaoLembreteHoras) * 3_600_000
  );
  const reunioes = await db
    .select({
      id: schema.booking.id,
      organizationId: schema.booking.organizationId,
      contactId: schema.booking.contactId,
      conversationId: schema.booking.conversationId,
      scheduledAt: schema.booking.scheduledAt,
      meetingLink: schema.booking.meetingLink,
      nome: schema.contact.name,
    })
    .from(schema.booking)
    .leftJoin(schema.contact, eq(schema.contact.id, schema.booking.contactId))
    .where(
      and(
        eq(schema.booking.status, "agendada"),
        eq(schema.booking.isTest, false),
        gt(schema.booking.scheduledAt, agora),
        lte(schema.booking.scheduledAt, horizonte)
      )
    )
    .orderBy(asc(schema.booking.scheduledAt))
    .limit(100);

  let criadas = 0;
  for (const r of reunioes) {
    const vencidos = lembretesReuniaoVencidos(r.scheduledAt, agora, config.reuniaoLembreteHoras);
    if (vencidos.length === 0) continue;
    const marco = Math.min(...vencidos);
    let conversationId = r.conversationId;
    if (!conversationId && r.contactId) {
      const conversa = await garantirConversaFormulario(r.organizationId, r.contactId, agora);
      conversationId = conversa?.id ?? null;
    }
    if (!conversationId) continue;
    const ok = await criarNotaSeAusente({
      organizationId: r.organizationId,
      conversationId,
      marcador: marcadorReuniao(r.id, marco),
      agora,
      texto: textoLembreteReuniao({
        bookingId: r.id,
        nome: r.nome,
        horas: marco,
        reuniaoEm: r.scheduledAt,
        meetingLink: r.meetingLink,
      }),
    });
    if (ok) {
      criadas++;
      publish(r.organizationId, { type: "booking.updated", data: { bookingId: r.id } });
    }
  }
  return criadas;
}

const globalVarredura = globalThis as unknown as { __primeiroContatoTimer?: NodeJS.Timeout };

/**
 * Varredura periódica (cadência + reunião + classificação do funil).
 * Idempotente; nunca derruba o boot.
 */
export function iniciarVarreduraPrimeiroContato(): void {
  if (globalVarredura.__primeiroContatoTimer) return;
  const rodar = () => {
    void varreduraCadenciaFormulario().catch((err) =>
      console.error("[primeiro-contato] cadência falhou:", err)
    );
    void varreduraLembretesReuniao().catch((err) =>
      console.error("[primeiro-contato] lembrete de reunião falhou:", err)
    );
    void varreduraClassificacaoFunil().catch((err) =>
      console.error("[agente-funil] classificação falhou:", err)
    );
  };
  rodar();
  globalVarredura.__primeiroContatoTimer = setInterval(rodar, 15 * 60_000);
  globalVarredura.__primeiroContatoTimer.unref?.();
}

