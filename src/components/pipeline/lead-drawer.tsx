"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { MessageSquareText, X } from "lucide-react";
import type { AnuncioDto, FichaDto, FichaValue, PriorityValue, StageDto } from "@/lib/types";
import { formatMoneyCents, parseMoneyToCents } from "@/lib/money";
import { cn, formatPhone } from "@/lib/utils";
import { AnuncioOrigen } from "@/components/anuncio-origen";
import { ContactAvatar } from "@/components/avatar";
import { FichaPanel } from "@/components/ficha-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/context";
import { PriorityPicker } from "./priority-picker";
import type { BoardLead } from "./pipeline-client";

type Detalhe = {
  identificacao: { nome: string; empresa: string | null; telefone: string | null; email: string | null; cidade: string | null };
  qualificacao: { respostas: { chave: string; valor: string }[] };
  gestao: {
    etapa: { id: string; nome: string } | null;
    responsavel: string | null;
    prioridade: string | null;
    valorCentavos: number | null;
    moeda: string | null;
    proximaAcao: { tipo: "agendamento"; quando: string } | null;
    agendamentos: { quando: string; status: string }[];
  };
  origem: {
    canal: string | null;
    paginaOrigem: string | null;
    paginaEntrada: string | null;
    campanha: string | null;
    midia: string | null;
    conteudo: string | null;
    termo: string | null;
    ultimaOrigem: { canal: string | null; campanha: string | null } | null;
    parametros: { chave: string; valor: string }[];
    dataEntrada: string;
  };
  historico: { solicitacoes: { quando: string; canal: string | null }[]; mudancasEtapa: { quando: string; de: string | null; para: string | null }[]; anotacoes: string | null };
  arquivado: boolean;
};

/** Rótulos das respostas do formulário (a chave técnica nunca aparece ao usuário). */
const CHAVE_RESPOSTA: Record<string, string> = {
  goal: "card.r.objetivo",
  segment: "card.r.segmento",
  service: "card.r.servico",
  ads: "card.r.anuncios",
  timing: "card.r.prazo",
  budget: "card.r.orcamento",
  region: "card.r.regiao",
  locations: "card.r.locais",
  city: "card.r.cidade",
};

function rotuloResposta(chave: string, t: (k: string) => string): string {
  const k = CHAVE_RESPOSTA[chave];
  return k ? t(k) : chave;
}

