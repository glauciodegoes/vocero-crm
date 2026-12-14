import { getEnv } from "@/lib/env";
import { pageWebhookVerifyTokens } from "@/server/whatsapp/webhook-url";
import { isValidSignature, isValidWebhookToken } from "@/server/inbox/webhook";
import {
  channelDisabledResponse,
  isChannelEnabled,
} from "@/server/channels/enabled";
import { leadAdsAtivo } from "@/server/formulario/meta-lead-ads-parse";
import { recibirEvento } from "@/server/webhooks/recibir";

/**
 * Webhook do Meta Lead Ads (formulário instantâneo).
 *
 * O caminho principal NÃO é esta URL: a Meta tem um callback por objeto no
 * app, e o objeto `page` já aponta para o webhook do Messenger — é por lá que
 * os eventos `leadgen` chegam quando o campo é assinado no app e a Página é
 * inscrita (`subscribed_apps`). Esta rota é o alias equivalente para um app
 * separado só de Lead Ads, com exatamente as mesmas duas camadas: token na
 * URL (404 sem efeitos) + assinatura HMAC do App Secret (401). Sem App Secret
 * configurado, fail-closed: lead pago não entra sem assinatura verificável.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ webhookToken: string }> };

export async function GET(req: Request, { params }: Params) {
  if (!isChannelEnabled("messenger") || !leadAdsAtivo()) {
    return channelDisabledResponse();
  }
  const { webhookToken } = await params;
  if (!isValidWebhookToken(webhookToken, pageWebhookVerifyTokens())) {
    return new Response(null, { status: 404 });
  }
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode === "subscribe" && token === webhookToken) {
    return new Response(challenge ?? "", { status: 200 });
  }
  return new Response(null, { status: 403 });
}

export async function POST(req: Request, { params }: Params) {
  if (!isChannelEnabled("messenger") || !leadAdsAtivo()) {
    return channelDisabledResponse();
  }
  const { webhookToken } = await params;
  const env = getEnv();
  if (!isValidWebhookToken(webhookToken, pageWebhookVerifyTokens())) {
    return new Response(null, { status: 404 });
  }

  const rawBody = await req.text();
  if (
    !env.META_APP_SECRET ||
    !isValidSignature(rawBody, req.headers.get("x-hub-signature-256"), env.META_APP_SECRET)
  ) {
    return new Response(null, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return Response.json({ received: true });
  }
  const isPage =
    typeof payload === "object" &&
    payload !== null &&
    (payload as { object?: string }).object === "page";
  if (!isPage) return Response.json({ received: true });

  // Mesma fonte do Messenger: guarda antes do 200, processa fora da rota e o
  // barrido retenta (047). O processador separa `leadgen` de mensagens.
  return recibirEvento("meta_messenger", payload, rawBody, "lead-ads");
}
