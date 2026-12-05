/**
 * CLI do reenvio de conversões (P0.5). Usado pelo timer de staging.
 * Para cada organização com conversões failed ou pending dentro da janela, chama
 * reenviarConversoesFalhas (claim com lease; não reenvia `sent` nem `[permanente]`).
 * Imprime uma linha JSON. Sai com 1 se alguma organização falhar.
 * Carrega o ambiente do processo (o timer injeta DATABASE_URL e ENCRYPTION_KEY).
 */
import { sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { reenviarConversoesFalhas, VENTANA_REENVIO_HORAS } from "@/server/attribution/conversions";

async function main(): Promise<number> {
  const db = getDb();
  const orgs = await db
    .selectDistinct({ id: schema.conversionEvent.organizationId })
    .from(schema.conversionEvent)
    .where(
      sql`${schema.conversionEvent.status} in ('failed','pending') and ${schema.conversionEvent.createdAt} > now() - interval '${sql.raw(String(VENTANA_REENVIO_HORAS))} hours'`
    );
  const resumo: Record<string, unknown> = { ok: true, organizacoes: orgs.length, detalhe: [] as unknown[] };
  let erro = false;
  for (const o of orgs) {
    try {
      const r = await reenviarConversoesFalhas(o.id, 20);
      (resumo.detalhe as unknown[]).push({ org: o.id, ...r });
    } catch (err) {
      erro = true;
      (resumo.detalhe as unknown[]).push({ org: o.id, erro: err instanceof Error ? err.message.slice(0, 200) : "falha" });
    }
  }
  if (erro) resumo.ok = false;
  console.log(JSON.stringify(resumo));
  return erro ? 1 : 0;
}

main()
  .then((c) => process.exit(c))
  .catch((err) => {
    console.log(JSON.stringify({ ok: false, erro: err instanceof Error ? err.message.slice(0, 200) : "falha" }));
    process.exit(1);
  });
