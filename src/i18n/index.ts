import { IDIOMA_PADRAO, type Idioma } from "@/lib/idioma";
import { ES } from "./es-ES";
import { EN } from "./en-US";
import { PT } from "./pt-BR";

export type Mensagens = typeof PT;
export type Chave = keyof Mensagens;

/** Dicionários por locale. El español es el texto original del producto. */
const DICIONARIOS: Record<Idioma, Partial<Mensagens>> = { "pt-BR": PT, "es-ES": ES, "en-US": EN };

/** Traduz una clave; si falta en el idioma, cae al pt-BR y luego a la clave. */
export function t(chave: string, idioma: Idioma = IDIOMA_PADRAO, vars?: Record<string, string | number>): string {
  const texto = (DICIONARIOS[idioma] as Record<string, string>)[chave] ?? (PT as Record<string, string>)[chave] ?? chave;
  if (!vars) return texto;
  return texto.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}

/** Vista de todas las mensajes de un idioma, para componentes cliente. */
