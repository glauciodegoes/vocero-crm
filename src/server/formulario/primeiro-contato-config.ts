/**
 * Primeiro contato do lead de formulário — regras puras (sem banco).
 *
 * Opção segura aprovada: alerta interno imediato com SLA, cadência de
 * lembretes internos e lembrete de reunião. NADA é enviado ao lead por aqui:
 * o primeiro contato por WhatsApp só é PREPARADO (nota interna) quando há
 * template aprovado na Meta E consentimento registrado no formulário, e
 * mesmo assim aguarda aprovação humana. Sem template ou sem consentimento,
 * a nota diz exatamente o que falta.
 *
 * Configurável por ambiente (tudo desligável):
 * - FORM_LEAD_ALERTS=off            desliga alerta/cadência/lembretes
 * - FORM_LEAD_SLA_HORAS=4           SLA de primeira resposta (horas)
 * - FORM_LEAD_CADENCIA_HORAS=4,24,72 marcos de lembrete interno sem resposta
 * - REUNIAO_LEMBRETE_HORAS=24,2     marcos de lembrete interno de reunião
 * - FORM_LEAD_TEMPLATE=nome         template preferido (opcional)
 */

export type PrimeiroContatoConfig = {
  ativo: boolean;
  slaHoras: number;
  cadenciaHoras: number[];
  reuniaoLembreteHoras: number[];
  templatePreferido: string | null;
};

function horasLista(valor: string | undefined, padrao: number[]): number[] {
  if (valor === undefined) return [...padrao].sort((a, b) => a - b);
  const lista = valor
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 24 * 30);
  return [...new Set(lista)].sort((a, b) => a - b);
}

export function lerConfigPrimeiroContato(
  env: Record<string, string | undefined> = process.env
): PrimeiroContatoConfig {
  const sla = Number(env.FORM_LEAD_SLA_HORAS);
  return {
    ativo: (env.FORM_LEAD_ALERTS ?? "on").toLowerCase() !== "off",
    slaHoras: Number.isFinite(sla) && sla > 0 && sla <= 24 * 7 ? sla : 4,
    cadenciaHoras: horasLista(env.FORM_LEAD_CADENCIA_HORAS, [4, 24, 72]),
    reuniaoLembreteHoras: horasLista(env.REUNIAO_LEMBRETE_HORAS, [24, 2]),
    templatePreferido: env.FORM_LEAD_TEMPLATE?.trim() || null,
  };
}

/** Marcos já vencidos para um lead recebido em `recebidoEm`, sem resposta. */
export function marcosVencidos(
  recebidoEm: Date,
  agora: Date,
  marcosHoras: number[]
): number[] {
  const decorridas = (agora.getTime() - recebidoEm.getTime()) / 3_600_000;
  return marcosHoras.filter((h) => decorridas >= h);
}

/** Marcos de lembrete de reunião já atingidos (reunião ainda no futuro). */
export function lembretesReuniaoVencidos(
  reuniaoEm: Date,
  agora: Date,
  marcosHoras: number[]
): number[] {
  const faltam = (reuniaoEm.getTime() - agora.getTime()) / 3_600_000;
  if (faltam < 0) return [];
  return marcosHoras.filter((h) => faltam <= h);
}

export type ProntidaoTemplate =
  | { pronto: true; template: string }
  | { pronto: false; motivo: "sem_template_aprovado" | "sem_consentimento" | "sem_telefone" };

/**
 * O primeiro contato por template só pode ser preparado com as três coisas:
 * template aprovado, consentimento registrado e telefone. Consentimento aqui
 * é o do formulário (campanhas ou promocional); privacidade sozinha não é
 * consentimento para abordar no WhatsApp.
 */
export function prontidaoTemplate(input: {
  templatesAprovados: string[];
  templatePreferido: string | null;
  consent: Record<string, unknown> | null;
  telefone: string | null;
}): ProntidaoTemplate {
  if (!input.telefone) return { pronto: false, motivo: "sem_telefone" };
  const consentiu =
    input.consent?.campaigns === true || input.consent?.promotional === true;
  if (!consentiu) return { pronto: false, motivo: "sem_consentimento" };
  const escolhido =
    input.templatePreferido && input.templatesAprovados.includes(input.templatePreferido)
      ? input.templatePreferido
      : input.templatesAprovados[0];
  if (!escolhido) return { pronto: false, motivo: "sem_template_aprovado" };
  return { pronto: true, template: escolhido };
}

