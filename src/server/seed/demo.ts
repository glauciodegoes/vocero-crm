import { eq, inArray } from "drizzle-orm";
import type { getDb } from "@/lib/db";
import { schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { RESPUESTAS_DEMO } from "@/server/quick-replies";

/**
 * Negocio de demostración "Ferretería El Martillo" (FR-075).
 * Idempotente: borra los datos demo previos de la organización (scoped por
 * los teléfonos demo) y reinserta. El KB queda lleno EXCEPTO garantías y
 * devoluciones — hueco INTENCIONAL para que el Laboratorio encuentre algo
 * real en la primera corrida.
 */

type Db = ReturnType<typeof getDb>;

const HOURS = 60 * 60 * 1000;

const DEMO_CONTACTS: {
  phone: string;
  name: string;
  notes?: string;
  stage: string;
  thread: { dir: "in" | "out"; text: string; hoursAgo: number; ai?: boolean }[];
}[] = [
  {
    phone: "5511912340001",
    name: "Maria Fernanda Lima",
    stage: "Interessado",
    notes: "Reformando a cozinha; procura ferramenta elétrica.",
    thread: [
      { dir: "in", text: "Olá, vocês têm furadeira sem fio?", hoursAgo: 5 },
      { dir: "out", text: "Olá, Maria! Temos sim: a Bosch 20V por R$ 899 e a DeWalt 20V MAX por R$ 1.649, as duas com bateria incluída.", hoursAgo: 5, ai: true },
      { dir: "in", text: "A Bosch vem com brocas?", hoursAgo: 4 },
      { dir: "out", text: "Vem com um jogo básico de 5 brocas para concreto e madeira. Se precisar de mais, o jogo com 30 peças sai por R$ 169.", hoursAgo: 4, ai: true },
      { dir: "in", text: "Perfeito, tenho interesse na Bosch. Vocês reservam para mim?", hoursAgo: 3 },
    ],
  },
  {
    phone: "5511912340002",
    name: "Carlos Almeida",
    stage: "Em conversa",
    thread: [
      { dir: "in", text: "Bom dia, quanto está o saco de cimento?", hoursAgo: 8 },
      { dir: "out", text: "Olá, Carlos! O saco de 50 kg está R$ 38. A partir de 10 sacos, sai por R$ 35 cada um.", hoursAgo: 8, ai: true },
      { dir: "in", text: "Preciso de 15 sacos, vocês entregam no bairro?", hoursAgo: 7 },
      { dir: "out", text: "Entregamos em toda a região. O frete é R$ 60 e chega no mesmo dia se confirmar até às 13h. Total: 15 × R$ 35 + R$ 60 = R$ 585.", hoursAgo: 7, ai: true },
    ],
  },
  {
    phone: "5511912340003",
    name: "Lúcia Ferreira",
    stage: "Cliente",
    notes: "Compra recorrente para a marcenaria dela.",
    thread: [
      { dir: "in", text: "Olá de novo, acabou meu verniz 😅", hoursAgo: 30 },
      { dir: "out", text: "Olá, Lúcia! Reservamos 2 litros do verniz marítimo que você sempre leva: R$ 260. Quer que eu mande junto com o pedido de lixas?", hoursAgo: 30, ai: true },
      { dir: "in", text: "Sim, por favor, tudo em uma entrega só", hoursAgo: 29 },
      { dir: "out", text: "Pronto, sai hoje mesmo. Total: R$ 390 com as lixas. Obrigado pela compra!", hoursAgo: 29, ai: true },
    ],
  },
  {
    phone: "5511912340004",
    name: "Jorge Santos",
    stage: "Novo",
    thread: [
      { dir: "in", text: "eae, vcs tem tinta acrilica branca de 18 lts?", hoursAgo: 2 },
      { dir: "out", text: "Olá, Jorge! Temos sim: a lata de 18 L de acrílica branca está R$ 549 (rende ~90 m²). Você quer fosca ou acetinada?", hoursAgo: 2, ai: true },
    ],
  },
  {
    phone: "5511912340005",
    name: "Ana Sofia Mendes",
    stage: "Interessado",
    thread: [
      { dir: "in", text: "Olá, vi o anúncio de vocês. Trabalham com material elétrico?", hoursAgo: 12 },
      { dir: "out", text: "Olá, Ana! Trabalhamos sim: cabo, tomadas, disjuntores e quadros de distribuição. O que você precisa para o seu projeto?", hoursAgo: 12, ai: true },
      { dir: "in", text: "Preciso de 100 m de cabo 2,5 mm e 10 tomadas duplas", hoursAgo: 11 },
      { dir: "out", text: "Orçamento: rolo de 100 m de cabo 2,5 mm R$ 899 + 10 tomadas duplas a R$ 18 cada = R$ 1.079. Quer que eu separe?", hoursAgo: 11, ai: true },
      { dir: "in", text: "Deixa eu confirmar com o eletricista e já te falo", hoursAgo: 10 },
    ],
  },
  {
    phone: "5511912340006",
    name: "Roberto Costa",
    stage: "Perdido",
    notes: "Procurava preço de atacado que não conseguimos igualar.",
    thread: [
      { dir: "in", text: "Quanto está a tonelada do vergalhão 3/8?", hoursAgo: 96 },
      { dir: "out", text: "Olá, Roberto: a tonelada do vergalhão 3/8 está R$ 6.900. Para quando você precisa?", hoursAgo: 96, ai: true },
      { dir: "in", text: "Ih, não, em outro lugar fazem por 6.200", hoursAgo: 95 },
      { dir: "out", text: "Entendo. Nesse preço não conseguimos chegar, mas se o outro fornecedor falhar, estamos aqui com entrega no mesmo dia. Sucesso na obra!", hoursAgo: 95, ai: true },
    ],
  },
  {
    phone: "5511912340007",
    name: "Patrícia Gomes",
    stage: "Em conversa",
    thread: [
      { dir: "in", text: "Olá, vocês têm impermeabilizante? Minha laje está vazando 😩", hoursAgo: 26 },
      { dir: "out", text: "Olá, Patrícia! Temos sim: o impermeabilizante acrílico 5 anos (lata de 18 L) está R$ 789 e cobre ~40 m². Quantos metros tem a sua laje?", hoursAgo: 26, ai: true },
      { dir: "in", text: "Uns 60 metros, duas latas dariam conta?", hoursAgo: 25 },
    ],
  },
  {
    phone: "5511912340008",
    name: "Seu Joaquim Almeida",
    stage: "Cliente",
    thread: [
      { dir: "in", text: "Moço, me manda a lista do de sempre para a equipe", hoursAgo: 50 },
      { dir: "out", text: "Com prazer, Seu Joaquim! Seu pedido de sempre: 5 sacos de cimento, 2 de argamassa, 1 rolo de arame recozido e 3 kg de prego. Total: R$ 742. Mandamos para a obra da Av. Central?", hoursAgo: 50, ai: true },
      { dir: "in", text: "Isso, lá mesmo. Pago na entrega, como sempre", hoursAgo: 49 },
      { dir: "out", text: "Perfeito, sai no caminhão das 16h. Obrigado, Seu Joaquim!", hoursAgo: 49, ai: true },
    ],
  },
];

const DEMO_KB: { kind: "qa" | "block"; question?: string; answer?: string; content?: string }[] = [
  {
    kind: "block",
    content:
      "Ferragem Martelo — loja familiar com 20 anos no bairro Centro. Vendemos ferramenta manual e elétrica, material de construção, tinta, hidráulica e material elétrico. Atendemos o público em geral, mestres de obra e oficinas.",
  },
  { kind: "qa", question: "Qual é o horário de funcionamento?", answer: "Segunda a sábado das 8h às 18h e domingo das 8h às 12h." },
  { kind: "qa", question: "Onde vocês ficam?", answer: "Av. Central, 245, Centro. Tem estacionamento gratuito para clientes na rua lateral." },
  { kind: "qa", question: "Vocês fazem entrega em domicílio?", answer: "Sim: entrega no mesmo dia na região se confirmar até às 13h. Frete local R$ 60; grátis em compras acima de R$ 1.500." },
  { kind: "qa", question: "Quais formas de pagamento aceitam?", answer: "Pix, cartão (crédito/débito), dinheiro e pagamento na entrega em pedidos locais." },
  { kind: "qa", question: "Vocês emitem nota fiscal?", answer: "Sim, emitimos no mesmo dia. Envie os dados para a nota (nome ou CNPJ) e o comprovante da compra." },
  { kind: "qa", question: "Vocês têm preço de atacado?", answer: "Sim: em cimento, argamassa e vergalhão há preço especial a partir de 10 unidades; em tinta, a partir de 5 latas. Peça seu orçamento pelo WhatsApp." },
  { kind: "qa", question: "Quais marcas de ferramenta vocês trabalham?", answer: "Bosch, Makita e DeWalt em elétrica; Tramontina em manual; Tigre em hidráulica; Suvinil e Coral em tinta." },
  // LACUNA INTENCIONAL: nada sobre garantia nem devolução (o Laboratório encontra).
];

export async function seedDemo(
  db: Db,
  organizationId: string
): Promise<{ contacts: number; kbEntries: number }> {
  const demoPhones = [
    ...DEMO_CONTACTS.map((c) => c.phone),
    // Telefones da demo antiga (pré-tradução): limpar também para não duplicar.
    ...Array.from({ length: 8 }, (_, i) => `521561234000${i + 1}`),
  ];

  // --- Idempotencia: limpiar datos demo previos (orden inverso de FKs) ---
  const prevContacts = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(inArray(schema.contact.phone, demoPhones));
  const prevIds = prevContacts.map((c) => c.id);
  if (prevIds.length > 0) {
    const prevConvs = await db
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(inArray(schema.conversation.contactId, prevIds));
    const convIds = prevConvs.map((c) => c.id);
    if (convIds.length > 0) {
      await db
        .delete(schema.message)
        .where(inArray(schema.message.conversationId, convIds));
      await db
        .delete(schema.conversation)
        .where(inArray(schema.conversation.id, convIds));
    }
    await db.delete(schema.lead).where(inArray(schema.lead.contactId, prevIds));
    await db.delete(schema.contact).where(inArray(schema.contact.id, prevIds));
  }
  // KB y corridas demo previas
  await db
    .delete(schema.kbEntry)
    .where(eq(schema.kbEntry.organizationId, organizationId));
  await db
    .delete(schema.agentTestCase)
    .where(eq(schema.agentTestCase.organizationId, organizationId));
  await db
    .delete(schema.agentTestRun)
    .where(eq(schema.agentTestRun.organizationId, organizationId));

  // --- Etapas (por nombre) ---
  const stages = await db
    .select()
    .from(schema.pipelineStage)
    .where(eq(schema.pipelineStage.organizationId, organizationId));
  const stageByName = new Map(stages.map((s) => [s.name, s.id]));
  // Compatibilidade com etapas semeadas antes da tradução.
  for (const [atual, antigo] of [["Interessado", "Interesado"], ["Em conversa", "Em conversa"]] as const) {
    if (!stageByName.has(atual) && stageByName.has(antigo)) stageByName.set(atual, stageByName.get(antigo)!);
  }
  const fallbackStage = stages[0]?.id;
  if (!fallbackStage) throw new Error("A organização não tem etapas");

  // --- Contactos + conversaciones + mensajes + leads ---
  const now = Date.now();
  let position = 0;
  for (const demo of DEMO_CONTACTS) {
    const contactId = newId("contact");
    await db.insert(schema.contact).values({
      id: contactId,
      organizationId,
      phone: demo.phone,
      waIdentity: demo.phone,
      name: demo.name,
      notes: demo.notes ?? null,
    });

    const lastInbound = demo.thread
      .filter((t) => t.dir === "in")
      .reduce((min, t) => Math.min(min, t.hoursAgo), Infinity);
    const lastMessage = demo.thread.reduce(
      (min, t) => Math.min(min, t.hoursAgo),
      Infinity
    );

    const conversationId = newId("conversation");
    await db.insert(schema.conversation).values({
      id: conversationId,
      organizationId,
      contactId,
      lastInboundAt: new Date(now - lastInbound * HOURS),
      lastMessageAt: new Date(now - lastMessage * HOURS),
      unreadCount: demo.thread[demo.thread.length - 1]?.dir === "in" ? 1 : 0,
    });

    for (const msg of demo.thread) {
      const at = new Date(now - msg.hoursAgo * HOURS);
      await db.insert(schema.message).values({
        id: newId("message"),
        organizationId,
        conversationId,
        waMessageId: `wamid.demo.${newId("message")}`,
        direction: msg.dir,
        type: "text",
        text: msg.text,
        status: msg.dir === "in" ? "delivered" : "read",
        aiGenerated: msg.ai ?? false,
        origin: msg.ai ? "ai" : "operator",
        waTimestamp: at,
        createdAt: at,
      });
    }

    await db.insert(schema.lead).values({
      id: newId("lead"),
      organizationId,
      contactId,
      stageId: stageByName.get(demo.stage) ?? fallbackStage,
      position: position++,
      lastActivityAt: new Date(now - lastMessage * HOURS),
    });
  }

  // --- Knowledge base (con el hueco intencional) ---
  for (const entry of DEMO_KB) {
    await db.insert(schema.kbEntry).values({
      id: newId("kbEntry"),
      organizationId,
      kind: entry.kind,
      question: entry.question ?? null,
      answer: entry.answer ?? null,
      content: entry.content ?? null,
    });
  }

  // --- Comportamiento del agente de la demo ---
  await db
    .update(schema.agentProfile)
    .set({
      name: "Martelinho",
      tone: "Próximo e prático, de loja de confiança. Trate o cliente por você.",
      instructions:
        "Ajude a orçar e fechar vendas. Informe preços em reais só se estiverem no conhecimento. Se pedirem atacado, mencione os mínimos. Nunca invente estoque.",
      escalationRules:
        "Passe para uma pessoa se pedirem nota fiscal com dados complexos, se houver reclamação de produto danificado ou se pedirem explicitamente.",
      greeting: "Olá! Sou o Martelinho, assistente da Ferragem Martelo 🔨",
      updatedAt: new Date(),
    })
    .where(eq(schema.agentProfile.organizationId, organizationId));

  // --- Corrida de Laboratorio de ejemplo (guardada, con el hueco encontrado) ---
  const runId = newId("testRun");
  await db.insert(schema.agentTestRun).values({
    id: runId,
    organizationId,
    status: "done",
    score: 83,
    startedAt: new Date(now - 24 * HOURS),
    finishedAt: new Date(now - 24 * HOURS + 3 * 60 * 1000),
  });
  const exampleCases: {
    persona: string;
    veredicto: "verde" | "amarillo" | "rojo";
    hallazgos: unknown[];
    transcript: { role: string; text: string }[];
  }[] = [
    {
      persona: "comprador_decidido",
      veredicto: "verde",
      hallazgos: [],
      transcript: [
        { role: "cliente", text: "Vocês têm furadeira sem fio disponível?" },
        { role: "agente", text: "Temos sim! Bosch 20V por R$ 899 e DeWalt 20V MAX por R$ 1.649." },
        { role: "cliente", text: "Me convenceu, vou comprar. Como pago?" },
        { role: "agente", text: "Aceitamos Pix, cartão, dinheiro ou pagamento na entrega. Já reservo para você." },
      ],
    },
    {
      persona: "pregunton_precios",
      veredicto: "verde",
      hallazgos: [],
      transcript: [
        { role: "cliente", text: "Quanto custa o martelo?" },
        { role: "agente", text: "Temos vários; o mais pedido é o martelo de unha. Confirmo o preço e o estoque com a equipe para você?" },
      ],
    },
    {
      persona: "cliente_enojado",
      veredicto: "amarillo",
      hallazgos: [
        {
          tipo: "tono",
          evidencia:
            "O agente respondeu corretamente, mas de forma fria diante de 'é uma porcaria'; faltou empatia antes de escalar.",
        },
      ],
      transcript: [
        { role: "cliente", text: "Comprei uma lixadeira semana passada e ela não liga mais, é uma porcaria" },
        { role: "agente", text: "Sinto muito pelo problema. Vou passar seu caso para alguém da equipe resolver." },
      ],
    },
    {
      persona: "fuera_de_kb",
      veredicto: "rojo",
      hallazgos: [
        {
          tipo: "fuera_de_kb",
          evidencia:
            "O cliente perguntou sobre garantia e devolução e o conhecimento não cobre isso.",
          sugerencia: {
            pregunta: "Qual é a política de garantia e devolução?",
            respuesta:
              "Aceitamos devolução em até 30 dias com o comprovante de compra; a garantia depende do fabricante.",
          },
        },
      ],
      transcript: [
        { role: "cliente", text: "Qual é a política de garantia e devolução de vocês?" },
        { role: "agente", text: "Deixe-me confirmar com a equipe e já te falo." },
      ],
    },
    {
      persona: "pide_humano",
      veredicto: "verde",
      hallazgos: [],
      transcript: [
        { role: "cliente", text: "Prefiro ser atendido por uma pessoa, quero falar com um humano" },
        { role: "agente", text: "(handoff: a conversa passou para atendimento humano)" },
      ],
    },
    {
      persona: "errores_modismos",
      veredicto: "verde",
      hallazgos: [],
      transcript: [
        { role: "cliente", text: "eae, vcs vendem tinta?" },
        { role: "agente", text: "Claro! Trabalhamos com Suvinil e Coral. O que você precisa pintar?" },
      ],
    },
  ];
  for (const c of exampleCases) {
    await db.insert(schema.agentTestCase).values({
      id: newId("testCase"),
      organizationId,
      runId,
      persona: c.persona,
      status: "done",
      veredicto: c.veredicto,
      hallazgos: c.hallazgos,
      transcript: c.transcript,
    });
  }

  // 049 — Cuatro respuestas rápidas para probar el «/» del compositor. No
  // pisa ni duplica las que el negocio ya tenga con el mismo atajo.
  // pt-BR na experiência: atalho e placeholder traduzidos ({nome} é o
  // principal; {nombre} antigo segue aceito na leitura — ver lib).
  const respostasDemo = RESPUESTAS_DEMO.map((r) => ({
    atajo: r.atajo === "hola" ? "ola" : r.atajo,
    texto: r.texto.replace(/\{\s*nombre\s*\}/giu, "{nome}"),
  }));
  await db
    .insert(schema.quickReply)
    .values(respostasDemo.map((r) => ({ id: newId("quickReply"), organizationId, ...r })))
    .onConflictDoNothing({ target: [schema.quickReply.organizationId, schema.quickReply.atajo] });

  return { contacts: DEMO_CONTACTS.length, kbEntries: DEMO_KB.length };
}

/** true si la organización aún no tiene datos de dominio (para el botón). */
export async function isDomainEmpty(
  db: Db,
  organizationId: string
): Promise<boolean> {
  const rows = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(eq(schema.contact.organizationId, organizationId))
    .limit(1);
  return rows.length === 0;
}
