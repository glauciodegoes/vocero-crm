import { describe, expect, it } from "vitest";
import {
  lerConfigPrimeiroContato,
  lembretesReuniaoVencidos,
  marcosVencidos,
  prontidaoTemplate,
  textoAlertaLead,
} from "@/server/formulario/primeiro-contato-config";

describe("primeiro contato do lead de formulário", () => {
  it("config padrão ligada, SLA 4h, cadência 4/24/72 e reunião 24/2", () => {
    const c = lerConfigPrimeiroContato({});
    expect(c.ativo).toBe(true);
    expect(c.slaHoras).toBe(4);
    expect(c.cadenciaHoras).toEqual([4, 24, 72]);
    expect(c.reuniaoLembreteHoras).toEqual([2, 24]);
  });

  it("desligável e configurável por ambiente, ignorando lixo", () => {
    const c = lerConfigPrimeiroContato({
      FORM_LEAD_ALERTS: "off",
      FORM_LEAD_SLA_HORAS: "2",
      FORM_LEAD_CADENCIA_HORAS: "72, 4,abc,-1,4",
      FORM_LEAD_TEMPLATE: "boas_vindas",
    });
    expect(c.ativo).toBe(false);
    expect(c.slaHoras).toBe(2);
    expect(c.cadenciaHoras).toEqual([4, 72]);
    expect(c.templatePreferido).toBe("boas_vindas");
  });

  it("marcos vencidos só depois do prazo", () => {
    const recebido = new Date("2026-12-13T10:00:00Z");
    expect(marcosVencidos(recebido, new Date("2026-12-13T13:59:00Z"), [4, 24])).toEqual([]);
    expect(marcosVencidos(recebido, new Date("2026-12-14T11:00:00Z"), [4, 24, 72])).toEqual([4, 24]);
  });

  it("lembrete de reunião só antes do horário", () => {
    const reuniao = new Date("2026-12-15T14:00:00Z");
    expect(lembretesReuniaoVencidos(reuniao, new Date("2026-12-13T14:00:00Z"), [24, 2])).toEqual([]);
    expect(lembretesReuniaoVencidos(reuniao, new Date("2026-12-14T15:00:00Z"), [24, 2])).toEqual([24]);
    expect(lembretesReuniaoVencidos(reuniao, new Date("2026-12-15T15:00:00Z"), [24, 2])).toEqual([]);
  });

  it("template só fica pronto com aprovado + consentimento + telefone", () => {
    const base = {
      templatesAprovados: ["boas_vindas"],
      templatePreferido: null,
      consent: { campaigns: true, privacy_acknowledged: true },
      telefone: "5521999999999",
    };
    expect(prontidaoTemplate(base)).toEqual({ pronto: true, template: "boas_vindas" });
    expect(prontidaoTemplate({ ...base, templatesAprovados: [] })).toEqual({
      pronto: false,
      motivo: "sem_template_aprovado",
    });
    expect(
      prontidaoTemplate({ ...base, consent: { privacy_acknowledged: true, campaigns: false } })
    ).toEqual({ pronto: false, motivo: "sem_consentimento" });
    expect(prontidaoTemplate({ ...base, telefone: null })).toEqual({
      pronto: false,
      motivo: "sem_telefone",
    });
  });

  it("alerta diz que nada foi enviado e qual é a pendência", () => {
    const texto = textoAlertaLead({
      submissionId: "sub-123",
      nome: "Maria",
      empresa: "Loja X",
      email: null,
      telefone: "5521999999999",
      origem: "instagram",
      recebidoEm: new Date("2026-12-13T10:00:00Z"),
      slaHoras: 4,
      prontidao: { pronto: false, motivo: "sem_template_aprovado" },
    });
    expect(texto).toContain("[primeiro-contato:sub-123]");
    expect(texto).toContain("SLA de primeira resposta: 4h");
    expect(texto).toContain("Nada foi enviado");
    expect(texto).toContain("template aprovado");
  });
});
