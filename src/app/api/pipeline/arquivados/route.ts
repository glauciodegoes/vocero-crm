import { withAuth } from "@/lib/api";
import { listarArquivados } from "@/server/card-detalhe";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  return Response.json({ arquivados: await listarArquivados(session.organizationId) });
});
