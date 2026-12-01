import { IDIOMA_PADRAO, type Idioma } from "@/lib/idioma";
import { ES } from "./es-ES";
import { EN } from "./en-US";
import { PT } from "./pt-BR";

export type Mensagens = typeof PT;
export type Chave = keyof Mensagens;

/** Dicionários por locale. El español es el texto original del producto. */
const DICIONARIOS: Record<Idioma, Partial<Mensagens>> = { "pt-BR": PT, "es-ES": ES, "en-US": EN };

/** Traduz una clave; si falta en el idioma, cae al pt-BR y luego a la clave. */
export function t(chave: Chave, idioma: Idioma = IDIOMA_PADRAO): string {
  return DICIONARIOS[idioma][chave] ?? PT[chave] ?? String(chave);
}

/** Vista de todas las mensajes de un idioma, para componentes cliente. */
export function mensagens(idioma: Idioma): Mensagens {
  return new Proxy({} as Mensagens, { get: (_, k: string) => t(k as Chave, idioma) });
}
