"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { t as traducir } from "@/i18n";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/idioma";

const Ctx = createContext<Idioma>(IDIOMA_PADRAO);

/** Idioma de la persona en el árbol; viene del cookie leído en el servidor. */
export function ProveedorIdioma({ idioma, children }: { idioma: Idioma; children: ReactNode }) {
  return <Ctx.Provider value={idioma}>{children}</Ctx.Provider>;
}

export function useIdioma(): Idioma {
  return useContext(Ctx);
}

/** Traduce en el idioma de la persona: `const t = useT(); t("nav.caixa")`. */
export function useT(): (chave: string, vars?: Record<string, string | number>) => string {
  const idioma = useIdioma();
  return useMemo(() => (chave: string, vars?: Record<string, string | number>) => traducir(chave, idioma, vars), [idioma]);
}
