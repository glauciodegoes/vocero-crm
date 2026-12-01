import { describe, expect, it } from "vitest";
import { aiMockAuthFailure } from "@/server/dev/ai-mock";

describe("aiMockAuthFailure (ensayo de límites)", () => {
  it("clave -cuota-429 simula 429 de cuota diaria", () => {
    const r = aiMockAuthFailure("Bearer sk-test-cuota-429");
    expect(r?.status).toBe(429);
    expect(r?.body.error.message).toContain("free-models-per-day");
  });
  it("clave normal no falla", () => {
    expect(aiMockAuthFailure("Bearer sk-test-ok")).toBeNull();
  });
  it("claves -invalid y -sin-saldo mantienen sus códigos", () => {
    expect(aiMockAuthFailure("Bearer x-invalid")?.status).toBe(401);
    expect(aiMockAuthFailure("Bearer x-sin-saldo")?.status).toBe(402);
  });
});
