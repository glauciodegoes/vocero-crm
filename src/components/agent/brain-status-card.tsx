"use client";

import { AlertTriangle, ArrowUpRight, Cable, Info, Power, Send, type LucideIcon } from "lucide-react";
import { useT } from "@/i18n/context";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  despachoFallando,
  externalBrainName,
  externalDown,
  haceCuanto,
  type BrainDispatchDto,
  type BrainHealthDto,
  type BrainRelayDto,
  type BrainStatusDto,
} from "@/lib/brain-status";
import { GUIA_DEL_PAR_URL } from "@/lib/guia-del-par";
import { cn } from "@/lib/utils";

/**
 * «Quién responde a tus clientes»: arriba de la pantalla del Agente.
 *
 * 036 — Vocero no trae agente: contesta el cerebro que se conecta al lado
 * (Nea u otro) y solo si el interruptor de esta página está encendido (el CRM
 * le despacha). Sin cerebro, Vocero es una bandeja manual: el aviso
 * `sin_cerebro` informa, no alarma. Con cerebro y el interruptor apagado,
 * `apagado` sí avisa: nadie contesta en automático.
 */

type Tone = "ok" | "warn" | "off";
type RowView = { tone: Tone; headline: string; detail: string | null };

const DOT: Record<Tone, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  off: "bg-border-strong",
};

