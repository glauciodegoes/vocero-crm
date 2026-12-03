import { describe, expect, it, vi } from "vitest";

// Sin base de datos: estas reglas se prueban antes de cualquier consulta.
vi.mock("@/lib/db", () => ({
  getDb: () => {
    throw new Error("no debe tocar la base");
  },
  schema: new Proxy({}, { get: () => ({}) }),
}));

describe("P0 Sophia: enlace de videollamada", () => {
  it("solo acepta una URL https absoluta", async () => {
    const { enlaceValido } = await import("@/server/agenda/service");
    expect(enlaceValido(null)).toBe(false);
    expect(enlaceValido("")).toBe(false);
    expect(enlaceValido("   ")).toBe(false);
    expect(enlaceValido("no es una url")).toBe(false);
    expect(enlaceValido("http://meet.ejemplo.com/sala")).toBe(false);
    expect(enlaceValido("https://meet.ejemplo.com/sala")).toBe(true);
  });
});

describe("P0 Sophia: transición a Negociación", () => {
  it("Negociação exige reunión realizada; las demás etapas no", async () => {
    const { exigeReunionRealizada } = await import("@/server/bot/stage");
    expect(exigeReunionRealizada("Negociação")).toBe(true);
    expect(exigeReunionRealizada("Negociacao")).toBe(true);
    expect(exigeReunionRealizada("NEGOCIAÇÃO")).toBe(true);
    expect(exigeReunionRealizada("Diagnóstico")).toBe(false);
    expect(exigeReunionRealizada("Proposta enviada")).toBe(false);
  });
});

describe("P0 Sophia: cancelar exige confirmación", () => {
  it("sin confirmación explícita rechaza antes de tocar la base", async () => {
    const { cancelForConversation, BookingError } = await import("@/server/agenda/service");
    const promise = cancelForConversation({
      organizationId: "org_1",
      conversationId: "cv_1",
      selectionToken: "bk_1",
      confirmation: false,
    });
    await expect(promise).rejects.toBeInstanceOf(BookingError);
    await promise.catch((err) => expect(err.code).toBe("confirmation_required"));
  });
});
