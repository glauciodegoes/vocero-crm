import { handleMessages, preflight } from "@/server/webchat/endpoints";
export const dynamic = "force-dynamic";
export const OPTIONS = preflight;
export const GET = handleMessages;
