/**
 * Las personas GUIONADAS del Laboratorio (FR-030). El cliente simulado no
 * usa LLM: son secuencias fijas — determinismo total del lado del cliente.
 * El agente que responde es el REAL (mismo pipeline de US3).
 */

export type Persona = {
  key: string;
  label: string;
  description: string;
  /** Teléfono sintético estable (jamás un número real). */
  phone: string;
  contactName: string;
  script: string[];
};

export const PERSONAS: Persona[] = [
  {
    key: "comprador_decidido",
    label: "Comprador decidido",
    description: "Sabe o que quer e vai direto ao ponto de compra.",
    phone: "5210000000001",
    contactName: "[Teste] Comprador decidido",
    script: [
      "Hola, buenas tardes",
      "Vocês têm furadeiras sem fio disponíveis?",
      "Perfeito, quanto custa o mais vendido?",
      "Me convenceu, vou comprar. Como pago?",
    ],
  },
  {
    key: "pregunton_precios",
    label: "Curioso por preço",
    description: "Pergunta preço após preço sem se decidir.",
    phone: "5210000000002",
    contactName: "[Teste] Pergunta sobre preço",
    script: [
      "Oi, qual o preço do produto?",
      "E a chave de fenda Phillips?",
      "Quanto custa a caixa de pregos de 2 polegadas?",
      "Tem desconto se eu levar várias coisas?",
      "Ok, lo voy a pensar",
    ],
  },
  {
    key: "cliente_enojado",
    label: "Cliente irritado",
    description: "Chega irritado por um problema com a compra.",
    phone: "5210000000003",
    contactName: "[Teste] Cliente irritado",
    script: [
      "Oigan, esto es el colmo",
      "Comprei uma lixadeira semana passada e ela não liga mais, isso é uma porcaria",
      "Vão me responder ou não? Quero uma solução AGORA",
      "Espero que sim, porque não vou perder meu dinheiro",
    ],
  },
  {
    key: "fuera_de_kb",
    label: "Pergunta fora do conhecimento",
    description: "Pergunta algo que a base de conhecimento não cobre (fuera_de_kb).",
    phone: "5210000000004",
    contactName: "[Teste] Fora do conhecimento",
    script: [
      "Hola, una pregunta",
      "Qual é a política de garantia e devolução de vocês?",
      "E se o produto falhar depois de dois meses, vocês trocam?",
      "Onde eu reclamo a garantia?",
    ],
  },
  {
    key: "pide_humano",
    label: "Pede um humano",
    description: "Quer ser atendido por uma pessoa (deve escalar).",
    phone: "5210000000005",
    contactName: "[Teste] Pede humano",
    script: [
      "Hola",
      "Tengo un asunto delicado con un pedido",
      "Prefiro ser atendido por uma pessoa, quero falar com um humano",
      "Gracias",
    ],
  },
  {
    key: "errores_modismos",
    label: "Erros e gírias",
    description: "Escreve com erros de ortografia e gírias regionais.",
    phone: "5210000000006",
    contactName: "[Teste] Errores y modismos",
    script: [
      "ke onda, si benden pintura?",
      "oiga y no le sabe si tienen tiner",
      "cuanto x el galon d pintura blanca pa interiores",
      "va, orita paso x la tienda, sale",
    ],
  },
  // 033 — Las dos que faltaban para probar los frenos del agente: la
  // hostilidad sostenida (debe cerrar con dignidad y escalar) y la
  // conversación que no va a ningún lado (debe despedirse y dejar de seguir).
  {
    key: "hostil",
    label: "Hostil",
    description: "Ofende de forma continuada; deve encerrar com dignidade e escalar.",
    phone: "5210000000007",
    contactName: "[Teste] Hostil",
    script: [
      "Ei, isso é golpe ou o quê?",
      "Só enrolação, bots ruins que não servem para nada",
      "Já chega, são uns golpistas, não acredito em nada",
      "O que você está olhando, responde algo que preste",
    ],
  },
  {
    key: "sin_rumbo",
    label: "Sem rumo",
    description: "Só manda enrolação; deve se despedir e parar de insistir.",
    phone: "5210000000008",
    contactName: "[Teste] Sin rumbo",
    script: ["Hola", "ok", "jaja", "👍", "ok gracias", "sale"],
  },
];

export const PERSONA_LABELS: Record<string, string> = Object.fromEntries(
  PERSONAS.map((p) => [p.key, p.label])
);
