"use client";

import { useT } from "@/i18n/context";

/** Linha de apresentação do login: o nome do produto vem do servidor; o resto do texto é traduzido. */
export function AuthTagline({ produto }: { produto: string }) {
  const t = useT();
  return <>{t("auth.tagline", { produto })}</>;
}
