import { describe, expect, it } from "vitest";
import {
  dataRecebimento,
  extrairEventosLeadgen,
  leadAdsAtivo,
  mapearRespostas,
  montarAnswersLeadAds,
  montarConsentLeadAds,
  montarSourceLeadAds,
  normalizarTelefone,
  paginasLeadgen,
  submissionIdLeadAds,
} from "@/server/formulario/meta-lead-ads-parse";
import { textoAlertaLead } from "@/server/formulario/primeiro-contato-config";
import { resolverOrganizacion } from "@/server/webhooks/organizacion";

const PAGINA = "109283746512345";
const LEADGEN = "987654321098765";

function payloadLeadgen(over: Record<string, unknown> = {}) {
  return {
    object: "page",
    entry: [
      {
        id: PAGINA,
        time: 1_770_000_000,
        changes: [
          {
            field: "leadgen",
            value: {
              leadgen_id: LEADGEN,
              page_id: PAGINA,
              form_id: "120210000000003",
              ad_id: "120210000000002",
              adgroup_id: "120210000000001",
              created_time: 1_770_000_000,
              ...over,
            },
          },
        ],
      },
    ],
  };
}

describe("Meta Lead Ads · extração do webhook leadgen", () => {
  it("extrai IDs do payload da Página (strings e números)", () => {
    const [evt] = extrairEventosLeadgen(payloadLeadgen());
    expect(evt).toMatchObject({
      leadgenId: LEADGEN,
      pageId: PAGINA,
      formId: "120210000000003",
      adId: "120210000000002",
      adgroupId: "120210000000001",
    });
    expect(evt?.criadoEm?.getTime()).toBe(1_770_000_000_000);

    const [numerico] = extrairEventosLeadgen(
      payloadLeadgen({ leadgen_id: 12345, page_id: 67890 })
    );
    expect(numerico?.leadgenId).toBe("12345");
    expect(numerico?.pageId).toBe("67890");
  });

  it("ignora outro objeto, outro campo e evento sem leadgen_id", () => {
    expect(extrairEventosLeadgen({ object: "instagram", entry: [] })).toEqual([]);
    expect(extrairEventosLeadgen(null)).toEqual([]);
    expect(extrairEventosLeadgen("lixo")).toEqual([]);
    const semId = payloadLeadgen({ leadgen_id: undefined });
    expect(extrairEventosLeadgen(semId)).toEqual([]);
    const feed = payloadLeadgen();
    feed.entry[0]!.changes[0]!.field = "feed";
    expect(extrairEventosLeadgen(feed)).toEqual([]);
  });

  it("páginas do leadgen resolvem a organização (evento guardado, com retry)", async () => {
    expect(paginasLeadgen(payloadLeadgen())).toEqual([PAGINA]);
    const buscadores = {
      porPhoneNumberId: async () => null,
      porWabaId: async () => null,
      porIgUserId: async () => null,
      porPageId: async (id: string) =>
        id === PAGINA ? { organizationId: "org_gd5" } : null,
      porCuentaZernio: async () => null,
    };
    await expect(
      resolverOrganizacion("meta_messenger", payloadLeadgen(), buscadores)
    ).resolves.toBe("org_gd5");
  });

  it("submissionId é estável por leadgen_id (idempotência)", () => {
    expect(submissionIdLeadAds(LEADGEN)).toBe(`meta-lead-${LEADGEN}`);
    expect(leadAdsAtivo({})).toBe(true);
    expect(leadAdsAtivo({ META_LEAD_ADS: "off" })).toBe(false);
  });
});

