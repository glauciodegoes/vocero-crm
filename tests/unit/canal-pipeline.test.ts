import { describe, expect, it } from "vitest";
import { escolherConversaDoCanal } from "@/server/inbox/conversa-canal";
import { deduplicarCardsPorLead } from "@/server/pipeline/board-cards";

describe("formulário → WhatsApp (bug de canal)", () => {
  const conversas = [
    { id: "conv-form", channel: "formulario" },
    { id: "conv-wa", channel: "whatsapp" },
  ];

  it("mensagem de WhatsApp cai na conversa de WhatsApp, nunca na do formulário", () => {
    expect(escolherConversaDoCanal(conversas, "whatsapp")?.id).toBe("conv-wa");
  });

  it("ordem das linhas não importa", () => {
    expect(escolherConversaDoCanal([...conversas].reverse(), "whatsapp")?.id).toBe("conv-wa");
  });

  it("só formulário existente: não devolve a do formulário para WhatsApp (cria a do canal)", () => {
    expect(escolherConversaDoCanal([conversas[0]!], "whatsapp")).toBeUndefined();
  });

  it("canal formulário continua achando a sua conversa", () => {
    expect(escolherConversaDoCanal(conversas, "formulario")?.id).toBe("conv-form");
  });
});

describe("card duplicado no Pipeline", () => {
  const linha = (leadId: string, conversationId: string | null, channel: string | null, last: string | null) => ({
    lead: { id: leadId },
    conversationId,
    conversationChannel: channel,
    conversationLastMessageAt: last ? new Date(last) : null,
  });

  it("contato com conversa de formulário + WhatsApp aparece uma vez só", () => {
    const rows = [
      linha("l1", "conv-form", "formulario", "2026-12-13T10:00:00Z"),
      linha("l1", "conv-wa", "whatsapp", "2026-12-13T11:00:00Z"),
      linha("l2", null, null, null),
    ];
    const cards = deduplicarCardsPorLead(rows);
    expect(cards).toHaveLength(2);
    expect(cards[0]?.conversationId).toBe("conv-wa");
    expect(cards[1]?.conversationId).toBeNull();
  });

  it("prefere a conversa respondível (WhatsApp) mesmo se o formulário for mais recente", () => {
    const rows = [
      linha("l1", "conv-wa", "whatsapp", "2026-12-13T10:00:00Z"),
      linha("l1", "conv-form", "formulario", "2026-12-13T12:00:00Z"),
    ];
    expect(deduplicarCardsPorLead(rows)[0]?.conversationId).toBe("conv-wa");
  });

  it("sem WhatsApp, fica a conversa mais recente", () => {
    const rows = [
      linha("l1", "conv-form", "formulario", "2026-12-13T10:00:00Z"),
      linha("l1", "conv-ig", "instagram", "2026-12-13T12:00:00Z"),
    ];
    expect(deduplicarCardsPorLead(rows)[0]?.conversationId).toBe("conv-ig");
  });
});
