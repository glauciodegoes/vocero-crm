/** Idiomas da interface GD5. El padrão es pt-BR. Códigos de localización: pt-BR, es-ES, en-US. */
export const IDIOMA_COOKIE = "gd5_idioma";
export const IDIOMA_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const IDIOMAS = ["pt-BR", "es-ES", "en-US"] as const;
export type Idioma = (typeof IDIOMAS)[number];
export const IDIOMA_PADRAO: Idioma = "pt-BR";

export const IDIOMAS_INFO: Record<Idioma, { sigla: string; nome: string; etiquetas: Record<string, string> }> = {
  "pt-BR": {
    sigla: "BR",
    nome: "Português (Brasil)",
    etiquetas: { seletor: "Idioma", abrir: "Alterar idioma", selecionado: "selecionado" },
  },
  "es-ES": {
    sigla: "ES",
    nome: "Español (España)",
    etiquetas: { seletor: "Idioma", abrir: "Cambiar idioma", selecionado: "seleccionado" },
  },
  "en-US": {
    sigla: "EN",
    nome: "English (United States)",
    etiquetas: { seletor: "Language", abrir: "Change language", selecionado: "selected" },
  },
};

export function esIdioma(v: unknown): v is Idioma {
  return typeof v === "string" && (IDIOMAS as readonly string[]).includes(v);
}
