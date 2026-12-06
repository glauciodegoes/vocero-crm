"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/context";

/**
 * 026 — Confirmación de borrado. Es irreversible, así que dice con todas sus
 * letras qué se va y qué se queda — y lo dice distinto según la casilla,
 * porque «también el contacto» cambia los números de Resultados y eso no se
 * adivina.
 */
export function DeleteConversationDialog({
  contactName,
  mode = "conversa",
  onCancel,
  onConfirm,
}: {
  contactName: string;
  /** `contato`: ação «Excluir contato» do cabeçalho; leva a pessoa inteira, sem a caixa de opção. */
  mode?: "conversa" | "contato";
  onCancel: () => void;
  /** Devuelve el mensaje de error, o null si se eliminó. */
  onConfirm: (alsoContact: boolean) => Promise<string | null>;
}) {
  const t = useT();
  const soContato = mode === "contato";
  const [alsoContactOpt, setAlsoContact] = useState(false);
  const alsoContact = soContato || alsoContactOpt;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Escape cancela, como en cualquier diálogo. Enter NO confirma: borrar para
  // siempre no puede salir de una tecla suelta.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  async function confirm() {
    setBusy(true);
    setError(null);
    const problema = await onConfirm(alsoContact);
    // Si salió bien, quien abrió el diálogo ya lo cerró: no hay estado que tocar.
    if (problema) {
      setError(problema);
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
      onClick={busy ? undefined : onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("inbox.excluir.aria")}
        className="w-full max-w-md rounded-lg border bg-card p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-1 font-semibold">
          {soContato ? t("inbox.excluir.titulo_contato") : t("inbox.excluir.titulo")}
        </h3>
        <p className="mb-3 text-[13px] leading-relaxed text-text-2">
          {soContato
            ? t("inbox.excluir.texto_contato", { nome: contactName })
            : t("inbox.excluir.texto", { nome: contactName })}
        </p>

        {!soContato && (<label className="flex cursor-pointer items-start gap-2.5 rounded-md border bg-subtle p-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--danger)]"
            checked={alsoContact}
            disabled={busy}
            onChange={(e) => setAlsoContact(e.target.checked)}
          />
          <span className="text-[13px] leading-snug">
            <span className="font-medium">{t("inbox.excluir.tambem")}</span>
            <span className="mt-0.5 block text-xs text-text-3">
              {alsoContact
                ? t("inbox.excluir.tambem_sim")
                : t("inbox.excluir.tambem_nao")}
            </span>
          </span>
        </label>)}

        <p className="mt-3 text-xs text-text-2">{t("inbox.excluir.sem_envio")}</p>
        <p className="mt-2 text-xs font-medium text-danger-text">{t("inbox.excluir.irreversivel")}</p>

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-md border border-danger-soft bg-danger-tint p-2.5 text-xs text-danger-text"
          >
            {error}
          </p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            {t("inbox.excluir.cancelar")}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void confirm()}>
            {busy
              ? t("inbox.excluir.apagando")
              : soContato
                ? t("inbox.excluir.btn_contato")
                : alsoContact
                ? t("inbox.excluir.btn_ambos")
                : t("inbox.excluir.btn_conversa")}
          </Button>
        </div>
      </div>
    </div>
  );
}