export const marcadorAlerta = (submissionId: string) =>
  `[primeiro-contato:${submissionId}]`;
export const marcadorCadencia = (submissionId: string, horas: number) =>
  `[cadencia-formulario:${submissionId}:${horas}h]`;
export const marcadorReuniao = (bookingId: string, horas: number) =>
  `[lembrete-reuniao:${bookingId}:${horas}h]`;

function fmtData(d: Date): string {
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function textoAlertaLead(input: {
  submissionId: string;
  /** "formulário" (site) ou "Meta Lead Ads"; só muda o título do alerta. */
  canalLabel?: string;
  nome: string;
  empresa: string | null;
  email: string | null;
  telefone: string | null;
  origem: string | null;
  recebidoEm: Date;
  slaHoras: number;
  prontidao: ProntidaoTemplate;
}): string {
  const prazo = new Date(input.recebidoEm.getTime() + input.slaHoras * 3_600_000);
  const linhas = [
    `🔔 Lead novo do ${input.canalLabel ?? "formulário"} — primeiro contato pendente ${marcadorAlerta(input.submissionId)}`,
    `Nome: ${input.nome}${input.empresa ? ` · Empresa: ${input.empresa}` : ""}`,
    input.telefone ? `Telefone: ${input.telefone}` : "Telefone: não informado",
    input.email ? `E-mail: ${input.email}` : null,
    input.origem ? `Origem: ${input.origem}` : null,
    `Recebido em ${fmtData(input.recebidoEm)} · SLA de primeira resposta: ${input.slaHoras}h (até ${fmtData(prazo)}; promessa pública: retorno em até 1 dia útil).`,
  ].filter(Boolean) as string[];
  if (input.prontidao.pronto) {
    linhas.push(
      `Primeiro contato preparado: template aprovado "${input.prontidao.template}" + consentimento registrado. NADA foi enviado — aprove e envie pela conversa de WhatsApp quando decidir.`
    );
  } else if (input.prontidao.motivo === "sem_template_aprovado") {
    linhas.push(
      "Primeiro contato por WhatsApp: consentimento registrado, mas não há template aprovado na Meta. Nada foi enviado. Pendência: criar/aprovar template de boas-vindas ou responder manualmente."
    );
  } else if (input.prontidao.motivo === "sem_consentimento") {
    linhas.push(
      "Primeiro contato por WhatsApp: sem consentimento de campanhas registrado no formulário. Nada foi enviado; responda pelo canal que o lead autorizou."
    );
  } else {
    linhas.push("Primeiro contato: lead sem telefone; responder por e-mail.");
  }
  return linhas.join("\n");
}

export function textoCadencia(input: {
  submissionId: string;
  canalLabel?: string;
  nome: string;
  horas: number;
  recebidoEm: Date;
}): string {
  return [
    `⏰ Lead do ${input.canalLabel ?? "formulário"} sem resposta há ${input.horas}h ${marcadorCadencia(input.submissionId, input.horas)}`,
    `${input.nome} preencheu o ${input.canalLabel ?? "formulário"} em ${fmtData(input.recebidoEm)} e ainda não recebeu primeira resposta. Lembrete interno — nada foi enviado ao lead.`,
  ].join("\n");
}

export function textoLembreteReuniao(input: {
  bookingId: string;
  nome: string | null;
  horas: number;
  reuniaoEm: Date;
  meetingLink: string | null;
}): string {
  return [
    `📅 Reunião em até ${input.horas}h ${marcadorReuniao(input.bookingId, input.horas)}`,
    `${input.nome ?? "Lead"} · ${fmtData(input.reuniaoEm)}${input.meetingLink ? ` · ${input.meetingLink}` : ""}. Lembrete interno — nada foi enviado ao lead.`,
  ].join("\n");
}
