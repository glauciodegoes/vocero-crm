import { apiError, parseBody } from "@/lib/api";
import type { ApiSession } from "@/server/api-v1/handler";
import { AtividadeError, atividadeSchema, listarAtividades, registrarAtividade } from "@/server/atividades";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/contacts/{id}/activities: 201 nova, 200 duplicada (idempotente). */
export async function POST(session: ApiSession, req: Request, ctx: Params): Promise<Response> {
  const { id } = await ctx.params;
  const body = await parseBody(req, atividadeSchema);
  if (!body.ok) return body.response;
  try {
    const r = await registrarAtividade(session.organizationId, id, body.data);
    return Response.json(r, { status: r.duplicate ? 200 : 201 });
  } catch (err) {
    if (err instanceof AtividadeError) return apiError(err.status, err.code, err.message);
    throw err;
  }
}

/** GET /api/v1/contacts/{id}/activities: atividades do contato, somente da organização. */
export async function GET(session: ApiSession, _req: Request, ctx: Params): Promise<Response> {
  const { id } = await ctx.params;
  return Response.json({ activities: await listarAtividades(session.organizationId, id) });
}
