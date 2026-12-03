import { apiError } from "@/lib/api";
import { gateDeAgenda } from "@/server/agenda/gate";
import { bookingErrorResponse } from "@/server/agenda/http";
import { listActiveForConversation } from "@/server/agenda/service";

export const dynamic = "force-dynamic";

/** Citas activas de la conversación, con su token de selección (el id de la cita). */
export async function GET(req: Request) {
  const gate = await gateDeAgenda(req);
  if ("response" in gate) return gate.response;
  const conversationId = new URL(req.url).searchParams.get("conversationId") ?? "";
  if (!conversationId) return apiError(422, "invalid_body", "Falta conversationId");
  try {
    const bookings = await listActiveForConversation({
      organizationId: gate.organizationId,
      conversationId,
    });
    return Response.json({ bookings });
  } catch (err) {
    return bookingErrorResponse(err);
  }
}
