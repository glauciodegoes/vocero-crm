/**
 * 069 — Herramientas del MCP de Vocero (puerto de Vocero Cloud).
 *
 * Cada herramienta es una LLAMADA a la API v1, no una reimplementación: se
 * arma una petición con la misma llave y se le pasa al mismo handler que
 * sirve `/api/v1/*` (que a su vez es el mismo que usa la pantalla). Así el
 * MCP hereda tal cual el aislamiento por organización, los permisos de la
 * llave, el límite por minuto y la bitácora de uso; aquí solo se traduce
 * entre «argumentos de herramienta» y «petición HTTP».
 */
import type { ApiScope } from "@/server/api-v1/llaves";
import * as bookings from "@/app/api/v1/bookings/route";
import * as contacts from "@/app/api/v1/contacts/route";
import * as contact from "@/app/api/v1/contacts/[id]/route";
import * as conversations from "@/app/api/v1/conversations/route";
import * as messages from "@/app/api/v1/conversations/[id]/messages/route";
import * as notes from "@/app/api/v1/conversations/[id]/notes/route";
import * as lead from "@/app/api/v1/leads/[id]/route";
import * as me from "@/app/api/v1/me/route";
import * as stages from "@/app/api/v1/pipeline/stages/route";
import { HERRAMIENTAS_CONFIGURACION } from "./configuracion";

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Args = Record<string, unknown>;

/** Lo que una herramienta le pide a la API v1. */
export type Llamada = {
  handler: Handler;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string | undefined>;
  body?: unknown;
  /** Recorta la respuesta antes de dársela al modelo (listas largas). */
  recortar?: (json: unknown) => unknown;
};

export type Herramienta = {
  name: string;
  title: string;
  description: string;
  /** Permiso de llave que exige; `tools/list` oculta las que la llave no puede usar. */
  scope: Exclude<ApiScope, "send">;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  armar: (args: Args) => Llamada;
};

const h = (fn: unknown) => fn as Handler;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/** Solo copia las claves que el modelo sí mandó: PATCH distingue «no tocar» de `null`. */
function solo(args: Args, claves: string[]) {
  const out: Args = {};
  for (const k of claves) if (k in args && args[k] !== undefined) out[k] = args[k];
  return out;
}
function limite(v: unknown, def: number, max: number) {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : def;
  return Math.min(Math.max(n, 1), max);
}
const id = (descripcion: string) => ({ type: "string", description: descripcion });

