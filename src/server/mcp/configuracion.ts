/**
 * 069 — Herramientas MCP de CONFIGURACIÓN.
 *
 * Son el corazón de «Vocero agent first»: el dueño le pide a Claude «quiero
 * que mi agente agende así» y Claude lo configura con estas herramientas.
 * Igual que las operativas, cada una es una llamada a una ruta de la API v1
 * con la misma credencial: permisos, aislamiento y límites salen de ahí, no
 * de aquí.
 *
 * Todas exigen el permiso `configure` (Ajustes → API → «Configurar el
 * agente»), que a su vez exige que quien la creó sea dueño o administrador.
 *
 * Diferencias con Vocero Cloud: la raíz no guarda versiones de la
 * configuración ni recordatorios de citas, y el cerebro (Nea u otro) se
 * conecta en el despliegue (`BRAIN_DISPATCH_URL`), así que aquí solo se lee.
 */
import * as profile from "@/app/api/v1/agent/profile/route";
import * as preset from "@/app/api/v1/agent/preset/route";
import * as readiness from "@/app/api/v1/agent/readiness/route";
import * as simulate from "@/app/api/v1/agent/simulate/route";
import * as knowledge from "@/app/api/v1/knowledge/route";
import * as knowledgeEntry from "@/app/api/v1/knowledge/[id]/route";
import * as knowledgeSize from "@/app/api/v1/knowledge/size/route";
import * as calendarSettings from "@/app/api/v1/calendar/settings/route";
import * as availability from "@/app/api/v1/calendar/availability/route";
import * as stages from "@/app/api/v1/pipeline/stages/route";
import * as stage from "@/app/api/v1/pipeline/stages/[id]/route";
import * as quickReplies from "@/app/api/v1/quick-replies/route";
import * as quickReply from "@/app/api/v1/quick-replies/[id]/route";
import * as brain from "@/app/api/v1/brain/route";
import * as ai from "@/app/api/v1/ai/route";
import { CLAVES_HERRAMIENTA, ROLES } from "@/lib/agent-roles";
import type { Herramienta, Llamada } from "./herramientas";

type Args = Record<string, unknown>;
const h = (fn: unknown) => fn as Llamada["handler"];
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
function solo(args: Args, claves: string[]) {
  const out: Args = {};
  for (const k of claves) if (k in args && args[k] !== undefined) out[k] = args[k];
  return out;
}
const idDe = (que: string) => ({ type: "string", description: `Id de ${que}` });
const lectura = { readOnlyHint: true, openWorldHint: false } as const;
const cambio = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const alta = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const borra = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;
const sinArgs = { type: "object" as const, properties: {}, additionalProperties: false };

/** De `readiness` el modelo necesita qué falta y cómo se resuelve. */
function resumenListo(json: unknown) {
  const r = json as {
    enabled?: boolean;
    steps?: { key: string; label: string; status: string }[];
    pendientes?: { key: string }[];
  };
  const pendientes = r.pendientes ?? [];
  return {
    agenteEncendido: r.enabled ?? false,
    // «Tu agente» (el cerebro) es opcional: sin él Vocero es una bandeja manual.
    listoParaContestar: pendientes.length === 0,
    pendientes,
    pasos: (r.steps ?? []).map((s) => ({ key: s.key, label: s.label, status: s.status })),
  };
}

