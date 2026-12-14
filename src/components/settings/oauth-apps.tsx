"use client";

import { useIdioma, useT } from "@/i18n/context";
import { useCallback, useEffect, useState } from "react";
import { Copy, PlugZap, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type App = {
  id: string;
  clientName: string;
  redirectHost: string;
  user: { name: string; email: string };
  scopes: ("read" | "operate" | "configure")[];
  createdAt: string;
  lastUsedAt: string | null;
  requestCount: number;
};

const TITULOS: Record<App["scopes"][number], string> = {
  read: "Ler",
  operate: "Operar",
  configure: "api.escopo.configurar",
};

function fecha(iso: string | null, idioma: string) {
  if (!iso) return "nunca";
  return new Date(iso).toLocaleString(idioma, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * 069 — Las apps conectadas por OAuth (claude.ai, ChatGPT, Claude Code sin
 * llave). Cada una actúa como quien la autorizó; desconectarla es inmediato.
 */
export function OAuthApps({ origen }: { origen: string }) {
  const t = useT();
  const idioma = useIdioma();
  const [apps, setApps] = useState<App[] | null>(null);
  const mcp = `${origen}/api/v1/mcp`;
  const [copiado, setCopiado] = useState(false);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/settings/oauth-apps").catch(() => null);
    if (!res?.ok) return;
    setApps(((await res.json()) as { apps: App[] }).apps);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function desconectar(a: App) {
    if (!window.confirm(`Desconectar “${a.clientName}”? Ele deixará de ter acesso imediatamente.`)) return;
    const res = await fetch(`/api/settings/oauth-apps/${a.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) void cargar();
  }

  return (
    <Card id="mcp" data-testid="apps-conectadas" className="scroll-mt-4">
      <CardHeader>
        <CardTitle>Apps conectados</CardTitle>
        <CardDescription>
          Para conectar o Claude (claude.ai ou o app), o ChatGPT ou o Claude Code sem colar uma chave, adicione este conector
          e aceite na tela que se abre. Cada app atua com as permissões de quem o conectou e só vê este
          negócio.
        </CardDescription>
        <div className="flex items-center gap-2 pt-1">
          <code className="min-w-0 flex-1 break-all rounded bg-subtle px-2 py-1.5 font-mono text-[12.5px]">
            {mcp || "/api/v1/mcp"}
          </code>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard.writeText(mcp).catch(() => null);
              setCopiado(true);
            }}
          >
            <Copy className="h-4 w-4" /> {copiado ? "Copiada" : "Copiar"}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {apps === null ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : apps.length === 0 ? (
          <p className="text-sm text-text-2">Ainda não há apps conectados.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {apps.map((a) => (
              <li key={a.id} className="flex items-start gap-3 px-3 py-2.5">
                <PlugZap className="mt-0.5 h-4 w-4 shrink-0 text-text-3" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">
                    {a.clientName} <span className="font-mono text-xs font-normal text-text-3">{a.redirectHost}</span>
                  </p>
                  <p className="text-xs text-text-2">
                    {t("api.conectada_por", { nome: a.user.name || a.user.email, email: a.user.email, data: fecha(a.createdAt, idioma) })}
                  </p>
                  <p className="text-xs text-text-3">
                    {a.scopes.map((s) => t(TITULOS[s])).join(" · ")} — último uso: {fecha(a.lastUsedAt, idioma)} · {a.requestCount}{" "}
                    {t("api.requisicoes")}
                  </p>
                </div>
                <Button variant="ghost" size="icon" aria-label={`Desconectar ${a.clientName}`} onClick={() => void desconectar(a)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
