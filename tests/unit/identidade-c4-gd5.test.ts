import { describe, expect, it } from "vitest";
import { GD5_SIMBOLO, isGd5Name, isVoceroName } from "@/lib/brand";
import { faviconHref } from "@/lib/favicon";

describe("identidade C4 da GD5 no CRM", () => {
  it("reconhece o nome GD5 e não confunde Vocero nem outros", () => {
    for (const nome of ["GD5 CRM", "gd5 ads", " GD5 "]) expect(isGd5Name(nome)).toBe(true);
    for (const nome of ["Vocero", "Presença 360", "XGD5", ""]) expect(isGd5Name(nome)).toBe(false);
    expect(isVoceroName("GD5 CRM")).toBe(false);
  });
  it("o favicon da GD5 é o símbolo oficial mesmo com ícone antigo enviado", () => {
    const antigo = { name: "GD5 CRM", accent: "#ffffff", favicon: { mime: "image/webp", version: 1796212071903 } };
    expect(faviconHref(antigo)).toBe(`${GD5_SIMBOLO}?v=c4`);
    expect(faviconHref({ ...antigo, favicon: null })).toBe(`${GD5_SIMBOLO}?v=c4`);
  });
  it("outras marcas mantêm o favicon white-label", () => {
    expect(faviconHref({ name: "Outra Marca", accent: "#0d5bff", favicon: null })).toMatch(/^\/api\/branding\/favicon\?v=/);
  });
});
