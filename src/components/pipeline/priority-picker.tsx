"use client";

import { cn } from "@/lib/utils";
import type { PriorityValue } from "@/lib/types";
import { PRIORITY_VALUES } from "@/server/leads/priority";
import { useT } from "@/i18n/context";

const CHAVE_PRIORIDADE = { alta: "trato.prio_alta", media: "trato.prio_media", baja: "trato.prio_baixa" } as const;

const TONO: Record<PriorityValue, string> = {
  alta: "border-danger-soft bg-danger-tint text-danger-text",
  media: "border-warning-soft bg-warning-tint text-warning-text",
  baja: "border-border bg-secondary text-text-2",
};

/** Etiqueta de prioridad. Solo se pinta cuando alguien la fijó. */
export function PriorityBadge({ value }: { value: PriorityValue }) {
  const t = useT();
  return (
    <span
      className={cn(
        "rounded-full border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        TONO[value]
      )}
    >
      {CHAVE_PRIORIDADE[value] ? t(CHAVE_PRIORIDADE[value]) : t("trato.prio_nenhuma")}
    </span>
  );
}

/**
 * Elegir la prioridad de un lead. Incluye "Sin prioridad" a propósito: poder
 * QUITARLA importa tanto como ponerla — si no, el primer clic por error queda
 * para siempre y el dueño deja de confiar en la columna.
 */
export function PriorityPicker({
  value,
  onChange,
}: {
  value: PriorityValue | null;
  onChange: (value: PriorityValue | null) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {PRIORITY_VALUES.map((p) => (
        <button
          key={p}
          onClick={() => onChange(p)}
          aria-pressed={value === p}
          className={cn(
            "rounded-full border px-2.5 py-1 text-xs transition-colors",
            value === p ? TONO[p] : "text-text-2 hover:bg-accent"
          )}
        >
          {t(CHAVE_PRIORIDADE[p])}
        </button>
      ))}
      <button
        onClick={() => onChange(null)}
        aria-pressed={value === null}
        className={cn(
          "rounded-full border px-2.5 py-1 text-xs transition-colors",
          value === null
            ? "border-border bg-secondary text-text-2"
            : "text-text-3 hover:bg-accent"
        )}
      >
        {t("trato.prio_nenhuma")}
      </button>
    </div>
  );
}
