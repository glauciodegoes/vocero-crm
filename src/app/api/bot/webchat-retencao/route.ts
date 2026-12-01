import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { expurgarWebchatAntigo } from "@/server/webchat/retencao";

export const dynamic = "force-dynamic";

/** Rotina de retenção do webchat. Protegida pela chave do bot; usada por rotina agendada. */
export async function POST(req: Request) {
  const negado = requireBotKey(req);
  if (negado) return negado;
  const org = await resolveInstanceOrg();
  if (!org) return Response.json({ code: "no_org" }, { status: 409 });
  return Response.json(await expurgarWebchatAntigo(org));
}
