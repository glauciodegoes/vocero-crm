import { describe, expect, it } from "vitest";
import { canalDoFormulario, formularioUtm } from "@/server/card-detalhe";

describe("formularioUtm", () => {
  it("copia só os campos de rastreamento e ignora vazios", () => {
    const origem = { utm_source: "meta", utm_campaign: "  ", gclid: "G1", page_path: "/assessoria", consent: { x: 1 } };
    expect(formularioUtm(origem)).toEqual({ utm_source: "meta", gclid: "G1" });
  });
});

describe("canalDoFormulario", () => {
  it("usa utm_source e utm_medium quando existem", () => {
    expect(canalDoFormulario({ utm_source: "meta", utm_medium: "cpc" })).toBe("meta · cpc");
    expect(canalDoFormulario({ utm_source: "google" })).toBe("google");
  });
  it("sem UTM, o identificador de clique indica a plataforma", () => {
    expect(canalDoFormulario({ gclid: "abc" })).toBe("Google (clique)");
    expect(canalDoFormulario({ fbclid: "abc" })).toBe("Meta (clique)");
  });
  it("sem nada, devolve null", () => {
    expect(canalDoFormulario({ page_path: "/" })).toBeNull();
  });
});

import { escolherCanal } from "@/server/card-detalhe";

describe("escolherCanal", () => {
  it("prefere a origem de anúncio, depois a origem inicial, depois o rótulo da atividade", () => {
    expect(escolherCanal({ sourceAnuncio: "anuncio", origemInicial: "meta · cpc", rotuloAtividade: "Google (retorno)" })).toBe("anuncio");
    expect(escolherCanal({ sourceAnuncio: null, origemInicial: "meta · cpc", rotuloAtividade: "Google (retorno)" })).toBe("meta · cpc");
    expect(escolherCanal({ sourceAnuncio: null, origemInicial: null, rotuloAtividade: "WhatsApp" })).toBe("WhatsApp");
    expect(escolherCanal({ sourceAnuncio: null, origemInicial: null, rotuloAtividade: null })).toBeNull();
  });
});
