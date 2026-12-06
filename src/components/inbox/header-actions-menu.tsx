"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, MoreHorizontal, Trash2 } from "lucide-react";
import { useT } from "@/i18n/context";

/**
 * Ações da conversa no cabeçalho do hilo: arquivar/desarquivar e excluir contato.
 * Excluir só aparece para quem administra o negócio (o servidor também exige).
 * Arquivar não apaga nada: a conversa sai da caixa de entrada e volta se a pessoa escrever.
 */
export function HeaderActionsMenu({
  archived,
  onArchiveToggle,
  onDeleteContact,
}: {
  archived: boolean;
  onArchiveToggle: () => void;
  /** Ausente = sem permissão para excluir. */
  onDeleteContact?: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item =
    "flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        data-acoes-conversa
        aria-label={t("inbox.acoes.menu")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="rounded-full border border-border-strong p-1.5 text-text-3 transition-colors hover:border-text-3 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <MoreHorizontal className="h-4 w-4" strokeWidth={1.7} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1.5 min-w-[210px] overflow-hidden rounded-md border bg-card py-1 shadow-xl"
        >
          <button
            type="button"
            role="menuitem"
            data-acao="arquivar"
            className={item}
            onClick={() => {
              setOpen(false);
              onArchiveToggle();
            }}
          >
            {archived ? (
              <ArchiveRestore className="h-4 w-4" strokeWidth={1.7} />
            ) : (
              <Archive className="h-4 w-4" strokeWidth={1.7} />
            )}
            {archived ? t("inbox.acoes.desarquivar") : t("inbox.acoes.arquivar")}
          </button>
          {onDeleteContact && (
            <button
              type="button"
              role="menuitem"
              data-acao="excluir-contato"
              className={`${item} text-danger-text`}
              onClick={() => {
                setOpen(false);
                onDeleteContact();
              }}
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.7} />
              {t("inbox.acoes.excluir_contato")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
