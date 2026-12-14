"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BookOpen, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OAuthApps } from "./oauth-apps";
import { useIdioma, useT } from "@/i18n/context";

type Scope = "read" | "operate" | "send" | "configure";
type Llave = {
  id: string;
  name: string;
  prefix: string;
  last4: string;
  scopes: Scope[];
  createdAt: string;
  lastUsedAt: string | null;
  requestCount: number;
};

const PERMISOS: { scope: Scope; titulo: string; detalle: string }[] = [
  { scope: "read", titulo: "api.escopo.ler", detalle: "api.perm.ler" },
  { scope: "operate", titulo: "api.escopo.operar", detalle: "api.perm.operar" },
  {
    scope: "send",
    titulo: "api.escopo.mensagens",
    detalle:
      "Escrever para os seus clientes pelo WhatsApp. Pausa a IA dessa conversa, igual a responder pela Caixa de entrada.",
  },
  {
    scope: "configure",
    titulo: "api.escopo.configurar",
    detalle:
      "Instruções, conhecimento, agenda, etapas, respostas rápidas e a chave da IA. Muda como o agente responde a todos os seus clientes: entregue apenas a quem configura (por exemplo, Claude com o MCP).",
  },
];

function fecha(iso: string | null, idioma: string) {
  if (!iso) return "nunca";
  return new Date(iso).toLocaleString(idioma, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Ajustes → API. Las llaves con las que n8n, un script o un agente con MCP le
 * hablan a este CRM. El valor completo se ve UNA vez, al crearla.
 */
export function ApiKeysClient({ origen }: { origen: string }) {
  const t = useT();
  const idioma = useIdioma();
  const [lista, setLista] = useState<Llave[] | null>(null);
  const [max, setMax] = useState(10);
  const [creando, setCreando] = useState(false);
  const [nombre, setNombre] = useState("");
  const [scopes, setScopes] = useState<Scope[]>(["read"]);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [recien, setRecien] = useState<{ nombre: string; secreto: string } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const base = `${origen}/api/v1`;

  const cargar = useCallback(async () => {
    const res = await fetch("/api/settings/api-keys").catch(() => null);
    if (!res?.ok) return;
    const d = (await res.json()) as { keys: Llave[]; max: number };
    setLista(d.keys);
    setMax(d.max);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  function alternar(s: Scope) {
    if (s === "read") return; // leer va siempre
    setScopes((prev) => {
      if (prev.includes(s)) {
        // Quitar «operar» se lleva «mandar»: mandar un mensaje es operar.
        return prev.filter((x) => x !== s && !(s === "operate" && x === "send"));
      }
      return s === "send" ? Array.from(new Set<Scope>([...prev, "operate", "send"])) : [...prev, s];
    });
  }

  async function crear() {
    setGuardando(true);
    setError(null);
    const res = await fetch("/api/settings/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: nombre, scopes }),
    }).catch(() => null);
    setGuardando(false);
    const d = (await res?.json().catch(() => null)) as
      | { secret?: string; key?: Llave; error?: { message?: string } }
      | null;
    if (!res?.ok || !d?.secret) {
      setError(d?.error?.message ?? "Não foi possível criar a chave. Verifique a conexão.");
      return;
    }
    setRecien({ nombre, secreto: d.secret });
    setCopiado(false);
    setCreando(false);
    setNombre("");
    setScopes(["read"]);
    void cargar();
  }

  async function revocar(l: Llave) {
    if (!window.confirm(`Revogar a chave “${l.name}”? O que a usar deixará de funcionar imediatamente.`)) return;
    const res = await fetch(`/api/settings/api-keys/${l.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) void cargar();
  }

  async function copiar(texto: string) {
    await navigator.clipboard.writeText(texto).catch(() => null);
    setCopiado(true);
  }

  return (
    <div className="max-w-3xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>API</CardTitle>
          <CardDescription>
            Chaves para conectar este CRM ao n8n, aos seus scripts ou a um agente de IA. Cada chave atua com
            as suas permissões, limitadas ao que você marcar, e só vê os dados deste negócio. Envie-a no
            cabeçalho <span className="font-mono">Authorization: Bearer vk_…</span> para{" "}
            <span className="break-all font-mono">{base}</span>.
          </CardDescription>
          <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm">
            <Link href="/settings/api/docs" className="inline-flex items-center gap-1 font-semibold text-brand-ink hover:underline">
              <BookOpen className="h-4 w-4" /> Ver a documentação
            </Link>
            <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer" className="font-semibold text-brand-ink hover:underline">
              OpenAPI (JSON)
            </a>
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {recien && (
            <div className="space-y-2 rounded-md border bg-brand-tint p-3" data-testid="llave-nueva">
              <p className="text-sm font-semibold">
                Chave “{recien.nombre}” criada. Copie agora: ela não será mostrada de novo.
              </p>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1.5 font-mono text-[12.5px]">
                  {recien.secreto}
                </code>
                <Button size="sm" variant="outline" onClick={() => void copiar(recien.secreto)}>
                  <Copy className="h-4 w-4" /> {copiado ? "Copiada" : "Copiar"}
                </Button>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setRecien(null)}>
                Já guardei
              </Button>
            </div>
          )}

          {lista === null ? (
            <p className="text-sm text-muted-foreground">Carregando…</p>
          ) : lista.length === 0 && !creando ? (
            <p className="text-sm text-text-2">Ainda não há chaves.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {lista.map((l) => (
                <li key={l.id} className="flex items-start gap-3 px-3 py-2.5">
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-text-3" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{l.name}</p>
                    <p className="font-mono text-[12.5px] text-text-2">
                      {l.prefix}…{l.last4}
                    </p>
                    <p className="text-xs text-text-3">
                      {l.scopes.map((s) => { const pt = PERMISOS.find((p) => p.scope === s)?.titulo; return pt ? t(pt) : s; }).join(" · ")} —
                      último uso: {fecha(l.lastUsedAt, idioma)} · {l.requestCount} {t("api.requisicoes")}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon" aria-label={`Revogar ${l.name}`} onClick={() => void revocar(l)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {!creando && (lista?.length ?? 0) < max && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCreando(true);
                setError(null);
              }}
            >
              <Plus className="h-4 w-4" /> {t("api.nova_chave")}
            </Button>
          )}

          {creando && (
            <div className="space-y-3 rounded-md border bg-subtle p-3" data-testid="form-llave">
              <div className="space-y-1.5">
                <Label htmlFor="ak-nombre">Nome</Label>
                <Input
                  id="ak-nombre"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="n8n de acompanhamento"
                  maxLength={80}
                  autoFocus
                />
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Permissões</legend>
                {PERMISOS.map((p) => (
                  <label key={p.scope} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={scopes.includes(p.scope)}
                      disabled={p.scope === "read"}
                      onChange={() => alternar(p.scope)}
                    />
                    <span>
                      <span className="font-semibold">{t(p.titulo)}</span>
                      <span className="block text-xs text-text-3">{t(p.detalle)}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
              <div className="flex gap-2">
                <Button size="sm" disabled={guardando || !nombre.trim()} onClick={() => void crear()}>
                  {guardando ? "Criando…" : "Criar chave"}
                </Button>
                <Button size="sm" variant="outline" disabled={guardando} onClick={() => setCreando(false)}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      <OAuthApps origen={origen} />
    </div>
  );
}
