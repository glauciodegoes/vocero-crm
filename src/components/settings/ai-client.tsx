"use client";

import { useCallback, useEffect, useState } from "react";
import { useT } from "@/i18n/context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AI_PROVIDERS,
  AI_PROVIDER_PRESETS,
  presetDeBaseUrl,
  type AiProviderId,
  type AiStatus,
} from "@/lib/ai/presets";

/**
 * Ajustes → IA: con qué piensa el agente (issue #85).
 *
 * La llave se manda una vez y no vuelve: la pantalla solo muestra sus últimos
 * 4 y el estado. Si está pausada, dice POR QUÉ y qué hacer — no es lo mismo
 * «tu llave dejó de servir» que «tu cuenta se quedó sin saldo», y son dos
 * acciones distintas del dueño. «Probar conexión» y «Traer modelos» hablan
 * con el proveedor usando lo escrito, sin guardar nada.
 */

type Credencial = {
  proveedor: AiProviderId;
  baseUrl: string;
  modelo: string;
  tokenLast4: string;
  estado: AiStatus;
  motivo: string | null;
  desde: string | null;
  actualizado: string;
};

type Vista = {
  credencial: Credencial | null;
  activa: boolean;
  origen: "org" | "env" | null;
  mensaje: string | null;
  respaldoEntorno: { baseUrl: string; modelo: string; tokenLast4: string } | null;
};

type Modelo = { id: string; nombre: string | null };

type Mensaje = { kind: "ok" | "error" | "info"; text: string };

type Ocupado = "guardar" | "probar" | "modelos" | "quitar" | null;

const BADGE_DE_ESTADO: Record<AiStatus, "success" | "warning" | "destructive"> = {
  active: "success",
  paused_no_credit: "warning",
  paused_invalid_token: "destructive",
};

