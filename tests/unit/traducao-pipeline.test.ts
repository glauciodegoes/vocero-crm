import { describe, expect, it } from "vitest";
import { PT } from "@/i18n/pt-BR";
import { ES } from "@/i18n/es-ES";
import { EN } from "@/i18n/en-US";
import { fichaLabel, fichaValueText } from "@/lib/ficha";

const CHAVES_NOVAS = Object.keys(PT).filter((k) => /^(trato|ficha|pipeline|comum)\./.test(k));

describe("chaves do card e do pipeline", () => {
  it("existem nos três idiomas", () => {
    for (const k of CHAVES_NOVAS) {
      expect(ES, `es-ES sem ${k}`).toHaveProperty([k]);
      expect(EN, `en-US sem ${k}`).toHaveProperty([k]);
    }
    expect(CHAVES_NOVAS.length).toBeGreaterThan(30);
  });

  it("português não contém a palavra-chave espanhola de ação", () => {
    for (const k of CHAVES_NOVAS) {
      expect(PT[k as keyof typeof PT], k).not.toMatch(/\b(Guardar|Quitar|Agregar|Cerrar|Sin monto|captúralo)\b/);
    }
  });
});

describe("rótulos da ficha", () => {
  it("traduz as chaves do diagnóstico sem alterar a chave guardada", () => {
    expect(fichaLabel("diagnostico_orcamento")).toBe("Orçamento");
    expect(fichaLabel("diagnostico_submissao")).toBe("Identificador da solicitação");
  });
  it("chaves desconhecidas continuam legíveis", () => {
    expect(fichaLabel("dolor_principal")).toBe("Dolor principal");
  });
  it("booleanos em Sim/Não", () => {
    expect(fichaValueText(true)).toBe("Sim");
    expect(fichaValueText(false)).toBe("Não");
  });
});
