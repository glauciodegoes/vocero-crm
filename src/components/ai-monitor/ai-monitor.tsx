"use client";

import { useEffect, useRef, useState } from "react";

type Monitor = {
  provedor: string;
  modelo: string;
  usado: number | null;
  limite: number | null;
  percentual: number;
  nivel: "verde" | "amarelo" | "laranja" | "vermelho" | "esgotado" | "sem_limite";
  atualizadoEm: string;
};

const COR: Record<Monitor["nivel"], string> = {
  verde: "text-emerald-600 bg-emerald-500",
  amarelo: "text-amber-600 bg-amber-500",
  laranja: "text-orange-600 bg-orange-500",
  vermelho: "text-red-600 bg-red-500",
  esgotado: "text-red-700 bg-red-600",
  sem_limite: "text-muted-foreground bg-muted-foreground",
};

/** Contador animado (800–1300 ms). Com "reduzir movimento" ativo, mostra o valor final direto. */
export function useCountUp(alvo: number, duracaoMs = 1000): number {
  const [valor, setValor] = useState(0);
  const atual = useRef(0);
  useEffect(() => {
    const reduzir = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduzir) {
      atual.current = alvo;
      setValor(alvo);
      return;
    }
    const inicio = performance.now();
    const de = atual.current;
    let quadro = 0;
    const passo = (agora: number) => {
      const t = Math.min(1, (agora - inicio) / duracaoMs);
      const v = Math.round(de + (alvo - de) * (1 - Math.pow(1 - t, 3)));
      atual.current = v;
      setValor(v);
      if (t < 1) quadro = requestAnimationFrame(passo);
    };
    quadro = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(quadro);
  }, [alvo, duracaoMs]);
  return valor;
}

/** Indicador compacto: "OpenRouter | 55/50 | 110%". Expande para detalhes ao clicar. */
export function AiMonitor() {
  const [monitor, setMonitor] = useState<Monitor | null>(null);
  const [aberto, setAberto] = useState(false);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    let vivo = true;
    const carregar = () =>
      fetch("/api/ai/monitor")
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d: { monitor: Monitor | null }) => {
          if (!vivo) return;
          setMonitor(d.monitor);
          setFalhou(false);
        })
        .catch(() => vivo && setFalhou(true));
    void carregar();
    // Cache no servidor (60 s): o cliente consulta a cada 60 s, sem gerar chamadas de IA.
    const id = setInterval(carregar, 60_000);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, []);

  const usado = useCountUp(monitor?.usado ?? 0);
  const limite = useCountUp(monitor?.limite ?? 0);
  const barra = useCountUp(Math.min(100, monitor?.percentual ?? 0));

  if (!monitor && !falhou) return null;
  if (falhou || !monitor) {
    return (
      <div className="px-3 py-1 text-xs text-muted-foreground" data-ai-monitor="indisponivel">
        IA: consumo indisponível
      </div>
    );
  }

  const [texto, fundo] = COR[monitor.nivel].split(" ");
  return (
    <div className="px-3 py-1 text-xs" data-ai-monitor={monitor.nivel}>
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        aria-label="Detalhes do consumo de IA"
        className="flex w-full items-center gap-2 rounded-md px-2 py-1 hover:bg-muted"
      >
        <span className="font-medium">{monitor.provedor}</span>
        <span className="tabular-nums">
          {monitor.limite !== null ? `${usado}/${limite}` : "—"}
        </span>
        <span className={`tabular-nums font-semibold ${texto}`}>{monitor.percentual}%</span>
      </button>
      <div className="mx-2 mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={`h-full ${fundo}`} style={{ width: `${barra}%` }} />
      </div>
      {aberto && (
        <div className="mx-2 mt-2 space-y-1 text-muted-foreground">
          <p>Modelo: {monitor.modelo}</p>
          <p>Período: dia UTC (fonte: OpenRouter)</p>
          <p>Atualizado: {new Date(monitor.atualizadoEm).toLocaleTimeString("pt-BR")}</p>
        </div>
      )}
    </div>
  );
}
