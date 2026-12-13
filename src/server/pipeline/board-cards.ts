/**
 * GD5 13/12/2026 — o board junta conversa por contato; contato com conversa
 * de formulário + WhatsApp (cenário do funil site → CRM) gerava duas linhas
 * para o mesmo lead: card duplicado, contagem e soma infladas.
 *
 * Um card por lead. A conversa exibida é a respondível mais útil: WhatsApp
 * primeiro (é onde a resposta sai); sem WhatsApp, a mais recente.
 */
export type LinhaBoard = {
  lead: { id: string };
  conversationId: string | null;
  conversationChannel: string | null;
  conversationLastMessageAt: Date | null;
};

function preferir<T extends LinhaBoard>(atual: T, candidata: T): T {
  const atualWa = atual.conversationChannel === "whatsapp";
  const candidataWa = candidata.conversationChannel === "whatsapp";
  if (candidataWa !== atualWa) return candidataWa ? candidata : atual;
  const tAtual = atual.conversationLastMessageAt?.getTime() ?? 0;
  const tCandidata = candidata.conversationLastMessageAt?.getTime() ?? 0;
  return tCandidata > tAtual ? candidata : atual;
}

export function deduplicarCardsPorLead<T extends LinhaBoard>(rows: readonly T[]): T[] {
  const porLead = new Map<string, T>();
  for (const row of rows) {
    const atual = porLead.get(row.lead.id);
    porLead.set(row.lead.id, atual ? preferir(atual, row) : row);
  }
  return [...porLead.values()];
}
