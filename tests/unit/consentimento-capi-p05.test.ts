import { describe, expect, it } from "vitest";
import { motivoBloqueioConsentimento } from "@/server/attribution/conversions";

// Decisão P05: nenhum evento publicitário sem consentimento registrado e válido (campaigns e privacidade
// como `true` estrito). Ausente, inválido ou recusado bloqueia. A regra é pura e testada aqui sem banco.
describe("motivoBloqueioConsentimento (consentimento de campanhas)", () => {
  it("autoriza somente com privacidade e campanhas como true estrito", () => {
    expect(motivoBloqueioConsentimento({ privacy_acknowledged: true, campaigns: true, promotional: false })).toBeNull();
  });

  it("bloqueia quando campanhas foram recusadas", () => {
    expect(motivoBloqueioConsentimento({ privacy_acknowledged: true, campaigns: false })).toMatch(/campanhas/);
  });

  it("bloqueia quando o campo de campanhas está ausente", () => {
    expect(motivoBloqueioConsentimento({ privacy_acknowledged: true })).toMatch(/campanhas/);
  });

  it("bloqueia valores não booleanos (string 'true' não autoriza)", () => {
    expect(motivoBloqueioConsentimento({ privacy_acknowledged: true, campaigns: "true" })).toMatch(/campanhas/);
    expect(motivoBloqueioConsentimento({ privacy_acknowledged: "true", campaigns: true })).toMatch(/privacidade/);
    expect(motivoBloqueioConsentimento({ privacy_acknowledged: 1, campaigns: 1 })).toMatch(/privacidade/);
  });

  it("bloqueia privacidade não reconhecida mesmo com campanhas marcadas", () => {
    expect(motivoBloqueioConsentimento({ privacy_acknowledged: false, campaigns: true })).toMatch(/privacidade/);
  });

  it("bloqueia consentimento nulo ou indefinido", () => {
    expect(motivoBloqueioConsentimento(null)).toMatch(/privacidade/);
    expect(motivoBloqueioConsentimento(undefined)).toMatch(/privacidade/);
  });
});
