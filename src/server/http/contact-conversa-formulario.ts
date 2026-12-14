import { apiError } from "@/lib/api";
import type { ApiSession } from "@/server/api-v1/handler";
import { garantirConversaFormulario } from "@/server/formulario/conversa";
import { alertarLeadFormulario } from "@/server/formulario/primeiro-contato";
import { gerarDossiePreReuniao } from "@/server/formulario/dossie-pre-reuniao";
import { emitirLeadCaptacao } from "@/server/attribution/conversions";
import { getDb, schema } from "@/lib/db";
import { and, desc, eq, isNotNull } from "drizzle-orm";

type Params = { params: Promise<{ id: string }> };

/** POST /api/v1/contacts/{id}/conversa-formulario: garante a conversa do lead do formulário (idempotente). */
export async function POST(session: ApiSession, _req: Request, ctx: Params): Promise<Response> {
  const { id } = await ctx.params;
  const r = await garantirConversaFormulario(session.organizationId, id);
  if (!r) return apiError(404, "not_found", "Contato não encontrado");
  // Lead de captação: a conversa existe agora. Idempotente por oportunidade (dedup na base).
  const [sub] = await getDb()
    .select({ cycle: schema.leadSubmission.commercialCycleId })
    .from(schema.leadSubmission)
    .where(
      and(
        eq(schema.leadSubmission.organizationId, session.organizationId),
        eq(schema.leadSubmission.contactId, id),
        isNotNull(schema.leadSubmission.commercialCycleId)
      )
    )
    .orderBy(desc(schema.leadSubmission.receivedAt))
    .limit(1);
  if (sub?.cycle) void emitirLeadCaptacao(session.organizationId, r.id, sub.cycle);
  // Primeiro contato: alerta interno com SLA (idempotente; nada é enviado ao lead).
  await alertarLeadFormulario(session.organizationId, id).catch(() => false);
  await gerarDossiePreReuniao(session.organizationId, id).catch(() => false);
  return Response.json({ id: r.id, criada: r.criada }, { status: r.criada ? 201 : 200 });
}