export function AiClient() {
  const t = useT();
  const [vista, setVista] = useState<Vista | null>(null);
  const [provider, setProvider] = useState<AiProviderId>("openrouter");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [token, setToken] = useState("");
  const [ocupado, setOcupado] = useState<Ocupado>(null);
  const [mensaje, setMensaje] = useState<Mensaje | null>(null);
  const [modelos, setModelos] = useState<Modelo[] | null>(null);

  const cargar = useCallback(async (): Promise<Vista | null> => {
    const res = await fetch("/api/settings/ai").catch(() => null);
    if (!res?.ok) return null;
    const data = (await res.json()) as Vista;
    setVista(data);
    return data;
  }, []);

  useEffect(() => {
    void (async () => {
      const data = await cargar();
      if (!data) return;
      // El formulario arranca con lo guardado; si no hay nada, con el respaldo
      // del entorno (para que «Guardar» lo deje escrito tal cual se usa hoy).
      const base = data.credencial
        ? {
            provider: data.credencial.proveedor,
            baseUrl: data.credencial.baseUrl,
            modelo: data.credencial.modelo,
          }
        : data.respaldoEntorno
          ? {
              provider: presetDeBaseUrl(data.respaldoEntorno.baseUrl),
              baseUrl: data.respaldoEntorno.baseUrl,
              modelo: data.respaldoEntorno.modelo,
            }
          : null;
      if (base) {
        setProvider(base.provider);
        setBaseUrl(base.provider === "openai_compatible" ? base.baseUrl : "");
        setModel(base.modelo);
      }
    })();
  }, [cargar]);

  const preset = AI_PROVIDER_PRESETS[provider];
  const cred = vista?.credencial ?? null;

  /** Lo que viaja en cada llamada: el token solo si se escribió. */
  function cuerpo(conModelo: boolean) {
    return JSON.stringify({
      provider,
      ...(provider === "openai_compatible" ? { baseUrl: baseUrl.trim() } : {}),
      ...(conModelo ? { model: model.trim() } : {}),
      ...(token.trim() ? { token: token.trim() } : {}),
    });
  }

  async function leerError(res: Response | null, porDefecto: string) {
    const data = (await res?.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    return data?.error?.message ?? porDefecto;
  }

  const faltaBase = provider === "openai_compatible" && !baseUrl.trim();
  const faltaLlave = !token.trim() && !cred;
  const puedeProbar = !faltaBase && !faltaLlave && model.trim().length > 0;

  async function probar() {
    setOcupado("probar");
    setMensaje(null);
    const res = await fetch("/api/settings/ai/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: cuerpo(true),
    }).catch(() => null);
    setOcupado(null);
    if (!res?.ok) {
      setMensaje({
        kind: "error",
        text: await leerError(res, "Não foi possível testar a conexão"),
      });
      return;
    }
    const data = (await res.json()) as {
      latencyMs: number;
      reactivada: boolean;
      vista: Vista | null;
    };
    if (data.vista) setVista(data.vista);
    setMensaje({
      kind: "ok",
      text: data.reactivada
        ? `Conexão realizada com sucesso (${data.latencyMs} ms). Sua chave voltou a ficar ativa.`
        : t("ia.conexao_ok", { ms: data.latencyMs }) + (token.trim() ? t("ia.pulse_salvar") : "."),
    });
  }

  async function traerModelos() {
    setOcupado("modelos");
    setMensaje(null);
    const res = await fetch("/api/settings/ai/models", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: cuerpo(false),
    }).catch(() => null);
    setOcupado(null);
    if (!res?.ok) {
      setMensaje({
        kind: "error",
        text: await leerError(res, "Não foi possível carregar a lista de modelos"),
      });
      return;
    }
    const data = (await res.json()) as {
      soportado: boolean;
      modelos: Modelo[];
      mensaje?: string;
    };
    if (!data.soportado) {
      setModelos(null);
      setMensaje({
        kind: "info",
        text: data.mensaje ?? t("ia.sem_lista"),
      });
      return;
    }
    setModelos(data.modelos);
    setMensaje({
      kind: "info",
      text: `${data.modelos.length} modelos disponíveis: digite para filtrar no campo Modelo.`,
    });
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setOcupado("guardar");
    setMensaje(null);
    const res = await fetch("/api/settings/ai", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: cuerpo(true),
    }).catch(() => null);
    setOcupado(null);
    if (!res?.ok) {
      setMensaje({
        kind: "error",
        text: await leerError(res, "Não foi possível salvar. Revise os dados e tente de novo."),
      });
      return;
    }
    setVista((await res.json()) as Vista);
    // La llave se borra del formulario en cuanto viaja: no tiene por qué
    // seguir en pantalla ni en la memoria de la pestaña.
    setToken("");
    setMensaje({
      kind: "ok",
      text: t("ia.salvo_testar"),
    });
  }

  async function quitar() {
    setOcupado("quitar");
    setMensaje(null);
    const res = await fetch("/api/settings/ai", { method: "DELETE" }).catch(
      () => null
    );
    setOcupado(null);
    if (!res?.ok) {
      setMensaje({ kind: "error", text: t("ia.erro_remover_chave") });
      return;
    }
    const data = (await res.json()) as Vista;
    setVista(data);
    setToken("");
    setMensaje({
      kind: "info",
      text: data.respaldoEntorno
        ? t("ia.chave_removida_env")
        : t("ia.chave_removida_sem"),
    });
  }

  return (
    <div className="max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Provedor de IA</CardTitle>
          <CardDescription>
            {t("ia.llave_piensa")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {vista === null ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : cred ? (
            <EstadoGuardado cred={cred} vista={vista} />
          ) : vista.respaldoEntorno ? (
            <div className="rounded-md border p-3 text-sm">
              <p>
                {t("ia.hoje_variaveis")}{" "}
                <code className="font-mono">{vista.respaldoEntorno.modelo || "sem modelo"}</code>{" "}
                com a chave{" "}
                <code className="font-mono">••••{vista.respaldoEntorno.tokenLast4}</code>.
              </p>
              <p className="mt-1 text-muted-foreground">
                O que você salvar aqui prevalece sobre elas, sem reiniciar nada.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Ainda não há provedor de IA: seu agente não tem com o que pensar e
              as mensagens chegam à Caixa de entrada para uma pessoa atender.
            </p>
          )}

          <AyudaLlave provider={provider} />

          <form onSubmit={guardar} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="ai-provider">Provedor</Label>
              <select
                id="ai-provider"
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value as AiProviderId);
                  setModelos(null);
                }}
                className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
              >
                {AI_PROVIDERS.map((id) => (
                  <option key={id} value={id}>
                    {AI_PROVIDER_PRESETS[id].label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {preset.baseUrl
                  ? `Fala com ${preset.baseUrl}. Uma única chave dá acesso aos modelos de todos os laboratórios.`
                  : "Qualquer API no formato da OpenAI: OpenAI, Groq, Together, um servidor próprio…"}
              </p>
            </div>

            {provider === "openai_compatible" && (
              <div className="space-y-1.5">
                <Label htmlFor="ai-base-url">URL base</Label>
                <Input
                  id="ai-base-url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com"
                  autoComplete="off"
                />
                <p className="text-xs text-muted-foreground">
                  Com ou sem <code className="font-mono">/v1</code> no final: é
                  completado automaticamente.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="ai-model">Modelo</Label>
              <div className="flex gap-2">
                <Input
                  id="ai-model"
                  list={modelos ? "ai-modelos" : undefined}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={preset.modelPlaceholder}
                  autoComplete="off"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={traerModelos}
                  disabled={ocupado !== null || faltaBase || faltaLlave}
                >
                  {ocupado === "modelos" ? t("ia.trazendo") : t("ia.trazer_modelos")}
                </Button>
              </div>
              {modelos && (
                <datalist id="ai-modelos">
                  {modelos.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nombre ?? undefined}
                    </option>
                  ))}
                </datalist>
              )}
              <p className="text-xs text-muted-foreground">
                {t("ia.agente_usa_crm")}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ai-token">
                {cred ? t("ia.trocar_chave") : t("ia.chave_provedor")}
              </Label>
              <Input
                id="ai-token"
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={
                  cred ? `•••• ${cred.tokenLast4} (deixe vazio para manter a atual)` : preset.tokenPlaceholder
                }
              />
              <p className="text-xs text-muted-foreground">
                Fica salva criptografada no seu servidor. Não a compartilhe por chat.
              </p>
            </div>

            {mensaje && (
              <p
                role={mensaje.kind === "error" ? "alert" : "status"}
                className={
                  mensaje.kind === "error"
                    ? "text-sm text-danger-text"
                    : mensaje.kind === "ok"
                      ? "text-sm text-success-text"
                      : "text-sm text-muted-foreground"
                }
              >
                {mensaje.text}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={probar}
                disabled={ocupado !== null || !puedeProbar}
              >
                {ocupado === "probar" ? t("ia.testando") : t("ia.testar_conexao")}
              </Button>
              <Button
                type="submit"
                disabled={ocupado !== null || !puedeProbar}
              >
                {ocupado === "guardar" ? t("comum.salvando") : t("comum.salvar")}
              </Button>
              {cred && (
                <button
                  type="button"
                  onClick={quitar}
                  disabled={ocupado !== null}
                  className="text-sm text-text-3 hover:text-foreground"
                >
                  Remover
                </button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function EstadoGuardado({ cred, vista }: { cred: Credencial; vista: Vista }) {
  const t = useT();
  return (
    <div className="rounded-md border p-3 text-sm" data-ai-estado={cred.estado}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {t("ia.chave_conectada")} <code className="font-mono">••••{cred.tokenLast4}</code>
          {" · "}
          {AI_PROVIDER_PRESETS[cred.proveedor].label}
          {" · "}
          <code className="font-mono">{cred.modelo}</code>
        </span>
        <Badge variant={BADGE_DE_ESTADO[cred.estado]}>
          {({ active: t("ia.estado.ativo"), paused_invalid_token: t("ia.estado.pausado_token"), paused_no_credit: t("ia.estado.pausado_saldo") } as Record<string, string>)[cred.estado] ?? cred.estado}
        </Badge>
      </div>
      {cred.proveedor === "openai_compatible" && (
        <p className="mt-1 text-xs text-muted-foreground">{cred.baseUrl}</p>
      )}
      {vista.mensaje && (
        <p className="mt-2 text-muted-foreground">{vista.mensaje}</p>
      )}
      {cred.motivo && (
        <p className="mt-1 text-xs text-muted-foreground">
          O provedor informou: {cred.motivo}
        </p>
      )}
    </div>
  );
}

/** Lo que hay que saber ANTES de pegar nada. Plegado: no estorba al que ya lo sabe. */
function AyudaLlave({ provider }: { provider: AiProviderId }) {
  const t = useT();
  return (
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">{t("ia.como_chave")}</summary>
      {provider === "openrouter" ? (
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted-foreground">
          <li>
            Crie uma conta da empresa em{" "}
            <a className="underline" href="https://openrouter.ai" target="_blank" rel="noopener noreferrer">
              openrouter.ai
            </a>
            .
          </li>
          <li>
            Em{" "}
            <a className="underline" href="https://openrouter.ai/settings/credits" target="_blank" rel="noopener noreferrer">
              Credits
            </a>
            , adicione saldo. O consumo é cobrado nessa conta.
          </li>
          <li>
            Abra{" "}
            <a className="underline" href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer">
              Keys
            </a>{" "}
            → Create key e copie a chave.
          </li>
          <li>{t("ia.passo_cole")}</li>
        </ol>
      ) : (
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted-foreground">
          <li>{t("ia.passo_api_key")}</li>
          <li>Copie a URL base dele (a raiz da API, por exemplo <code className="font-mono">https://api.openai.com</code>).</li>
          <li>{t("ia.passo_base")}</li>
        </ol>
      )}
      <p className="mt-3 text-muted-foreground">
        Se preferir deixar nas variáveis de ambiente da instância (
        <code className="font-mono">OPENROUTER_API_TOKEN</code> e{" "}
        <code className="font-mono">OPENROUTER_MODEL</code>), continua funcionando
        como reserva enquanto nada estiver salvo aqui.
      </p>
    </details>
  );
}
