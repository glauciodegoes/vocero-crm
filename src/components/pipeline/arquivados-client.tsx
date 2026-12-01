"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useT } from "@/i18n/context";
import { formatPhone } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { fmtDataHora } from "./lead-drawer";

type Arquivado = { contactId: string; nome: string; telefone: string | null; arquivadoEm: string | null; etapa: string | null };

/** Cards arquivados: consultáveis e restauráveis. Nada é apagado. */
export function ArquivadosClient() {
  const t = useT();
  const [itens, setItens] = useState<Arquivado[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    const r = await fetch("/api/pipeline/arquivados").catch(() => null);
    if (!r || !r.ok) {
      setErro(t("arquivados.erro_carregar"));
      return;
    }
    const d = await r.json();
    setItens(d.arquivados ?? []);
  }

  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function restaurar(contactId: string) {
    const ok = await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ archived: false }),
    })
      .then((r) => r.ok)
      .catch(() => false);
    if (!ok) {
      window.alert(t("arquivados.erro_restaurar"));
      return;
    }
    setItens((prev) => (prev ? prev.filter((i) => i.contactId !== contactId) : prev));
  }

  return (
    <main className="mx-auto max-w-3xl p-6">
      <header className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-[17px] font-bold tracking-tight">{t("arquivados.titulo")}</h1>
        <Link href="/pipeline" className="text-sm text-brand-text hover:underline">{t("arquivados.voltar")}</Link>
      </header>
      {erro && <p role="alert" className="text-sm text-red-700">{erro}</p>}
      {itens === null && !erro && <p className="text-sm text-text-3">{t("comum.carregando")}</p>}
      {itens !== null && itens.length === 0 && <p className="text-sm text-text-3">{t("arquivados.vazio")}</p>}
      {itens !== null && itens.length > 0 && (
        <ul className="divide-y rounded-md border">
          {itens.map((i) => (
            <li key={i.contactId} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{i.nome}</p>
                <p className="text-xs text-text-3">
                  {formatPhone(i.telefone)}
                  {i.etapa ? ` · ${i.etapa}` : ""}
                  {i.arquivadoEm ? ` · ${t("arquivados.arquivado_em")} ${fmtDataHora(i.arquivadoEm)}` : ""}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => void restaurar(i.contactId)}>
                {t("arquivados.restaurar")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
