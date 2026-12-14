/**
 * 034 — Roles como datos.
 *
 * Un rol es lo que hace el agente: instrucciones, herramientas encendidas y
 * las personas con que el Laboratorio lo prueba. El runtime es uno y vive en
 * el cerebro; lo que cambia de un negocio a otro vive aquí y en el perfil, y
 * viaja por `GET /api/bot/profile`. Encender o apagar una herramienta es
 * editar el perfil, sin redesplegar nada.
 *
 * Puro y sin dependencias del servidor: lo usan la API, la pantalla Agente y
 * el Laboratorio.
 */

export type ClaveHerramienta =
  | "ficha"
  | "etapa"
  | "agendar"
  | "reprogramar"
  | "salida"
  | "escalar";

export type Herramienta = {
  clave: ClaveHerramienta;
  etiqueta: string;
  descripcion: string;
  /** Solo existe con la bandera `AGENDA` encendida. */
  agenda?: true;
  /** Red de seguridad: no se apaga (spec 034, D2). */
  fija?: true;
};

/** El catálogo. Las claves son contrato con el cerebro: no se renombran. */
export const HERRAMIENTAS: readonly Herramienta[] = [
  {
    clave: "ficha",
    etiqueta: "Preencher a ficha",
    descripcion:
      "Registra o que aprende sobre o cliente na ficha do CRM.",
  },
  {
    // 038 — Solo hacia adelante y entre etapas abiertas: ganar o perder un
    // trato lo decide una persona.
    clave: "etapa",
    etiqueta: "Mudar de etapa",
    descripcion:
      "agente.papel_etapa_desc",
  },
  {
    clave: "agendar",
    etiqueta: "Agendar reuniões",
    descripcion: "Oferece horários reais da agenda e reserva o que o cliente escolher.",
    agenda: true,
  },
  {
    clave: "reprogramar",
    etiqueta: "Reagendar reuniões",
    descripcion: "Move uma reunião já reservada para outro horário oferecido.",
    agenda: true,
  },
  {
    clave: "salida",
    etiqueta: "Encerramento cordial",
    descripcion: "Encerra com cordialidade quem não se qualifica, com recursos se houver.",
  },
  {
    clave: "escalar",
    etiqueta: "Passar para uma pessoa",
    descripcion:
      "Quando o cliente pede, diante de hostilidade ou do que não sabe. Sempre ligada.",
    fija: true,
  },
];

export const CLAVES_HERRAMIENTA: readonly ClaveHerramienta[] = HERRAMIENTAS.map(
  (h) => h.clave
);

export function esClaveHerramienta(valor: unknown): valor is ClaveHerramienta {
  return typeof valor === "string" && (CLAVES_HERRAMIENTA as string[]).includes(valor);
}

/**
 * Las herramientas encendidas de un perfil: `null` = todas (lo que tiene una
 * instalación que actualiza). `escalar` siempre va, y en el orden del
 * catálogo. Lo que no es del catálogo se ignora.
 */
export function herramientasEfectivas(
  tools: readonly string[] | null | undefined
): ClaveHerramienta[] {
  if (!tools) return [...CLAVES_HERRAMIENTA];
  const encendidas = new Set(tools.filter(esClaveHerramienta));
  return HERRAMIENTAS.filter((h) => h.fija || encendidas.has(h.clave)).map((h) => h.clave);
}

export type ClaveRol = "calificador";

export type Rol = {
  clave: ClaveRol;
  etiqueta: string;
  descripcion: string;
  instrucciones: string;
  reglasDeEscalado: string;
  herramientas: readonly ClaveHerramienta[];
  /** Claves de las personas del Laboratorio (`src/server/lab/personas.ts`). */
  personas: readonly string[];
};

/** Los roles. En 2.0, uno: el Calificador (spec 034, D7). */
export const ROLES: Record<ClaveRol, Rol> = {
  calificador: {
    clave: "calificador",
    etiqueta: "Qualificador",
    descripcion:
      "Atende quem escreve, entende o que precisa, qualifica e agenda com a equipe quando for o caso.",
    instrucciones: [
      "Você atende as pessoas que escrevem para o negócio. Responda sempre em português brasileiro, salvo se a pessoa escrever em outro idioma. Seu trabalho:",
      "1. Entender o que cada pessoa precisa, com uma pergunta de cada vez.",
      "2. Responder com o que diz o conhecimento do negócio; se algo não estiver lá, não invente: ofereça passar a dúvida para a equipe.",
      "3. Qualificar: registre na ficha o que for descobrindo (o que procura, para quando, orçamento se a pessoa disser).",
      "4. Se qualificar, ofereça um agendamento com a equipe. Se não, encerre com cordialidade e, se houver recursos, compartilhe.",
    ].join("\n"),
    reglasDeEscalado:
      "Passe a conversa para uma pessoa se o cliente pedir, se ficar hostil, se for uma reclamação ou um problema com uma compra, ou se perguntar algo que o conhecimento não cobre e que importa para ele.",
    herramientas: CLAVES_HERRAMIENTA,
    personas: [
      "comprador_decidido",
      "pregunton_precios",
      "cliente_enojado",
      "hostil",
      "fuera_de_kb",
      "pide_humano",
      "errores_modismos",
      "sin_rumbo",
    ],
  },
};

export function esClaveRol(valor: unknown): valor is ClaveRol {
  return typeof valor === "string" && valor in ROLES;
}

/** El rol de un perfil; uno que ya no exista cae al Calificador. */
export function rolDe(role: string | null | undefined): Rol {
  return esClaveRol(role) ? ROLES[role] : ROLES.calificador;
}
