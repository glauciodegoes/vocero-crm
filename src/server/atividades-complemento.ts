import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";

/**
 * Complemento (etapa 2) de uma solicitação comercial específica.
 *
 * A ficha do contato guarda a qualificação da solicitação de origem. Uma solicitação
 * posterior do mesmo contato é uma atividade: o complemento dela é gravado em
 * `commercial_activity.data.ficha` daquela atividade, sem sobrescrever a ficha do contato.
 */

const CHAVE_FICHA = /^diagnostico_[a-z_]{1,40}$/;

export const complementoSchema = z
  .object({
    submissionId: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, "submissionId inválido"),
    ficha: z
      .record(
        z.string().regex(CHAVE_FICHA, "chave de ficha não permitida"),
        z.union([z.string().max(500), z.number(), z.null()])
      )
      .refine((o) => Object.keys(o).length >= 1 && Object.keys(o).length <= 20, "ficha com tamanho inválido"),
  })
  .strict();

export type ComplementoInput = z.infer<typeof complementoSchema>;

/**
 * Mescla o complemento na atividade da submissão, da organização e do contato informados.
 * Retorna null quando não existe atividade dessa submissão (a solicitação que criou o contato).
 */
export async function complementarAtividade(
  organizationId: string,
  contactId: string,
  input: ComplementoInput
): Promise<{ id: string } | null> {
  const db = getDb();
  const [atividade] = await db
    .select({ id: schema.commercialActivity.id })
    .from(schema.commercialActivity)
    .where(
      and(
        eq(schema.commercialActivity.organizationId, organizationId),
        eq(schema.commercialActivity.contactId, contactId),
        eq(schema.commercialActivity.submissionId, input.submissionId)
      )
    )
    .limit(1);
  if (!atividade) return null;

  // Merge por chave dentro de data.ficha: o complemento só acrescenta/corrige os campos enviados.
  await db
    .update(schema.commercialActivity)
    .set({
      data: sql`jsonb_set(${schema.commercialActivity.data}, '{ficha}', coalesce(${schema.commercialActivity.data}->'ficha', '{}'::jsonb) || ${JSON.stringify(input.ficha)}::jsonb, true)`,
    })
    .where(eq(schema.commercialActivity.id, atividade.id));
  return { id: atividade.id };
}
