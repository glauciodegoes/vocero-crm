import { z } from "zod";
import { parseBody } from "@/lib/api";
import { gateDeAgenda } from "@/server/agenda/gate";
import { bookingErrorResponse } from "@/server/agenda/http";
import { cancelForConversation } from "@/server/agenda/service";

export const dynamic = "force-dynamic";

const cancelSchema = z.object({
  conversationId: z.string().min(1),
  selectionToken: z.string().min(1).optional(),
  bookingId: z.string().min(1).optional(),
  confirmation: z.boolean().optional(),
  idempotencyKey: z.string().optional(),
});

/** Cancela la cita elegida SOLO con confirmación explícita del cliente. */
export async function POST(req: Request) {
  const gate = await gateDeAgenda(req);
  if ("response" in gate) return gate.response;
  const body = await parseBody(req, cancelSchema);
  if (!body.ok) return body.response;
  try {
    const result = await cancelForConversation({
      organizationId: gate.organizationId,
      conversationId: body.data.conversationId,
      selectionToken: body.data.selectionToken ?? null,
      bookingId: body.data.bookingId ?? null,
      confirmation: body.data.confirmation === true,
    });
    return Response.json(result);
  } catch (err) {
    return bookingErrorResponse(err);
  }
}