export function BrainStatusCard({
  status,
  now = Date.now(),
}: {
  status: BrainStatusDto;
  now?: number;
}) {
  const t = useT();
  const lastSeenAt = status.external.lastSeenAt;

  return (
    <Card data-brain-card data-warning={status.warning ?? "ninguno"}>
      <CardHeader className="pb-4">
        <CardTitle>Quem responde aos seus clientes</CardTitle>
        <CardDescription>
          Vocero no trae agente: contesta el que conectas al lado (Nea, o el
          tuyo), y solo con el interruptor de arriba encendido. Sin agente,
          contestas tú desde la bandeja.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {status.warning === "sin_cerebro" && (
          <Callout tone="info" icon={Info} title={t("agente.sem_agente")}>
            Vocero funciona como bandeja manual: tus clientes reciben lo que
            contestes tú. Para que un agente conteste, levántalo al lado del CRM
            y pon <Env>BRAIN_DISPATCH_URL</Env> y <Env>BOT_API_KEY</Env> en el
            entorno.{" "}
            <a
              href={GUIA_DEL_PAR_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 whitespace-nowrap font-medium text-brand-text underline underline-offset-2 hover:text-brand"
            >
              Cómo conectarlo
              <ArrowUpRight aria-hidden className="h-3.5 w-3.5" strokeWidth={1.8} />
            </a>
          </Callout>
        )}
        {status.warning === "apagado" && (
          <Callout tone="warning" icon={AlertTriangle} title={t("agente.conectado_desligado")}>
            Enciéndelo con el interruptor de arriba para que conteste. Mientras
            tanto nadie contesta en automático: los mensajes esperan en la
            bandeja.
          </Callout>
        )}

        <dl className="divide-y rounded-md border">
          <BrainRow
            id="external"
            icon={Cable}
            label={t("agente.seu_agente")}
            hint={t("agente.hint_cerebro")}
            view={externalView(status, now, t)}
          />
          {(status.dispatch.host !== null || status.dispatch.problem !== null) && (
            <BrainRow
              id="dispatch"
              icon={Send}
              label={t("agente.despacho")}
              hint="El CRM le pasa cada turno; el webhook no sale de aquí."
              view={dispatchView(status.dispatch, now, t)}
            />
          )}
          <BrainRow
            id="switch"
            icon={Power}
            label={t("agente.interruptor")}
            hint={t("agente.interruptor_hint")}
            view={switchView(status, t)}
          />
        </dl>

        {lastSeenAt && (
          <p className="text-[11px] text-text-3">
            La última llamada de tu agente se cuenta desde el último arranque del
            CRM.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

type TFn = (k: string, v?: Record<string, string | number>) => string;

function switchView(s: BrainStatusDto, t: TFn): RowView {
  const headline = s.enabled ? t("agente.ligado") : t("agente.desligado");
  if (!s.dispatch.active) {
    return {
      tone: "off",
      headline,
      detail: t("agente.sem_agente_detalhe"),
    };
  }
  if (!s.enabled) {
    return { tone: "warn", headline, detail: t("agente.det_nao_passa") };
  }
  if (externalDown(s)) {
    return { tone: "warn", headline, detail: t("agente.det_offline") };
  }
  return { tone: "ok", headline, detail: t("agente.det_ok") };
}

function externalView(s: BrainStatusDto, now: number, t: TFn): RowView {
  const { keyConfigured, lastSeenAt, active, health } = s.external;
  const llamada = lastSeenAt
    ? t("agente.llamada_ultima", { quando: haceCuanto(lastSeenAt, now) ?? "" })
    : t("agente.sem_llamadas");

  if (health?.reachable) {
    const name = externalBrainName(s);
    const parts = [
      name,
      t("agente.en_linea"),
      health.version && versionLabel(health.version),
      health.mode && t("agente.modo", { modo: health.mode }),
      health.relay && relayLabel(health.relay),
    ].filter(Boolean);
    return keyConfigured
      ? { tone: "ok", headline: capitalize(parts.join(" · ")), detail: `${capitalize(llamada)}.` }
      : {
          tone: "warn",
          headline: capitalize(parts.join(" · ")),
          detail: t("agente.falta_api_key"),
        };
  }
  if (health?.problem === "config") {
    return {
      tone: "warn",
      headline: t("agente.no_consulta"),
      detail: `${t("agente.url_health")}${keyConfigured ? ` ${capitalize(llamada)}.` : ""}`,
    };
  }
  if (health) {
    const name = externalBrainName(s);
    return {
      tone: "warn",
      headline: capitalize(`${name ? `${name} · ` : ""}${t("agente.nao_esta_online")}`),
      detail: `${health.host} ${problemLabel(health, t)}.${
        keyConfigured ? ` ${capitalize(llamada)}.` : ""
      }`,
    };
  }
  if (keyConfigured) {
    return { tone: active ? "ok" : "off", headline: t("agente.chave_configurada", { llamada }), detail: null };
  }
  return { tone: "off", headline: t("agente.sem_agente"), detail: null };
}

function dispatchView(d: BrainDispatchDto, now: number, t: TFn): RowView {
  const mientras = t("agente.mientras");
  if (d.problem === "url") {
    return {
      tone: "warn",
      headline: t("agente.nao_despacha"),
      detail: `${t("agente.url_dispatch")} ${mientras}`,
    };
  }
  if (d.problem === "sin_llave") {
    return {
      tone: "warn",
      headline: t("agente.nao_despacha"),
      detail: `${t("agente.falta_dispatch")} ${mientras}`,
    };
  }
  const espera =
    d.pending > 0
      ? ` ${d.pending === 1 ? t("agente.turno_espera_1") : t("agente.turnos_espera", { n: d.pending })}.`
      : "";
  if (d.lastFailure && despachoFallando(d)) {
    return {
      tone: "warn",
      headline: t("agente.ativo_nao_chegou", { host: d.host ?? "" }),
      detail: `${capitalize(d.lastFailure.detail)} (${haceCuanto(d.lastFailure.at, now)}). ${t("agente.tres_falhas")}${espera}`,
    };
  }
  return {
    tone: "ok",
    headline: t("agente.ativo_host", { host: d.host ?? "" }),
    detail: d.lastDeliveredAt
      ? `${t("agente.ultimo_turno", { quando: haceCuanto(d.lastDeliveredAt, now) ?? "" })}${espera}`
      : `${t("agente.ainda_nao")}${espera}`,
  };
}

function versionLabel(v: string): string {
  return /^v/i.test(v) ? v : `v${v}`;
}

function relayLabel(r: BrainRelayDto): string | null {
  if (r.pendientes === null) return null;
  const base = r.pendientes === 1 ? "1 mensaje por relevar" : `${r.pendientes} mensajes por relevar`;
  if (r.pendientes > 0 && r.masViejoSegundos !== null && r.masViejoSegundos >= 60) {
    return `${base} (el más viejo, de hace ${Math.floor(r.masViejoSegundos / 60)} min)`;
  }
  return base;
}

function problemLabel(h: BrainHealthDto, t: TFn): string {
  switch (h.problem) {
    case "timeout":
      return t("agente.prob_timeout");
    case "status":
      return t("agente.prob_status", { status: h.httpStatus ?? t("agente.prob_erro") });
    case "redirect":
      return t("agente.prob_redirect");
    case "invalid":
      return t("agente.prob_invalid");
    default:
      return t("agente.prob_recusa");
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function BrainRow({
  id,
  icon: Icon,
  label,
  hint,
  view,
}: {
  id: string;
  icon: LucideIcon;
  label: string;
  hint: string;
  view: RowView;
}) {
  return (
    <div
      data-brain-row={id}
      data-tone={view.tone}
      className="grid gap-1.5 p-3 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-4 sm:p-4"
    >
      <dt className="flex items-start gap-2.5">
        <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-text-3" strokeWidth={1.7} />
        <div className="min-w-0">
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
      </dt>
      <dd className="flex min-w-0 items-start gap-2 pl-[26px] sm:pl-0">
        <span aria-hidden className={cn("mt-[7px] h-2 w-2 shrink-0 rounded-full", DOT[view.tone])} />
        <div className="min-w-0">
          <p className="break-words text-sm">{view.headline}</p>
          {view.detail && (
            <p className="mt-0.5 break-words text-xs text-muted-foreground">{view.detail}</p>
          )}
        </div>
      </dd>
    </div>
  );
}

function Callout({
  tone,
  icon: Icon,
  title,
  children,
}: {
  tone: "info" | "warning";
  icon: LucideIcon;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="status"
      data-callout={tone}
      className={cn(
        "flex items-start gap-2.5 rounded-md border p-3",
        // Informativo en gris: una bandeja manual es un producto válido, no
        // un error que haya que corregir.
        tone === "info"
          ? "bg-subtle text-foreground"
          : "border-warning-soft bg-warning-tint text-warning-text"
      )}
    >
      <Icon
        aria-hidden
        className={cn("mt-0.5 h-4 w-4 shrink-0", tone === "info" && "text-text-3")}
        strokeWidth={1.8}
      />
      <div className="min-w-0 text-sm">
        <p className="font-semibold">{title}</p>
        <p className={cn("mt-0.5 leading-relaxed", tone === "info" && "text-text-2")}>{children}</p>
      </div>
    </div>
  );
}

/** El nombre de una variable, entero: partido a media palabra en el móvil no
 *  se puede copiar ni reconocer. */
function Env({ children }: { children: React.ReactNode }) {
  return <code className="whitespace-nowrap font-mono text-[0.92em]">{children}</code>;
}
