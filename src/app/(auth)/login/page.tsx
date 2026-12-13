"use client";

import { SeletorIdioma } from "@/components/seletor-idioma";
import { useT } from "@/i18n/context";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "@/lib/auth/client";
import { siguienteSeguro } from "@/lib/oauth-next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function LoginPage() {
  const t = useT();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { error: err } = await signIn.email({ email, password });
    setLoading(false);
    if (err) {
      // Só credencial inválida diz "e-mail ou senha". Bloqueio de origem,
      // indisponibilidade e falha de rede recebem mensagem genérica, sem
      // detalhe de segurança (um erro de configuração não é senha errada).
      const codigo = (err as { code?: string }).code;
      setError(
        err.status === 429
          ? t("auth.erro_limite")
          : err.status === 401 || codigo === "INVALID_EMAIL_OR_PASSWORD"
            ? t("auth.erro_credenciais")
            : t("auth.erro_indisponivel")
      );
      return;
    }
    // 069 — Si el login lo pidió el OAuth del MCP, se vuelve a su pantalla de
    // consentimiento (solo rutas propias de `/oauth/`: no es un redireccionador).
    const next = siguienteSeguro(new URLSearchParams(window.location.search).get("next") ?? undefined);
    if (next) {
      window.location.assign(next);
      return;
    }
    // A la raíz, no a la Bandeja: ahí se decide si toca la guía de inicio
    // (#86) o la Bandeja de siempre.
    router.push("/");
    router.refresh();
  }

  return (
    <div className="w-full max-w-md space-y-3">
    <div className="flex justify-end"><SeletorIdioma /></div>
    <Card className="gd5-assinatura shadow-md">
      <CardHeader>
        <CardTitle className="text-[20px]">Entrar</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">E-mail</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="voce@empresa.com.br"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Senha</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && <p role="alert" className="gd5-erro">{error}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={loading}>
            {loading ? t("auth.entrando") : t("auth.entrar")}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            {t("auth.primeira_vez")}{" "}
            <Link href="/register" className="font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-sm">
              {t("auth.criar_inicial")}
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
    </div>
  );
}