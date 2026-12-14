import { desc } from "drizzle-orm";
import { apiError, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isAiConfiguredFor } from "@/lib/ai/provider";
import { leerConfigDespacho } from "@/server/brains/config";
import { RunConflictError, startRun } from "@/server/lab/runner";
import { laboratorioSuspenso } from "@/server/lab/suspensao";

export const dynamic = "force-dynamic";

/** Historial de corridas con delta de score vs la anterior (FR-033). */
export const GET = withAuth(async (session) => {
  const db = getDb();
  const runs = await db
    .select()
    .from(schema.agentTestRun)
    .where(scoped(schema.agentTestRun.organizationId, session.organizationId))
    .orderBy(desc(schema.agentTestRun.startedAt))
    .limit(50);

  const withDelta = runs.map((run, i) => {
    const prev = runs
      .slice(i + 1)
      .find((r) => r.status === "done" && r.score !== null);
    return {
      id: run.id,
      status: run.status,
      score: run.score,
      error: run.error,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      delta:
        run.status === "done" && run.score !== null && prev?.score != null
          ? run.score - prev.score
          : null,
    };
  });
  return Response.json({
    runs: withDelta,
    aiConfigured: await isAiConfiguredFor(session.organizationId),
    // 036 — Sin cerebro conectado, la pantalla lo dice en vez de ofrecer correr.
    brainConnected: leerConfigDespacho().active,
    // Suspensão temporária (LAB_SUSPENSO): só bloqueia novas execuções; o histórico segue disponível.
    suspenso: laboratorioSuspenso(),
  });
});

export const POST = withAuth(async (session) => {
  // Suspensão temporária (LAB_SUSPENSO=1): não consome a cota compartilhada com a Sophia.
  if (laboratorioSuspenso()) {
    return apiError(409, "lab_suspenso", "O Laboratório está suspenso temporariamente para preservar o atendimento da Sophia.");
  }
  // 036 — El Laboratorio prueba al cerebro conectado: sin él no hay a quién.
  if (!leerConfigDespacho().active) {
    return apiError(
      409,
      "sin_cerebro",
      "Conecte seu agente para rodar o Laboratório: teste o cérebro que responde aos seus clientes"
    );
  }
  if (!(await isAiConfiguredFor(session.organizationId))) {
    return apiError(
      409,
      "ai_not_configured",
      "Configure seu provedor de IA em Configurações → IA para rodar o Laboratório"
    );
  }
  try {
    const runId = await startRun(session.organizationId);
    return Response.json({ runId }, { status: 202 });
  } catch (err) {
    if (err instanceof RunConflictError) {
      return apiError(
        409,
        "run_in_progress",
        "Já há uma execução em andamento; aguarde ela terminar"
      );
    }
    throw err;
  }
});
