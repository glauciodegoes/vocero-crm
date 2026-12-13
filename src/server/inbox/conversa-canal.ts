/**
 * GD5 13/12/2026 — uma conversa real por canal e contato (índice único
 * `conversation_org_contact_channel_real_uq`). Quem preencheu o formulário e
 * depois chama no WhatsApp tem DUAS conversas legítimas.
 *
 * A resolução precisa filtrar pelo canal da mensagem: sem filtro, o
 * `limit 1` devolvia a conversa do formulário para uma mensagem de
 * WhatsApp — a mensagem caía no fio errado, sem envio e com a IA desligada,
 * ou seja, o lead era engolido em silêncio.
 *
 * Nunca devolve conversa de outro canal e nunca "converte" formulário em
 * WhatsApp: sem conversa do canal, quem chama cria uma nova. Fundir os
 * históricos formulário+WhatsApp num fio só é decisão de produto pendente;
 * até lá, nenhuma mensagem se perde.
 */
export function escolherConversaDoCanal<T extends { channel: string }>(
  conversas: readonly T[],
  channel: string
): T | undefined {
  return conversas.find((c) => c.channel === channel);
}
