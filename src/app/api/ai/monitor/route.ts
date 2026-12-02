import { apiError, withAuth } from "@/lib/api";
import { lerMonitorIa } from "@/server/ai/monitor";

export const dynamic = "force-dynamic";

/** Consumo de IA: informação financeira/operacional restrita ao proprietário. */
export const GET = withAuth(async (session) => {
  if (session.role !== "owner") return apiError(403, "forbidden", "Sem permissão para ver o consumo de IA");
  try {
    const dados = await lerMonitorIa(session.organizationId);
    return Response.json({ monitor: dados });
  } catch {
    // Falha do provedor não derruba a tela: o indicador mostra "indisponível".
    return Response.json({ monitor: null, indisponivel: true });
  }
});
