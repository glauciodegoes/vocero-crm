import { handleHandoff, preflight } from "@/server/webchat/endpoints";
export const dynamic = "force-dynamic";
export const OPTIONS = preflight;
export const POST = (req: Request) => handleHandoff(req, false);
