import { apiError, parseBody } from "@/lib/api";
import type { ApiSession } from "@/server/api-v1/handler";
import { complementarAtividade, complementoSchema } from "@/server/atividades-complemento";
import { gerarDossiePreReuniao } from "@/server/formulario/dossie-pre-reuniao";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/contacts/{id}/activities/complemento: complementa a atividade da submissão.
 * 200 quando gravado; 404 quando não há atividade dessa submissão (a ficha do contato é usada).
 */
export async function COMPLEMENTO(session: ApiSession, req: Request, ctx: Params): Promise<Response> {
  const { id } = await ctx.params;
  const body = await parseBody(req, complementoSchema);
  if (!body.ok) return body.response;
  const r = await complementarAtividade(session.organizationId, id, body.data);
  if (!r) return apiError(404, "sem_atividade", "Não há atividade desta submissão para este contato");
  // Complemento pode trazer os concorrentes citados: monta/atualiza o dossiê.
  await gerarDossiePreReuniao(session.organizationId, id, body.data.submissionId).catch(
    () => false
  );
  return Response.json({ id: r.id, complemento: "atividade" }, { status: 200 });
}
