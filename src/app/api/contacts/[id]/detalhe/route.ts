import { withAuth } from "@/lib/api";
import { getCardDetalhe } from "@/server/card-detalhe";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const detalhe = await getCardDetalhe(session.organizationId, id);
  if (!detalhe) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(detalhe);
});