export const HERRAMIENTAS_CONFIGURACION: Herramienta[] = [
  {
    name: "get_setup_status",
    title: "O que falta para o agente?",
    description:
      "Comece aqui. Diz se o agente do negócio está pronto para responder e, para cada coisa que falta (instruções, provedor de IA, WhatsApp, o agente conectado, agenda…), uma explicação, os LINKS exatos onde se resolve (a página do provedor e a tela deste CRM) e, se der, a rota da API que resolve. Passe esses links ao usuário exatamente como estão; não invente outros.",
    scope: "configure",
    inputSchema: sinArgs,
    annotations: lectura,
    armar: () => ({ handler: h(readiness.GET), method: "GET", path: "/api/v1/agent/readiness", recortar: resumenListo }),
  },
  {
    name: "get_agent_config",
    title: "Ver a configuração do agente",
    description:
      "Nome, tom, instruções, regras de escalonamento, saudação, papel, ferramentas ativas, se está ligado e após quantas horas sem a equipe a IA volta sozinha a uma conversa pausada (reactivateAfterHours; null = nunca). Também diz se a IA do negócio está pronta (aiConfigured, aiMensaje) e se a agenda existe nesta instância (agendaEnabled).",
    scope: "configure",
    inputSchema: sinArgs,
    annotations: lectura,
    armar: () => ({ handler: h(profile.GET), method: "GET", path: "/api/v1/agent/profile" }),
  },
  {
    name: "update_agent_config",
    title: "Alterar a configuração do agente",
    description:
      "Altere só os campos que enviar. Os dados do negócio (serviços, preços, horários, perguntas frequentes) vão no conhecimento (add_knowledge), não nas instruções. Antes de alterar instruções longas, leia a configuração atual: aqui não há histórico para desfazer. Para ligar o agente (enabled: true), verifique antes get_setup_status e peça o aval do dono: sem um agente conectado e saudável, retorna sin_cerebro.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 60, description: "Nome com que o agente se apresenta" },
        tone: { type: ["string", "null"], maxLength: 500, description: "Como ele escreve: você ou senhor(a), tamanho das mensagens, emojis" },
        instructions: {
          type: ["string", "null"],
          maxLength: 8000,
          description: "O trabalho dele: quem ele atende, qual objetivo tem (ex.: agendar), os passos da conversa e o que não deve fazer",
        },
        escalationRules: { type: ["string", "null"], maxLength: 4000, description: "Quando passar a conversa para uma pessoa" },
        greeting: { type: ["string", "null"], maxLength: 1000, description: "Saudação da primeira mensagem" },
        tools: {
          type: "array",
          items: { type: "string", enum: [...CLAVES_HERRAMIENTA] },
          description:
            "O que o agente pode fazer: ficha (salvar dados do cliente), etapa (mover no funil), agendar, reprogramar, saída (despedir quem não qualifica), escalar (sempre vai). Envie a lista completa.",
        },
        enabled: { type: "boolean", description: "Ligar (true) ou desligar (false) o agente" },
        reactivateAfterHours: {
          type: ["integer", "null"],
          minimum: 1,
          maximum: 720,
          description:
            "Quando a IA volta sozinha a uma conversa pausada (porque alguém da equipe respondeu ou o agente a passou para uma pessoa): quando o cliente escreve e a equipe está há essas horas sem escrever para ele. null = nunca, só reativa manualmente. Nunca volta após hostilidade nem com uma pausa manual com data vigente.",
        },
      },
      additionalProperties: false,
    },
    annotations: cambio,
    armar: (a) => ({
      handler: h(profile.PUT),
      method: "PUT",
      path: "/api/v1/agent/profile",
      body: solo(a, ["name", "tone", "instructions", "escalationRules", "greeting", "tools", "enabled", "reactivateAfterHours"]),
    }),
  },
  {
    name: "load_role",
    title: "Carregar um papel de agente",
    description: `Carrega um papel completo como ponto de partida: SUBSTITUI as instruções e as regras de escalonamento e deixa as ferramentas dele. Confirme com o dono antes. Papéis: ${Object.values(
      ROLES
    )
      .map((r) => `${r.clave} (${r.descripcion})`)
      .join("; ")}.`,
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: { role: { type: "string", enum: Object.keys(ROLES) } },
      required: ["role"],
      additionalProperties: false,
    },
    annotations: { ...cambio, destructiveHint: true },
    armar: (a) => ({ handler: h(preset.POST), method: "POST", path: "/api/v1/agent/preset", body: { role: a.role } }),
  },
  {
    name: "simulate_conversation",
    title: "Testar o agente sem WhatsApp",
    description:
      "Escreve para o agente como se você fosse um cliente e devolve o que ele responderia, com a configuração real dele e o cérebro que realmente responde. Nada é enviado pelo WhatsApp, a conversa de teste é excluída ao terminar e os agendamentos são de teste; sim, gasta saldo do provedor de IA do negócio. Até 3 mensagens por chamada (cada uma leva de 5 a 30 s): para conversas mais longas, encadeie chamadas passando a conversa anterior em history. Cada turno traz replies (o que ele respondeu), actions (passagem para uma pessoa, mudança de etapa, agendamento) e error se o agente não respondeu. Funciona com o agente desligado. Siga o prompt probar_agente.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        turns: {
          type: "array",
          minItems: 1,
          maxItems: 3,
          items: { type: "string", maxLength: 2000 },
          description: 'O que o cliente escreve, uma mensagem por turno, em ordem. Ex.: ["Oi, vocês têm horários amanhã?", "sim, às 10"]',
        },
        history: {
          type: "array",
          maxItems: 40,
          items: {
            type: "object",
            properties: { role: { type: "string", enum: ["customer", "agent"] }, text: { type: "string", maxLength: 2000 } },
            required: ["role", "text"],
            additionalProperties: false,
          },
          description: "A conversa anterior, se houver (cliente = customer, agente = agent).",
        },
        contactName: { type: "string", maxLength: 80, description: "Nome do cliente de teste (opcional)." },
      },
      required: ["turns"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    armar: (a) => ({
      handler: h(simulate.POST),
      method: "POST",
      path: "/api/v1/agent/simulate",
      body: solo(a, ["turns", "history", "contactName"]),
    }),
  },
  {
    name: "list_knowledge",
    title: "Ver o conhecimento",
    description:
      "O que o agente sabe do negócio: perguntas e respostas (kind qa) e blocos de texto (kind block). É a única coisa que ele pode afirmar como dado: o que não estiver aqui, ele não deve inventar.",
    scope: "configure",
    inputSchema: sinArgs,
    annotations: lectura,
    armar: () => ({ handler: h(knowledge.GET), method: "GET", path: "/api/v1/knowledge" }),
  },
  {
    name: "get_knowledge_size",
    title: "Tamanho do conhecimento",
    description: "Caracteres usados do conhecimento e a partir de quantos convém cortar (tudo vai no contexto do agente). Verifique antes de adicionar textos longos.",
    scope: "configure",
    inputSchema: sinArgs,
    annotations: lectura,
    armar: () => ({ handler: h(knowledgeSize.GET), method: "GET", path: "/api/v1/knowledge/size" }),
  },
  {
    name: "add_knowledge",
    title: "Adicionar ao conhecimento",
    description:
      "Adiciona uma pergunta com a resposta (kind qa) ou um bloco de texto (kind block: serviços, preços, horários, políticas). Só dados que o dono deu ou confirmou: nunca invente.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["qa", "block"] },
        question: { type: "string", maxLength: 500, description: "Só com kind qa" },
        answer: { type: "string", maxLength: 4000, description: "Só com kind qa" },
        content: { type: "string", maxLength: 8000, description: "Só com kind block" },
      },
      required: ["kind"],
      additionalProperties: false,
    },
    annotations: alta,
    armar: (a) => ({
      handler: h(knowledge.POST),
      method: "POST",
      path: "/api/v1/knowledge",
      body: a.kind === "qa" ? solo(a, ["kind", "question", "answer"]) : solo(a, ["kind", "content"]),
    }),
  },
  {
    name: "update_knowledge",
    title: "Editar o conhecimento",
    description: "Edita uma entrada: question/answer em uma qa, content em um block.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        entryId: idDe("a entrada (list_knowledge)"),
        question: { type: "string", maxLength: 500 },
        answer: { type: "string", maxLength: 4000 },
        content: { type: "string", maxLength: 8000 },
      },
      required: ["entryId"],
      additionalProperties: false,
    },
    annotations: cambio,
    armar: (a) => ({
      handler: h(knowledgeEntry.PATCH),
      method: "PATCH",
      path: "/api/v1/knowledge/{id}",
      params: { id: String(a.entryId) },
      body: solo(a, ["question", "answer", "content"]),
    }),
  },
  {
    name: "delete_knowledge",
    title: "Excluir do conhecimento",
    description: "Exclui uma entrada do conhecimento. Não há lixeira: confirme com o dono antes.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: { entryId: idDe("a entrada (list_knowledge)") },
      required: ["entryId"],
      additionalProperties: false,
    },
    annotations: borra,
    armar: (a) => ({
      handler: h(knowledgeEntry.DELETE),
      method: "DELETE",
      path: "/api/v1/knowledge/{id}",
      params: { id: String(a.entryId) },
    }),
  },
  {
    name: "get_calendar_settings",
    title: "Ver a agenda",
    description:
      "Horário semanal, duração dos agendamentos, margem, antecedência, fuso horário e como a reunião é entregue (conector e link). Se a agenda não estiver ligada nesta instância (AGENDA=on na implantação), responde 404.",
    scope: "configure",
    inputSchema: sinArgs,
    annotations: lectura,
    armar: () => ({ handler: h(calendarSettings.GET), method: "GET", path: "/api/v1/calendar/settings" }),
  },
  {
    name: "update_calendar_settings",
    title: "Alterar a agenda",
    description:
      "Altere só o que enviar. Depois verifique com check_availability se os horários que o agente ofereceria são os que o dono quer. Conectar Zoom ou Google Calendar pede credenciais: isso é feito em Configurações → Agenda.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        weeklyHours: {
          type: "object",
          description:
            'Por dia da semana (mon, tue, wed, thu, fri, sat, sun), lista de { start, end } em hora local "HH:MM"; um dia sem intervalos é um dia fechado',
        },
        slotMinutes: { type: "number", description: "Duração de cada agendamento em minutos" },
        bufferMinutes: { type: "number", description: "Margem entre agendamentos em minutos" },
        minNoticeHours: { type: "number", description: "Horas de antecedência mínima" },
        maxDaysAhead: { type: "number", description: "Até quantos dias à frente é possível agendar" },
        timezone: { type: "string", description: "Fuso IANA, ex.: America/Sao_Paulo" },
        connector: { type: "string", description: "Como a reunião é entregue (ex.: enlace-fijo); veja get_calendar_settings" },
        meetingLink: { type: ["string", "null"], description: "Link fixo de reunião (com o conector enlace-fijo)" },
      },
      additionalProperties: false,
    },
    annotations: cambio,
    armar: (a) => ({
      handler: h(calendarSettings.PUT),
      method: "PUT",
      path: "/api/v1/calendar/settings",
      body: solo(a, ["weeklyHours", "slotMinutes", "bufferMinutes", "minNoticeHours", "maxDaysAhead", "timezone", "connector", "meetingLink"]),
    }),
  },
  {
    name: "check_availability",
    title: "Ver os horários disponíveis",
    description:
      "Os horários que o agente ofereceria, para conferir se a agenda ficou como se queria. Datas AAAA-MM-DD; sem datas, os próximos dias.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        to: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      },
      additionalProperties: false,
    },
    annotations: lectura,
    armar: (a) => ({
      handler: h(availability.GET),
      method: "GET",
      path: "/api/v1/calendar/availability",
      query: { from: str(a.from), to: str(a.to) },
    }),
  },
  {
    name: "create_pipeline_stage",
    title: "Criar uma etapa do funil",
    description: "Adiciona uma etapa ao funil (veja list_pipeline_stages). Para ordená-la, use update_pipeline_stage com position.",
    scope: "configure",
    inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 60 } }, required: ["name"], additionalProperties: false },
    annotations: alta,
    armar: (a) => ({ handler: h(stages.POST), method: "POST", path: "/api/v1/pipeline/stages", body: { name: a.name } }),
  },
  {
    name: "update_pipeline_stage",
    title: "Renomear ou ordenar uma etapa",
    description: "Altera o nome ou a posição (0 = primeira) de uma etapa.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        stageId: idDe("a etapa (list_pipeline_stages)"),
        name: { type: "string", maxLength: 60 },
        position: { type: "integer", minimum: 0 },
      },
      required: ["stageId"],
      additionalProperties: false,
    },
    annotations: cambio,
    armar: (a) => ({
      handler: h(stage.PATCH),
      method: "PATCH",
      path: "/api/v1/pipeline/stages/{id}",
      params: { id: String(a.stageId) },
      body: solo(a, ["name", "position"]),
    }),
  },
  {
    name: "delete_pipeline_stage",
    title: "Excluir uma etapa",
    description:
      "Exclui uma etapa. Se ela tiver cartões, indique moveToStageId para movê-los antes. Confirme com o usuário antes de excluir.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        stageId: idDe("a etapa a excluir"),
        moveToStageId: idDe("a etapa para a qual os cartões dela são movidos"),
      },
      required: ["stageId"],
      additionalProperties: false,
    },
    annotations: borra,
    armar: (a) => ({
      handler: h(stage.DELETE),
      method: "DELETE",
      path: "/api/v1/pipeline/stages/{id}",
      params: { id: String(a.stageId) },
      query: { moveTo: str(a.moveToStageId) },
    }),
  },
  {
    name: "list_quick_replies",
    title: "Ver as respostas rápidas",
    description: "Os textos que a equipe insere com /atalho na Caixa de entrada.",
    scope: "configure",
    inputSchema: sinArgs,
    annotations: lectura,
    armar: () => ({ handler: h(quickReplies.GET), method: "GET", path: "/api/v1/quick-replies" }),
  },
  {
    name: "create_quick_reply",
    title: "Criar uma resposta rápida",
    description: "Um atalho (1 a 32 letras, números, - ou _) e o texto dele.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: { atajo: { type: "string", maxLength: 32 }, texto: { type: "string", maxLength: 4000 } },
      required: ["atajo", "texto"],
      additionalProperties: false,
    },
    annotations: alta,
    armar: (a) => ({ handler: h(quickReplies.POST), method: "POST", path: "/api/v1/quick-replies", body: solo(a, ["atajo", "texto"]) }),
  },
  {
    name: "update_quick_reply",
    title: "Editar uma resposta rápida",
    description: "Altera o atalho e o texto (os dois vão sempre).",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        quickReplyId: idDe("a resposta rápida (list_quick_replies)"),
        atajo: { type: "string", maxLength: 32 },
        texto: { type: "string", maxLength: 4000 },
      },
      required: ["quickReplyId", "atajo", "texto"],
      additionalProperties: false,
    },
    annotations: cambio,
    armar: (a) => ({
      handler: h(quickReply.PATCH),
      method: "PATCH",
      path: "/api/v1/quick-replies/{id}",
      params: { id: String(a.quickReplyId) },
      body: solo(a, ["atajo", "texto"]),
    }),
  },
  {
    name: "delete_quick_reply",
    title: "Excluir uma resposta rápida",
    description: "Exclui uma resposta rápida.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: { quickReplyId: idDe("a resposta rápida") },
      required: ["quickReplyId"],
      additionalProperties: false,
    },
    annotations: borra,
    armar: (a) => ({
      handler: h(quickReply.DELETE),
      method: "DELETE",
      path: "/api/v1/quick-replies/{id}",
      params: { id: String(a.quickReplyId) },
    }),
  },
  {
    name: "get_brain",
    title: "Quem responde?",
    description:
      "O agente (cérebro) conectado a este CRM, se ele responde e por que não, se não responder (sin_cerebro, apagado…). O agente é conectado na implantação (BRAIN_DISPATCH_URL + BOT_API_KEY), não daqui: se faltar, passe ao usuário o link de get_setup_status.",
    scope: "configure",
    inputSchema: sinArgs,
    annotations: lectura,
    armar: () => ({ handler: h(brain.GET), method: "GET", path: "/api/v1/brain" }),
  },
  {
    name: "get_ai_status",
    title: "Estado do provedor de IA",
    description:
      "Provedor (OpenRouter ou outro compatível com OpenAI), modelo, se há chave salva (só os últimos 4) e se funciona. A chave nunca pode ser lida.",
    scope: "configure",
    inputSchema: sinArgs,
    annotations: lectura,
    armar: () => ({ handler: h(ai.GET), method: "GET", path: "/api/v1/ai" }),
  },
  {
    name: "save_ai_key",
    title: "Salvar a chave do provedor de IA",
    description:
      "Salva a chave do provedor de IA do negócio (criptografada) e o modelo. Peça ao usuário para criá-la em https://openrouter.ai/settings/keys e colá-la para você; nunca a repita no chat. Sem token, só altera provedor ou modelo.",
    scope: "configure",
    inputSchema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["openrouter", "openai_compatible"], description: "openrouter, salvo se o dono usar outro" },
        model: { type: "string", maxLength: 200, description: "ex.: anthropic/claude-sonnet-4.5 (veja get_ai_status)" },
        token: { type: "string", maxLength: 4096, description: "A chave (sk-or-…)" },
        baseUrl: { type: "string", description: "Só com openai_compatible" },
      },
      required: ["provider", "model"],
      additionalProperties: false,
    },
    annotations: cambio,
    armar: (a) => ({ handler: h(ai.PUT), method: "PUT", path: "/api/v1/ai", body: solo(a, ["provider", "model", "token", "baseUrl"]) }),
  },
];
