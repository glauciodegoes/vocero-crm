import { apiError } from "@/lib/api";
import type { ApiSession } from "@/server/api-v1/handler";
import { garantirConversaFormulario } from "@/server/formulario/conversa";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/contacts/{id}/conversa-formulario: garante a conversa do lead do formulário (idempotente). */
export async function POST(session: ApiSession, _req: Request, ctx: Params): Promise<Response> {
  const { id } = await ctx.params;
  const r = await garantirConversaFormulario(session.organizationId, id);
  if (!r) return apiError(404, "not_found", "Contacto no encontrado");
  return Response.json({ id: r.id, criada: r.criada }, { status: r.criada ? 201 : 200 });
}
