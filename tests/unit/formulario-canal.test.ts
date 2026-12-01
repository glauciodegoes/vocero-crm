import { describe, expect, it } from "vitest";
import { CHANNEL_LABEL } from "@/lib/channels";
import { capabilitiesFor, windowMsFor } from "@/server/channels/capabilities";

describe("canal do formulário do site", () => {
  it("tem rótulo próprio", () => {
    expect(CHANNEL_LABEL.formulario).toBe("Formulário do site");
  });

  it("não tem envio: sem tope de mensagens, sem mídia, sem citações, sem janela", () => {
    const caps = capabilitiesFor("formulario");
    expect(caps.maxOutboundPerWindow).toBe(0);
    expect(caps.outboundMedia).toBe(false);
    expect(caps.quoteReplies).toBe(false);
    expect(caps.structuredMessages).toBe(false);
    expect(caps.outsideWindow).toBe("none");
    expect(windowMsFor("formulario")).toBe(Number.POSITIVE_INFINITY);
  });
});
