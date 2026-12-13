import { withApiKey } from "@/server/api-v1/handler";
import { parseSemRespostaHoras, resumoPainel } from "@/server/painel/resumo";

export const dynamic = "force-dynamic";

/**
 * GD5 — Resumo do CRM para o painel administrativo (torre de controle).
 * Somente leitura: exige chave de API com escopo `read` (o mínimo que toda
 * chave tem; uma chave só-`read` não opera, não envia e não configura).
 * Definições de cada métrica vão no corpo (`definicoes`), versionadas.
 */
export const GET = withApiKey("read", async (session, req: Request) => {
  const url = new URL(req.url);
  const horas = parseSemRespostaHoras(url.searchParams.get("semRespostaHoras"));
  const resumo = await resumoPainel(session.organizationId, { semRespostaHoras: horas });
  return Response.json(resumo, { headers: { "Cache-Control": "no-store" } });
});
