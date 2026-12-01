import type { SessionContext } from "@/lib/auth/session";
import { listarAtividades } from "@/server/atividades";

type Params = { params: Promise<{ id: string }> };

/** Atividades comerciais de um contato para a ficha da interface (sessão do navegador, isolada por organização). */
export async function GET(session: SessionContext, _req: Request, ctx: Params): Promise<Response> {
  const { id } = await ctx.params;
  const activities = await listarAtividades(session.organizationId, id);
  return Response.json({ activities });
}