const OPERATIVAS: Herramienta[] = [
  {
    name: "whoami",
    title: "Quem sou",
    description:
      "Devolve a organização (negócio) à qual esta conexão pertence, as permissões da chave e os limites por minuto. Use-a primeiro se não souber de qual negócio são os dados.",
    scope: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    armar: () => ({ handler: h(me.GET), method: "GET", path: "/api/v1/me" }),
  },
  {
    name: "search_contacts",
    title: "Buscar contatos",
    description:
      "Busca contatos do CRM por nome (sem importar acentos nem maiúsculas) ou por telefone (pelo menos 3 dígitos), e opcionalmente por etapa do funil. Sem `query`, lista os mais recentes. Cada contato traz id, telefone e etapa.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Nome ou parte do telefone" },
        stage: { type: "string", description: "Nome exato de uma etapa (veja list_pipeline_stages)" },
        includeArchived: { type: "boolean", description: "Incluir contatos arquivados" },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Máximo de resultados (padrão 50)" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    armar: (a) => ({
      handler: h(contacts.GET),
      method: "GET",
      path: "/api/v1/contacts",
      query: { q: str(a.query), stage: str(a.stage), archived: a.includeArchived === true ? "true" : undefined },
      recortar: recortarLista("contacts", limite(a.limit, 50, 200)),
    }),
  },
  {
    name: "get_contact",
    title: "Ver contato",
    description:
      "Ficha completa de um contato: dados, notas, etapa do funil, o id do lead dele (para move_lead) e o anúncio de onde ele veio, se houver.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: { contactId: id("Id do contato (começa com ct_)") },
      required: ["contactId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    armar: (a) => ({ handler: h(contact.GET), method: "GET", path: `/api/v1/contacts/{id}`, params: { id: String(a.contactId) } }),
  },
  {
    name: "create_contact",
    title: "Criar contato",
    description:
      "Cadastra um contato novo e o lead dele no funil. Não escreve para o cliente. O telefone vai em dígitos com código do país (Brasil: 55 + DDD + número).",
    scope: "operate",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 120 },
        phone: { type: "string", pattern: "^\\d{7,15}$", description: "Só dígitos com código do país, ex.: 5511999999999" },
        notes: { type: "string", maxLength: 4000 },
        source: { type: "string", enum: ["anuncio", "organico", "referido", "conocido", "otro"], description: "De onde ele veio" },
        stageId: { type: "string", description: "Etapa inicial (veja list_pipeline_stages); por padrão, a primeira" },
      },
      required: ["name", "phone"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    armar: (a) => ({
      handler: h(contacts.POST),
      method: "POST",
      path: "/api/v1/contacts",
      body: solo(a, ["name", "phone", "notes", "source", "stageId"]),
    }),
  },
  {
    name: "update_contact",
    title: "Editar contato",
    description:
      "Altera o nome ou as notas de um contato, arquiva ou desarquiva, ou pausa/retoma a IA para ele (aiPaused). Só os campos que você enviar são alterados.",
    scope: "operate",
    inputSchema: {
      type: "object",
      properties: {
        contactId: id("Id do contato"),
        name: { type: "string", maxLength: 120 },
        notes: { type: ["string", "null"], maxLength: 4000, description: "Substitui as notas; null as apaga" },
        archived: { type: "boolean" },
        aiPaused: { type: "boolean", description: "true: a IA para de responder para ele; false: volta a responder" },
      },
      required: ["contactId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    armar: (a) => ({
      handler: h(contact.PATCH),
      method: "PATCH",
      path: `/api/v1/contacts/{id}`,
      params: { id: String(a.contactId) },
      body: solo(a, ["name", "notes", "archived", "aiPaused"]),
    }),
  },
  {
    name: "list_conversations",
    title: "Listar conversas",
    description:
      "Conversas do negócio, a mais recente primeiro, com o contato, a etapa, se a janela de 24 h está aberta e se a IA está ativa. Filtre por contato com contactId. Com esperando=true, só os clientes que esperam uma pessoa (a IA passou a conversa para a equipe ou está pausada, a última mensagem é do cliente e ninguém da equipe respondeu), de quem espera há mais tempo para quem espera há menos, com espera.desde e minutosEsperando.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: {
        contactId: id("Só as deste contato"),
        esperando: { type: "boolean", description: "true: só as que esperam uma pessoa, quem espera há mais tempo primeiro" },
        since: { type: "string", format: "date-time", description: "Só as que mudaram depois desta data-hora ISO" },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Máximo de resultados (padrão 30)" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    armar: (a) => {
      const contactId = str(a.contactId);
      return {
        handler: h(conversations.GET),
        method: "GET",
        path: "/api/v1/conversations",
        query: { since: str(a.since), filter: a.esperando === true ? "esperando" : undefined },
        recortar: recortarLista("conversations", limite(a.limit, 30, 200), (c) =>
          !contactId || (c as { contact?: { id?: string } }).contact?.id === contactId
        ),
      };
    },
  },
  {
    name: "read_conversation",
    title: "Ler conversa",
    description:
      "As últimas mensagens de uma conversa (do cliente, da equipe e da IA), da mais antiga para a mais nova. Para responder ao cliente, a pessoa faz isso pela Caixa de entrada do CRM.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: {
        conversationId: id("Id da conversa (começa com cv_)"),
        since: { type: "string", format: "date-time", description: "Só as posteriores a esta data-hora ISO" },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Quantas das últimas mensagens (padrão 50)" },
      },
      required: ["conversationId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    armar: (a) => ({
      handler: h(messages.GET),
      method: "GET",
      path: `/api/v1/conversations/{id}/messages`,
      params: { id: String(a.conversationId) },
      query: { since: str(a.since) },
      recortar: recortarLista("messages", limite(a.limit, 50, 500), undefined, "ultimos"),
    }),
  },
  {
    name: "list_notes",
    title: "Ver notas internas",
    description: "Notas internas da equipe em uma conversa. O cliente não as vê.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: { conversationId: id("Id da conversa") },
      required: ["conversationId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    armar: (a) => ({ handler: h(notes.GET), method: "GET", path: `/api/v1/conversations/{id}/notes`, params: { id: String(a.conversationId) } }),
  },
  {
    name: "add_note",
    title: "Escrever nota interna",
    description: "Deixa uma nota interna em uma conversa para a equipe. O cliente não a vê.",
    scope: "operate",
    inputSchema: {
      type: "object",
      properties: { conversationId: id("Id da conversa"), text: { type: "string", minLength: 1 } },
      required: ["conversationId", "text"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    armar: (a) => ({
      handler: h(notes.POST),
      method: "POST",
      path: `/api/v1/conversations/{id}/notes`,
      params: { id: String(a.conversationId) },
      body: { texto: a.text },
    }),
  },
  {
    name: "list_pipeline_stages",
    title: "Etapas do funil",
    description: "As etapas do funil de vendas, em ordem, com o id (para move_lead e create_contact) e o tipo (kind: open, won ou lost).",
    scope: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    armar: () => ({ handler: h(stages.GET), method: "GET", path: "/api/v1/pipeline/stages" }),
  },
  {
    name: "move_lead",
    title: "Mover lead de etapa",
    description:
      "Move o lead de um contato para outra etapa do funil, ou altera o valor e a prioridade dele. O leadId vem de get_contact. Se a etapa for do tipo perdida, envie lossReason.",
    scope: "operate",
    inputSchema: {
      type: "object",
      properties: {
        leadId: id("Id do lead (campo lead.id de get_contact)"),
        stageId: { type: "string", description: "Etapa destino (veja list_pipeline_stages)" },
        lossReason: { type: "string", enum: ["precio", "no_es_perfil", "sin_presupuesto", "eligio_otro", "nunca_contesto", "otro"] },
        lossNote: { type: "string", maxLength: 500 },
        amountCents: { type: ["integer", "null"], minimum: 0, description: "Valor em centavos (R$ 1.500,00 = 150000)" },
        currency: { type: ["string", "null"], minLength: 3, maxLength: 3, description: "Código ISO, ex.: BRL" },
        priority: { type: ["string", "null"], enum: ["alta", "media", "baja", null] },
      },
      required: ["leadId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    armar: (a) => ({
      handler: h(lead.PATCH),
      method: "PATCH",
      path: `/api/v1/leads/{id}`,
      params: { id: String(a.leadId) },
      body: solo(a, ["stageId", "lossReason", "lossNote", "amountCents", "currency", "priority"]),
    }),
  },
  {
    name: "list_bookings",
    title: "Ver agendamentos",
    description: "Agendamentos e horários bloqueados entre duas datas (AAAA-MM-DD, dias do negócio, inclusivos, máximo de 92 dias). Sem datas, os últimos 200. Traz também o fuso horário e o horário do negócio.",
    scope: "read",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", format: "date", description: "De, AAAA-MM-DD" },
        to: { type: "string", format: "date", description: "Até, AAAA-MM-DD" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    armar: (a) => ({ handler: h(bookings.GET), method: "GET", path: "/api/v1/bookings", query: { from: str(a.from), to: str(a.to) } }),
  },
  {
    name: "book_appointment",
    title: "Agendar reunião",
    description:
      "Agenda uma reunião com um contato na agenda do negócio. startUtc é data-hora ISO em UTC (converta a partir do fuso do negócio). Falha se o horário não estiver disponível. Só se a agenda estiver ligada nesta instância.",
    scope: "operate",
    inputSchema: {
      type: "object",
      properties: {
        contactId: id("Id do contato"),
        startUtc: { type: "string", format: "date-time", description: "Início em UTC, ex.: 2026-11-10T17:00:00Z" },
        conversationId: { type: "string", description: "Conversa à qual ele é ligado (opcional)" },
        notes: { type: "string" },
      },
      required: ["contactId", "startUtc"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    armar: (a) => ({
      handler: h(bookings.POST),
      method: "POST",
      path: "/api/v1/bookings",
      body: { kind: "session", ...solo(a, ["contactId", "startUtc", "conversationId", "notes"]) },
    }),
  },
  {
    name: "block_time",
    title: "Bloquear horário",
    description: "Bloqueia um horário na agenda para que ninguém (nem a IA) agende ali.",
    scope: "operate",
    inputSchema: {
      type: "object",
      properties: {
        startUtc: { type: "string", format: "date-time", description: "Início em UTC" },
        durationMinutes: { type: "integer", minimum: 5, maximum: 600 },
        notes: { type: "string" },
      },
      required: ["startUtc", "durationMinutes"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    armar: (a) => ({
      handler: h(bookings.POST),
      method: "POST",
      path: "/api/v1/bookings",
      body: { kind: "block", ...solo(a, ["startUtc", "durationMinutes", "notes"]) },
    }),
  },
];

/**
 * Las listas de la API vienen completas; a un modelo le basta con un trozo.
 * `ultimos` se queda con la cola (mensajes: lo reciente está al final).
 */
function recortarLista(
  clave: string,
  max: number,
  filtro?: (item: unknown) => boolean,
  lado: "primeros" | "ultimos" = "primeros"
) {
  return (json: unknown) => {
    const obj = json as Record<string, unknown>;
    const lista = Array.isArray(obj?.[clave]) ? (obj[clave] as unknown[]) : null;
    if (!lista) return json;
    const filtrada = filtro ? lista.filter(filtro) : lista;
    const trozo = lado === "ultimos" ? filtrada.slice(-max) : filtrada.slice(0, max);
    return { ...obj, [clave]: trozo, total: filtrada.length, truncated: trozo.length < filtrada.length };
  };
}

/**
 * «Agent first»: después de `whoami`, primero las de configuración y al
 * final las operativas. El orden es el que ve el modelo en `tools/list`.
 */
export const HERRAMIENTAS: Herramienta[] = [OPERATIVAS[0]!, ...HERRAMIENTAS_CONFIGURACION, ...OPERATIVAS.slice(1)];

export function herramientaPorNombre(nombre: string) {
  return HERRAMIENTAS.find((t) => t.name === nombre);
}

/**
 * Qué herramientas puede usar una llave con estos scopes. Mandar mensajes al
 * cliente (`send`) queda FUERA del MCP a propósito: el MCP es primero para
 * configurar el agente («agent first»); quien quiera
 * mandar por máquina usa la API v1 con una llave que tenga `send`.
 */
export function permitidaPara(t: Herramienta, scopes: readonly string[]) {
  if (t.scope === "read") return true;
  if (t.scope === "configure") return scopes.includes("configure");
  return scopes.includes("operate");
}