describe("Meta Lead Ads · respostas do formulário instantâneo", () => {
  const fieldData = [
    { name: "full_name", values: ["Maria da Silva"] },
    { name: "email", values: ["Maria@Loja.com.br"] },
    { name: "phone_number", values: ["+55 21 99999-8888"] },
    { name: "company_name", values: ["Loja X"] },
    { name: "qual_o_segmento_do_seu_negocio", values: ["Varejo"] },
    { name: "principal_desafio_hoje", values: ["Poucos clientes"] },
  ];

  it("mapeia padrão + personalizadas sem perder campo nenhum", () => {
    const r = mapearRespostas(fieldData);
    expect(r.nome).toBe("Maria da Silva");
    expect(r.email).toBe("maria@loja.com.br");
    expect(r.telefone).toBe("5521999998888");
    expect(r.empresa).toBe("Loja X");
    expect(r.qualificacao).toEqual({ segment: "Varejo", goal: "Poucos clientes" });
    expect(r.personalizadas).toEqual({
      qual_o_segmento_do_seu_negocio: "Varejo",
      principal_desafio_hoje: "Poucos clientes",
    });
    expect(Object.keys(r.campos)).toHaveLength(6);
    const answers = montarAnswersLeadAds(r);
    expect(answers).toMatchObject({
      name: "Maria da Silva",
      phone: "5521999998888",
      segment: "Varejo",
      goal: "Poucos clientes",
    });
  });

  it("nome partido, e-mail inválido e campo vazio não quebram", () => {
    const r = mapearRespostas([
      { name: "first_name", values: ["João"] },
      { name: "last_name", values: ["Souza"] },
      { name: "email", values: ["não-é-email"] },
      { name: "phone_number", values: [""] },
    ]);
    expect(r.nome).toBe("João Souza");
    expect(r.email).toBeNull();
    expect(r.telefone).toBeNull();
    expect(mapearRespostas(undefined).campos).toEqual({});
  });

  it("telefone: com código do país, local BR e lixo", () => {
    expect(normalizarTelefone("+55 (21) 99999-8888")).toBe("5521999998888");
    expect(normalizarTelefone("21 99999-8888")).toBe("5521999998888");
    expect(normalizarTelefone("021 3333-4444")).toBe("552133334444");
    expect(normalizarTelefone("0055 21 99999-8888")).toBe("5521999998888");
    expect(normalizarTelefone("123")).toBeNull();
    expect(normalizarTelefone(null)).toBeNull();
  });
});

describe("Meta Lead Ads · origem, consentimento e SLA", () => {
  const [evento] = extrairEventosLeadgen(payloadLeadgen());
  const lead = {
    id: LEADGEN,
    created_time: "2026-12-14T13:00:00+0000",
    ad_id: "120210000000002",
    ad_name: "Anúncio A — estático",
    adset_id: "120210000000001",
    adset_name: "RJ 28-55",
    campaign_id: "120210000000000",
    campaign_name: "GD5 — Diagnóstico",
    form_id: "120210000000003",
    platform: "ig",
    is_organic: false,
  };

  it("source traz UTM estruturado + IDs da Meta (Origens/painel enxergam)", () => {
    const source = montarSourceLeadAds(evento!, lead);
    expect(source).toMatchObject({
      canal_captacao: "meta_lead_ads",
      utm_source: "meta",
      utm_medium: "lead_ads",
      utm_campaign: "GD5 — Diagnóstico",
      utm_content: "Anúncio A — estático",
      utm_term: "RJ 28-55",
      form_id: "120210000000003",
      leadgen_id: LEADGEN,
      page_id: PAGINA,
      campaign_id: "120210000000000",
    });
  });

  it("sem nome de campanha, usa o ID — nunca inventa nome", () => {
    const source = montarSourceLeadAds(evento!, { id: LEADGEN, campaign_id: "999" });
    expect(source.utm_campaign).toBe("999");
    expect(source.campaign_name).toBeUndefined();
  });

  it("consentimento: contato pedido, campanhas/promocional NÃO", () => {
    const consent = montarConsentLeadAds(evento!, new Date("2026-12-14T13:00:00Z"));
    expect(consent).toMatchObject({
      canal: "meta_lead_ads",
      contato_solicitado: true,
      campaigns: false,
      promotional: false,
      leadgen_id: LEADGEN,
    });
  });

  it("data de recebimento: Graph manda; absurdo cai para agora", () => {
    const agora = new Date("2026-12-14T13:05:00Z");
    expect(dataRecebimento(evento!, lead, agora).toISOString()).toBe(
      "2026-12-14T13:00:00.000Z"
    );
    expect(
      dataRecebimento(evento!, { created_time: "2030-01-01T00:00:00Z" }, agora)
    ).toEqual(agora);
  });

  it("alerta nomeia o Meta Lead Ads e diz que nada foi enviado", () => {
    const texto = textoAlertaLead({
      submissionId: submissionIdLeadAds(LEADGEN),
      nome: "Maria da Silva",
      empresa: "Loja X",
      email: "maria@loja.com.br",
      telefone: "5521999998888",
      origem: "Meta Lead Ads · campanha GD5 — Diagnóstico",
      canalLabel: "Meta Lead Ads",
      recebidoEm: new Date("2026-12-14T13:00:00Z"),
      slaHoras: 4,
      prontidao: { pronto: false, motivo: "sem_consentimento" },
    });
    expect(texto).toContain("Lead novo do Meta Lead Ads");
    expect(texto).toContain(`[primeiro-contato:meta-lead-${LEADGEN}]`);
    expect(texto).toContain("SLA de primeira resposta: 4h");
    expect(texto).toContain("Nada foi enviado");
  });
});
