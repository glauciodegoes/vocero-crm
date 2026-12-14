import { describe, expect, it, vi } from "vitest";
import { ensurePageWebhookSubscription } from "@/server/messenger/page-subscription";

describe("ensurePageWebhookSubscription", () => {
  it("assina messages e leadgen na Página", async () => {
    const request = vi.fn(async () => ({ success: true }));
    await ensurePageWebhookSubscription("123", "token-teste", request as never);
    expect(request).toHaveBeenCalledWith("123/subscribed_apps", {
      method: "POST",
      token: "token-teste",
      body: { subscribed_fields: "messages,leadgen" },
    });
  });

  it("falha se a Meta não confirmar", async () => {
    const request = vi.fn(async () => ({ success: false }));
    await expect(
      ensurePageWebhookSubscription("123", "token-teste", request as never)
    ).rejects.toThrow(/messages\/leadgen/);
  });
});
