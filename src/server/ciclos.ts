import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";

/**
 * Ciclo comercial = oportunidade com identidade persistente por contato.
 *
 * Regra (decidida pelo proprietário; implementação mínima):
 *  · Solicitação com ciclo aberto → entra nesse ciclo (deduplicação por oportunidade).
 *  · Solicitação que chega ANTES do último fechamento (eco ou envio atrasado) → fica no ciclo fechado.
 *  · Solicitação posterior ao último fechamento, ou sem histórico → abre ciclo novo.
 *
 * Nada é apagado: fechar só marca `closed_at`; o histórico continua consultável.
 */

export type EstadoCiclos = {
  /** Ciclo aberto do contato, se existir. */
  aberto: { id: string } | null;
  /** Último ciclo (aberto ou fechado) do contato, se existir. */
  ultimo: { id: string; fechadoEm: Date | null } | null;
};

export type DecisaoCiclo =
  | { accion: "anexar"; cicloId: string }
  | { accion: "abrir" };

/** Pura: decide em qual ciclo registrar a chegada. */
export function decidirCiclo(estado: EstadoCiclos, chegada: Date): DecisaoCiclo {
  if (estado.aberto) return { accion: "anexar", cicloId: estado.aberto.id };
  const ultimo = estado.ultimo;
  if (ultimo?.fechadoEm && chegada.getTime() <= ultimo.fechadoEm.getTime()) {
    return { accion: "anexar", cicloId: ultimo.id };
  }
  return { accion: "abrir" };
}

/**
 * Devolve o id do ciclo que recebe a chegada, abrindo um novo se a regra mandar.
 * A corrida entre duas chegadas é resolvida pelo índice único parcial (um aberto por contato):
 * quem perde não cria nada e reaproveita o ciclo que ganhou.
 */
export async function cicloParaChegada(
  organizationId: string,
  contactId: string,
  chegada: Date = new Date()
): Promise<string> {
  const db = getDb();
  const c = schema.commercialCycle;

  const [aberto] = await db
    .select({ id: c.id })
    .from(c)
    .where(scoped(c.organizationId, organizationId, and(eq(c.contactId, contactId), isNull(c.closedAt))))
    .limit(1);
  const [ultimo] = await db
    .select({ id: c.id, fechadoEm: c.closedAt })
    .from(c)
    .where(scoped(c.organizationId, organizationId, eq(c.contactId, contactId)))
    .orderBy(desc(c.openedAt))
    .limit(1);

  const decisao = decidirCiclo({ aberto: aberto ?? null, ultimo: ultimo ?? null }, chegada);
  if (decisao.accion === "anexar") return decisao.cicloId;

  const id = newId("commercialCycle");
  const inserido = await db
    .insert(c)
    .values({ id, organizationId, contactId, openedAt: chegada })
    .onConflictDoNothing({
      target: [c.organizationId, c.contactId],
      where: sql`${c.closedAt} is null`,
    })
    .returning({ id: c.id });
  if (inserido[0]) return inserido[0].id;

  const [ganhador] = await db
    .select({ id: c.id })
    .from(c)
    .where(scoped(c.organizationId, organizationId, and(eq(c.contactId, contactId), isNull(c.closedAt))))
    .limit(1);
  if (!ganhador) throw new Error("ciclo_comercial_inconsistente");
  return ganhador.id;
}

/** Etapa terminal fecha a oportunidade; etapa aberta não fecha nada. */
export function deveFecharCiclo(tipoDeEtapa: "open" | "won" | "lost"): boolean {
  return tipoDeEtapa === "won" || tipoDeEtapa === "lost";
}

type Executor = Pick<ReturnType<typeof getDb>, "update">;

/**
 * Fecha o ciclo aberto do contato (sem apagar nada). Retorna true se havia ciclo aberto.
 * Aceita a transação de quem move o lead: fechamento e movimento na mesma operação.
 */
export async function fecharCicloAberto(
  organizationId: string,
  contactId: string,
  motivo: string,
  agora: Date = new Date(),
  executor: Executor = getDb()
): Promise<boolean> {
  const c = schema.commercialCycle;
  const fechados = await executor
    .update(c)
    .set({ closedAt: agora, closeReason: motivo })
    .where(scoped(c.organizationId, organizationId, and(eq(c.contactId, contactId), isNull(c.closedAt))))
    .returning({ id: c.id });
  return fechados.length > 0;
}
