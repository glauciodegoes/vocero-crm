import { graphRequest } from "@/lib/meta/client";

/**
 * Instala o app na Página para os campos que o CRM consome.
 *
 * Assinar `messages`/`leadgen` no painel do app não basta: a Meta só entrega
 * eventos de uma Página quando o app também está em `subscribed_apps` dela
 * com esses `subscribed_fields`. Sem `leadgen` aqui, o Lead Ads Testing Tool
 * fica em RTU Pending e nenhum POST chega ao CRM.
 */
export async function ensurePageWebhookSubscription(
  pageId: string,
  token: string,
  request: typeof graphRequest = graphRequest
): Promise<void> {
  const res = await request<{ success?: boolean }>(
    `${encodeURIComponent(pageId)}/subscribed_apps`,
    {
      method: "POST",
      token,
      body: { subscribed_fields: "messages,leadgen" },
    }
  );
  if (res.success !== true) {
    throw new Error(
      "A Meta não confirmou a assinatura de messages/leadgen na Página"
    );
  }
}
