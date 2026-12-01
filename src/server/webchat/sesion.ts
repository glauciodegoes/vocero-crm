import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";

/** Parámetros del webchat, todos configurables por variable de entorno. */
export const WEBCHAT = {
  horasSesion: Number(process.env.WEBCHAT_SESSION_HOURS ?? 24),
  maxSesionesDia: Number(process.env.WEBCHAT_MAX_SESSIONS_PER_DAY ?? 10),
  maxSesionesIpHora: Number(process.env.WEBCHAT_MAX_SESSIONS_PER_IP_HOUR ?? 5),
  maxMensajesSesion: Number(process.env.WEBCHAT_MAX_MESSAGES_PER_SESSION ?? 60),
  maxCaracteres: 2000,
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generarToken(): string {
  return randomBytes(32).toString("base64url");
}

/** La IP nunca se guarda en claro: solo un hash salado con el secreto del servidor. */
export function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  const sal = process.env.BETTER_AUTH_SECRET ?? "";
  return createHash("sha256").update(`${sal}|${ip}`).digest("hex");
}

/** Instancia de un solo tenant: el webchat usa la organización indicada o la única. */
export async function organizacionDelWebchat(): Promise<string | null> {
  if (process.env.WEBCHAT_ORG_ID) return process.env.WEBCHAT_ORG_ID;
  const rows = await getDb()
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .limit(1);
  return rows[0]?.id ?? null;
}

export class CupoWebchat extends Error {
  constructor(readonly codigo: "cupo_diario" | "cupo_ip" | "sesion_invalida" | "sesion_agotada") {
    super(codigo);
  }
}

export async function crearSesion(input: {
  organizationId: string;
  origin: string | null;
  ip: string | null;
  source: Record<string, unknown>;
  consent: Record<string, unknown>;
}): Promise<{ token: string; expiresAt: Date }> {
  const db = getDb();
  const hace24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const hace1h = new Date(Date.now() - 60 * 60 * 1000);
  const [diaria] = await db
    .select({ n: count() })
    .from(schema.webchatSession)
    .where(
      and(
        eq(schema.webchatSession.organizationId, input.organizationId),
        gte(schema.webchatSession.createdAt, hace24h)
      )
    );
  if ((diaria?.n ?? 0) >= WEBCHAT.maxSesionesDia) throw new CupoWebchat("cupo_diario");

  const ipHash = hashIp(input.ip);
  if (ipHash) {
    const [porIp] = await db
      .select({ n: count() })
      .from(schema.webchatSession)
      .where(
        and(
          eq(schema.webchatSession.organizationId, input.organizationId),
          eq(schema.webchatSession.ipHash, ipHash),
          gte(schema.webchatSession.createdAt, hace1h)
        )
      );
    if ((porIp?.n ?? 0) >= WEBCHAT.maxSesionesIpHora) throw new CupoWebchat("cupo_ip");
  }

  const token = generarToken();
  const id = newId("webchatsess");
  const expiresAt = new Date(Date.now() + WEBCHAT.horasSesion * 60 * 60 * 1000);
  await db.insert(schema.webchatSession).values({
    id,
    organizationId: input.organizationId,
    tokenHash: hashToken(token),
    identity: `wc:${id}`,
    origin: input.origin,
    ipHash,
    source: input.source,
    consent: input.consent,
    expiresAt,
  });
  return { token, expiresAt };
}

export async function resolverSesion(organizationId: string, token: string) {
  if (!token || token.length < 32) throw new CupoWebchat("sesion_invalida");
  const db = getDb();
  const [s] = await db
    .select()
    .from(schema.webchatSession)
    .where(
      and(
        eq(schema.webchatSession.organizationId, organizationId),
        eq(schema.webchatSession.tokenHash, hashToken(token))
      )
    )
    .limit(1);
  if (!s || s.expiresAt.getTime() < Date.now()) throw new CupoWebchat("sesion_invalida");
  await db
    .update(schema.webchatSession)
    .set({ lastSeenAt: new Date() })
    .where(eq(schema.webchatSession.id, s.id));
  return s;
}
