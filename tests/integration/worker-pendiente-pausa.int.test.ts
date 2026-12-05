import { beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

/**
 * Integración real: `tanda()` del worker de despacho (código real) contra el
 * Postgres de homologación `vocero_homolog_oliver`. Sólo se simula el
 * transporte hacia el cerebro (`entregar`) y la configuración del despacho.
 * Requiere DATABASE_URL apuntando a `vocero_homolog_oliver`.
 */
const m = vi.hoisted(() => ({ entregar: vi.fn(async () => ({ ok: true, detalle: "simulado" })) }));

vi.mock("@/server/brains/config", () => ({
  leerConfigDespacho: () => ({ active: true, url: "http://cerebro-simulado.invalid/dispatch", secret: "x".repeat(40) }),
}));
vi.mock("@/server/brains/deliver", async (original) => ({
  ...(await original<typeof import("@/server/brains/deliver")>()),
  entregar: m.entregar,
}));

import { getDb } from "@/lib/db";
import { tanda } from "@/server/dispatch/worker";

const ORG = "org_homolog";
const db = () => getDb();

async function q(texto: ReturnType<typeof sql>) {
  return db().execute(texto);
}

// Só roda contra o banco de homologação do Oliver (exige vocero_homolog_oliver). Fora dele, pulado com motivo.
describe.skipIf(!String(process.env.DATABASE_URL ?? "").includes("vocero_homolog_oliver"))("worker de despacho real (homologación)", () => {
  beforeAll(async () => {
    if (!String(process.env.DATABASE_URL ?? "").includes("vocero_homolog_oliver")) {
      throw new Error("DATABASE_URL no apunta a vocero_homolog_oliver");
    }
    await q(sql`UPDATE conversation SET ai_enabled = true, handoff_at = NULL, handoff_reason = NULL, ai_paused_until = NULL, last_team_out_at = NULL WHERE organization_id = ${ORG}`);
    await q(sql`DELETE FROM dispatch WHERE organization_id = ${ORG}`);
    await q(sql`DELETE FROM message WHERE organization_id = ${ORG}`);
    for (const c of ["c1", "c2", "c3"]) {
      await q(sql`INSERT INTO message (id, organization_id, conversation_id, direction, type, text, created_at) VALUES (${"msg_" + c}, ${ORG}, ${"cv_" + c}, 'in', 'text', ${"hola " + c}, now() - interval '2 minutes')`);
      await q(sql`INSERT INTO dispatch (id, organization_id, conversation_id, status, not_before, first_message_at, last_message_at, message_ids) VALUES (${"disp_" + c}, ${ORG}, ${"cv_" + c}, 'pendiente', now() - interval '1 minute', now() - interval '2 minutes', now() - interval '2 minutes', ${JSON.stringify(["msg_" + c])}::jsonb)`);
    }
  });

  it("una respuesta encolada antes de la intervención humana queda bloqueada tras la pausa", async () => {
    // La pausa humana llega DESPUÉS de encolar: cv_c1 (manual) y cv_c3 (traspaso).
    await q(sql`UPDATE conversation SET ai_enabled = false, handoff_at = now(), handoff_reason = 'manual_reply' WHERE id IN ('cv_c1', 'cv_c3')`);

    const entregadas = await tanda(new Date());

    const estados = await q(sql`SELECT id, status FROM dispatch WHERE organization_id = ${ORG} ORDER BY id`);
    const mapa = Object.fromEntries((estados as unknown as Array<{ id: string; status: string }>).map((r) => [r.id, r.status]));
    expect(entregadas).toBe(3); // filas tomadas y procesadas (el gate descarta las pausadas)
    expect(mapa["disp_c1"]).toBe("descartado");
    expect(mapa["disp_c3"]).toBe("descartado");
    expect(mapa["disp_c2"]).not.toBe("descartado");
    expect(m.entregar).toHaveBeenCalledTimes(1);
    const evento = (m.entregar.mock.calls[0] as unknown as [{ conversationId?: string; conversation?: { id?: string } }])[0];
    expect(JSON.stringify(evento)).toContain("cv_c2");
    expect(JSON.stringify(evento)).not.toContain("cv_c1");
    expect(JSON.stringify(evento)).not.toContain("cv_c3");
  });
});
