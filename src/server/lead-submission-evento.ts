/**
 * event_id canônico em lead_submission (P05).
 *
 * O índice (organização, event_id) aceita um único dono por evento. O evento de captação é um por
 * ciclo: a primeira submissão do ciclo grava o identificador canônico (o CRM é a fonte); as demais
 * submissões do mesmo ciclo gravam null, sem perder a submissão nem criar identificador concorrente.
 * Só o conflito dessa restrição específica é tratado; qualquer outro erro segue para o chamador.
 * Não há backfill: registros históricos permanecem como estão.
 */
const RESTRICAO_EVENTO = "lead_submission_org_event_uq";

export async function gravarComEventoCanonico<T>(
  eventoCanonico: string,
  gravar: (eventId: string | null) => Promise<T>
): Promise<T> {
  try {
    return await gravar(eventoCanonico);
  } catch (err) {
    if (!ehConflitoDeEvento(err)) throw err;
    return gravar(null);
  }
}

function ehConflitoDeEvento(err: unknown): boolean {
  const causa = ((err as { cause?: unknown })?.cause ?? err) as { code?: string; constraint_name?: string };
  return causa?.code === "23505" && causa?.constraint_name === RESTRICAO_EVENTO;
}