/** Data e hora no padrão brasileiro: DD/MM/AAAA HH:mm (24 h, horário de Brasília). */
export function fmtDataHora(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function Grupo({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="border-b p-4">
      <p className="mb-3 kicker">{titulo}</p>
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] gap-2 text-sm">
      <span className="text-xs text-text-3">{rotulo}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

export function LeadDrawer({
  lead,
  stages,
  currency,
  onClose,
  onMoveStage,
  onAmount,
  onPriority,
}: {
  lead: BoardLead;
  stages: StageDto[];
  /** Moeda do negócio, para o lead que ainda não tem a sua. */
  currency: string;
  onClose: () => void;
  /** Passa pelo mesmo caminho do arraste: perder exige motivo. */
  onMoveStage: (stageId: string) => void;
  onAmount: (cents: number | null) => void;
  onPriority: (value: PriorityValue | null) => void;
}) {
  const t = useT();
  const [ficha, setFicha] = useState<FichaDto>({});
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null);
  const [anuncio, setAnuncio] = useState<AnuncioDto | null>(null);
  const [monto, setMonto] = useState("");
  const [editandoMonto, setEditandoMonto] = useState(false);
  const [arquivando, setArquivando] = useState(false);

  const contactId = lead.contact.id;
  const moneda = lead.currency ?? currency;

  const cargarFicha = useCallback(async () => {
    const [detail, det] = await Promise.all([
      fetch(`/api/contacts/${contactId}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`/api/contacts/${contactId}/detalhe`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    setFicha(detail?.contact?.ficha ?? {});
    setAnuncio(detail?.anuncio ?? null);
    setDetalhe(det ?? null);
  }, [contactId]);

  useEffect(() => setAnuncio(null), [contactId]);

  useEffect(() => {
    setEditandoMonto(false);
    setMonto(lead.amountCents === null ? "" : (lead.amountCents / 100).toFixed(2));
    void cargarFicha();
  }, [cargarFicha, lead.amountCents]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function guardarFicha(patch: Record<string, FichaValue | null>) {
    setFicha((prev) => {
      const next = { ...prev };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      return next;
    });
    await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ficha: patch }),
    }).catch(() => null);
    void cargarFicha();
  }

  async function arquivar() {
    if (!window.confirm(t("trato.arquivar_confirma"))) return;
    setArquivando(true);
    const ok = await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ archived: true }),
    })
      .then((r) => r.ok)
      .catch(() => false);
    if (!ok) {
      setArquivando(false);
      window.alert(t("trato.arquivar_erro"));
      return;
    }
    window.location.reload();
  }

  const montoParseado = monto.trim() ? parseMoneyToCents(monto) : null;
  const montoInvalido = monto.trim().length > 0 && montoParseado === null;
  const nenhuma = t("card.nenhuma");
  // Dados do diagnóstico já aparecem em "Qualificação"; a ficha editável mostra só o restante (sem duplicar).
  const fichaExtra: FichaDto = Object.fromEntries(Object.entries(ficha).filter(([k]) => !k.startsWith("diagnostico_")));

  return (
    <>
      <button aria-label={t("trato.fechar_velo")} tabIndex={-1} onClick={onClose} className="fixed inset-0 z-40 bg-overlay" />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={t("trato.dialogo", { nome: lead.contact.name })}
        className="fixed inset-y-0 right-0 z-50 flex w-[min(380px,92vw)] flex-col border-l bg-popover shadow-pop"
      >
        <header className="flex items-center justify-between border-b px-4 py-3">
          <h3 className="kicker text-text-2">{t("trato.titulo")}</h3>
          <button onClick={onClose} aria-label={t("trato.fechar_painel")} className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground">
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto">
          <Grupo titulo={t("card.grupo.identificacao")}>
            <div className="flex items-center gap-3">
              <ContactAvatar name={lead.contact.name} seed={lead.contact.id} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-[650]">{lead.contact.name}</p>
                <p className="text-xs text-text-3">{formatPhone(lead.contact.phone)}</p>
              </div>
            </div>
            <Linha rotulo={t("card.empresa")}>{detalhe?.identificacao.empresa ?? t("card.nao_informado")}</Linha>
            <Linha rotulo={t("card.telefone")}>{detalhe?.identificacao.telefone ?? formatPhone(lead.contact.phone)}</Linha>
            <Linha rotulo={t("card.email")}>{detalhe?.identificacao.email ?? t("card.nao_informado")}</Linha>
            <Linha rotulo={t("card.cidade")}>{detalhe?.identificacao.cidade ?? t("card.nao_informado")}</Linha>
            {lead.conversationId ? (
              <Link href={`/inbox?contact=${lead.contact.id}`} className="mt-1 flex w-full items-center justify-center gap-2 rounded-md border bg-secondary px-3 py-2 text-sm font-medium hover:bg-accent">
                <MessageSquareText className="h-4 w-4" /> {t("trato.abrir_conversa")}
              </Link>
            ) : (
              <p className="text-xs text-text-3">{t("trato.sem_conversa")}</p>
            )}
            {anuncio && (
              <div className="mt-1">
                <AnuncioOrigen anuncio={anuncio} />
              </div>
            )}
          </Grupo>

          <Grupo titulo={t("card.grupo.qualificacao")}>
            {(detalhe?.qualificacao.respostas ?? []).length === 0 ? (
              <p className="text-xs text-text-3">{t("card.sem_respostas")}</p>
            ) : (
              detalhe!.qualificacao.respostas.map((r) => (
                <Linha key={r.chave} rotulo={rotuloResposta(r.chave, t)}>
                  {r.valor}
                </Linha>
              ))
            )}
            <div className="pt-2">
              <p className="mb-1.5 text-xs text-text-3">{t("card.ficha_extra")}</p>
              <FichaPanel ficha={fichaExtra} onSave={guardarFicha} />
            </div>
          </Grupo>

          <Grupo titulo={t("card.grupo.gestao")}>
            <Linha rotulo={t("card.etapa_atual")}>{detalhe?.gestao.etapa?.nome ?? t("card.sem_etapa")}</Linha>
            <Linha rotulo={t("card.responsavel")}>{t("card.nao_atribuido")}</Linha>
            <div className="grid grid-cols-[96px_1fr] gap-2 text-sm">
              <span className="text-xs text-text-3">{t("trato.prioridade")}</span>
              <PriorityPicker value={lead.priority} onChange={onPriority} />
            </div>
            <div className="grid grid-cols-[96px_1fr] gap-2 text-sm">
              <span className="text-xs text-text-3">{t("card.valor")}</span>
              {editandoMonto ? (
                <div>
                  <Input
                    autoFocus
                    value={monto}
                    onChange={(e) => setMonto(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !montoInvalido) {
                        setEditandoMonto(false);
                        onAmount(montoParseado);
                      }
                      if (e.key === "Escape") setEditandoMonto(false);
                    }}
                    placeholder="12,500"
                    aria-label={t("trato.monto_aria")}
                    className="h-8 text-sm"
                  />
                  <p className="mt-1 text-xs text-text-3">
                    {montoInvalido ? t("trato.importe_invalido") : montoParseado === null ? t("trato.monto_vazio") : t("trato.monto_sera", { valor: formatMoneyCents(montoParseado, moneda ?? "") ?? "" })}
                  </p>
                  <div className="mt-2 flex gap-1.5">
                    <Button size="sm" disabled={montoInvalido} onClick={() => { setEditandoMonto(false); onAmount(montoParseado); }}>
                      {t("comum.salvar")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditandoMonto(false)}>
                      {t("comum.cancelar")}
                    </Button>
                  </div>
                </div>
              ) : (
                <button onClick={() => setEditandoMonto(true)} aria-label={t("trato.editar_monto")} className={cn("w-full rounded px-1 py-0.5 text-left tabular-nums hover:bg-accent", lead.amountCents === null ? "text-text-3" : "font-semibold text-foreground")}>
                  {lead.amountCents === null ? t("trato.sem_monto") : formatMoneyCents(lead.amountCents, moneda ?? "")}
                </button>
              )}
            </div>
            <Linha rotulo={t("card.proxima_acao")}>
              {detalhe?.gestao.proximaAcao ? `${t("card.agendamento")} · ${fmtDataHora(detalhe.gestao.proximaAcao.quando)}` : t("card.nenhum_agendamento")}
            </Linha>
            {(detalhe?.gestao.agendamentos ?? []).length > 0 && (
              <ul className="space-y-1 text-xs text-text-2">
                {detalhe!.gestao.agendamentos.map((a, i) => (
                  <li key={i}>{fmtDataHora(a.quando)} · {a.status}</li>
                ))}
              </ul>
            )}
            <div className="pt-1">
              <p className="mb-1.5 text-xs text-text-3">{t("trato.etapa")}</p>
              <div className="flex flex-wrap gap-1.5">
                {stages.map((s) => {
                  const actual = s.id === lead.stageId;
                  return (
                    <button key={s.id} onClick={() => !actual && onMoveStage(s.id)} aria-pressed={actual} aria-label={t("trato.mover_para", { etapa: s.name })} className={cn("rounded-full border px-2.5 py-1 text-xs transition-colors", actual ? "border-brand bg-brand-tint font-semibold text-brand-text" : "border-border text-text-2 hover:bg-accent")}>
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </Grupo>

          <Grupo titulo={t("card.grupo.origem")}>
            <Linha rotulo={t("card.canal")}>{detalhe?.origem.canal ?? t("card.nao_informado")}</Linha>
            <Linha rotulo={t("card.pagina")}>{detalhe?.origem.paginaOrigem ?? t("card.nao_informado")}</Linha>
            <Linha rotulo={t("card.campanha")}>{detalhe?.origem.campanha ?? t("card.nao_informado")}</Linha>
            {detalhe?.origem.midia && <Linha rotulo={t("card.midia")}>{detalhe.origem.midia}</Linha>}
            {detalhe?.origem.conteudo && <Linha rotulo={t("card.conteudo")}>{detalhe.origem.conteudo}</Linha>}
            {detalhe?.origem.termo && <Linha rotulo={t("card.termo")}>{detalhe.origem.termo}</Linha>}
            {detalhe?.origem.paginaEntrada && <Linha rotulo={t("card.pagina_entrada")}>{detalhe.origem.paginaEntrada}</Linha>}
            {detalhe?.origem.ultimaOrigem && (
              <Linha rotulo={t("card.ultima_origem")}>
                {[detalhe.origem.ultimaOrigem.canal, detalhe.origem.ultimaOrigem.campanha].filter(Boolean).join(" · ") || t("card.nao_informado")}
              </Linha>
            )}
            <Linha rotulo={t("card.data_entrada")}>{detalhe ? fmtDataHora(detalhe.origem.dataEntrada) : "—"}</Linha>
            {(detalhe?.origem.parametros ?? []).length > 0 && (
              <div>
                <p className="mb-1 text-xs text-text-3">{t("card.parametros")}</p>
                <ul className="space-y-0.5 text-xs text-text-2">
                  {detalhe!.origem.parametros.map((p) => (
                    <li key={p.chave} className="break-all">{p.chave}: {p.valor}</li>
                  ))}
                </ul>
              </div>
            )}
          </Grupo>

          <Grupo titulo={t("card.grupo.historico")}>
            <div>
              <p className="mb-1 text-xs text-text-3">{t("trato.solicitacoes")}</p>
              {(detalhe?.historico.solicitacoes ?? []).length === 0 ? (
                <p className="text-xs text-text-3">{nenhuma}</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {detalhe!.historico.solicitacoes.map((s, i) => (
                    <li key={i}>{fmtDataHora(s.quando)} · {s.canal ?? t("card.nao_informado")}</li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-1 text-xs text-text-3">{t("card.mudancas_etapa")}</p>
              {(detalhe?.historico.mudancasEtapa ?? []).length === 0 ? (
                <p className="text-xs text-text-3">{nenhuma}</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {detalhe!.historico.mudancasEtapa.map((m, i) => (
                    <li key={i}>{fmtDataHora(m.quando)} · {t("card.de_para", { de: m.de ?? "—", para: m.para ?? "—" })}</li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-1 text-xs text-text-3">{t("card.anotacoes")}</p>
              <p className="whitespace-pre-line text-xs">{detalhe?.historico.anotacoes ?? nenhuma}</p>
            </div>
            <p className="text-[11px] text-text-3">{t("card.sem_historico_cadastral")}</p>
          </Grupo>

          <section className="p-4">
            <Button size="sm" variant="ghost" disabled={arquivando} onClick={() => void arquivar()} className="w-full text-text-2">
              {t("trato.arquivar")}
            </Button>
          </section>
        </div>
      </aside>
    </>
  );
}
