"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Check } from "lucide-react";
import { BandeiraIdioma } from "@/components/bandeiras";
import { esIdioma, IDIOMA_COOKIE, IDIOMA_COOKIE_MAX_AGE, IDIOMA_PADRAO, IDIOMAS, IDIOMAS_INFO, type Idioma } from "@/lib/idioma";
import { cn } from "@/lib/utils";

/** Seletor de idioma reutilizável (GD5 CRM e GD5 OS). Preferência por navegador. */
export function SeletorIdioma({ className }: { className?: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [atual, setAtual] = useState<Idioma>(IDIOMA_PADRAO);
  const caixa = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const info = IDIOMAS_INFO[atual];

  useEffect(() => {
    const lido = document.cookie.split("; ").find((c) => c.startsWith(IDIOMA_COOKIE + "="))?.split("=")[1];
    if (esIdioma(lido)) setAtual(lido);
  }, []);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false); };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc); };
  }, [aberto]);

  function escolher(idioma: Idioma) {
    setAtual(idioma);
    setAberto(false);
    document.cookie = `${IDIOMA_COOKIE}=${idioma};path=/;max-age=${IDIOMA_COOKIE_MAX_AGE};samesite=lax`;
    document.documentElement.lang = idioma;
    router.refresh();
  }

  return (
    <div ref={caixa} className={cn("relative inline-block", className)}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={aberto}
        aria-controls={menuId}
        aria-label={`${IDIOMAS_INFO[atual].etiquetas.abrir}: ${info.nome}`}
        onClick={() => setAberto((v) => !v)}
        className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2 text-[12px] font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <BandeiraIdioma idioma={atual} className="h-3.5 w-5 shrink-0 overflow-visible rounded-[2px]" />
        <span aria-hidden="true" className="leading-none">{info.sigla}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn("h-3 w-3 shrink-0 text-text-3 transition-transform duration-200 ease-out", aberto && "rotate-180")}
        />
      </button>

      <div
        id={menuId}
        role="listbox"
        aria-label={info.etiquetas.seletor}
        className={cn(
          "absolute right-0 top-full z-50 mt-1.5 w-56 origin-top-right rounded-xl border border-border bg-card p-1.5 shadow-lg",
          "transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
          aberto ? "pointer-events-auto scale-100 opacity-100" : "pointer-events-none scale-95 opacity-0"
        )}
      >
        {IDIOMAS.map((id) => {
          const i = IDIOMAS_INFO[id];
          const selecionado = id === atual;
          return (
            <button
              key={id}
              role="option"
              aria-selected={selecionado}
              aria-label={`${i.nome} (${i.sigla})${selecionado ? ", " + IDIOMAS_INFO[id].etiquetas.selecionado : ""}`}
              onClick={() => escolher(id)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selecionado && "bg-accent font-semibold"
              )}
            >
              <BandeiraIdioma idioma={id} className="h-3.5 w-5 shrink-0 overflow-visible rounded-[2px]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{i.nome}</span>
                              </span>
              {selecionado && <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-brand" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
