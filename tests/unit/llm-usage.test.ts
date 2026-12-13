import { describe, expect, it, vi } from "vitest";

/**
 * GD5 — Medição de custo da Sophia (`llm_usage`): parse de tokens da
 * resposta do provedor, classificação de origem (Laboratório separado),
 * agregação diária/por conversa e a garantia de que registrar nunca
 * quebra a resposta.
 */

const insertValues = vi.hoisted(() =>
  vi.fn(async (_linha: Record<string, unknown>) => {})
);
const dbQuebra = vi.hoisted(() => ({ quebra: false }));
vi.mock("@/lib/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...original,
    getDb: () => {
      if (dbQuebra.quebra) throw new Error("banco fora");
      return {
        insert: () => ({ values: insertValues }),
        select: () => ({
          from: () => ({
            innerJoin: () => ({
              where: () => ({
                orderBy: () => ({ limit: async () => [] }),
              }),
            }),
          }),
        }),
      };
    },
  };
});

import {
  alertaCota,
  classificarOrigemProxy,
  montarResumoUso,
  parseModeloPedido,
  parseUsoResposta,
  registrarUsoLlm,
} from "@/server/ai/usage";

describe("parseUsoResposta", () => {
  it("lê modelo e tokens do formato OpenAI/OpenRouter", () => {
    const uso = parseUsoResposta(
      JSON.stringify({
        model: "modelo/free",
        usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
      })
    );
    expect(uso).toEqual({
      modelo: "modelo/free",
      tokensEntrada: 120,
      tokensSaida: 30,
      tokensTotal: 150,
    });
  });

  it("aceita input_tokens/output_tokens e soma o total ausente", () => {
    const uso = parseUsoResposta(
      JSON.stringify({ usage: { input_tokens: 10, output_tokens: 5 } })
    );
    expect(uso.tokensTotal).toBe(15);
  });

  it("sem usage ou corpo ilegível devolve nulls, nunca zero inventado", () => {
    expect(parseUsoResposta('{"choices":[]}').tokensTotal).toBeNull();
    expect(parseUsoResposta("não é json")).toEqual({
      modelo: null,
      tokensEntrada: null,
      tokensSaida: null,
      tokensTotal: null,
    });
  });
});

describe("classificarOrigemProxy", () => {
  it("turno real é sophia; rota de áudio é transcricao", () => {
    expect(classificarOrigemProxy("chat/completions", false)).toBe("sophia");
    expect(classificarOrigemProxy("audio/transcriptions", false)).toBe(
      "transcricao"
    );
  });

  it("conversa de teste é laboratorio, mesmo transcrevendo", () => {
    expect(classificarOrigemProxy("chat/completions", true)).toBe("laboratorio");
    expect(classificarOrigemProxy("audio/transcriptions", true)).toBe(
      "laboratorio"
    );
  });

  it("sem atribuição não vira laboratório por chute", () => {
    expect(classificarOrigemProxy("chat/completions", null)).toBe("sophia");
  });
});

describe("parseModeloPedido", () => {
  it("lê o modelo do corpo e tolera corpo inválido", () => {
    expect(parseModeloPedido('{"model":"m/uno"}')).toBe("m/uno");
    expect(parseModeloPedido("multipart...")).toBeNull();
  });
});

describe("alertaCota", () => {
  it("faixas 70/90/esgotado", () => {
    expect(alertaCota(null)).toBeNull();
    expect(alertaCota(69)).toBeNull();
    expect(alertaCota(70)).toBe("70");
    expect(alertaCota(89)).toBe("70");
    expect(alertaCota(90)).toBe("90");
    expect(alertaCota(100)).toBe("esgotado");
  });
});

describe("montarResumoUso", () => {
  const resumo = montarResumoUso({
    porOrigem: [
      {
        origem: "sophia",
        requisicoes: 10,
        tokensEntrada: 1000,
        tokensSaida: 500,
        tokensTotal: 1500,
        latenciaMediaMs: 2000,
        conversas: 4,
      },
      {
        origem: "transcricao",
        requisicoes: 2,
        tokensEntrada: null,
        tokensSaida: null,
        tokensTotal: null,
        latenciaMediaMs: 1000,
        conversas: 1,
      },
      {
        origem: "laboratorio",
        requisicoes: 6,
        tokensEntrada: 600,
        tokensSaida: 300,
        tokensTotal: 900,
        latenciaMediaMs: 500,
        conversas: 3,
      },
      {
        origem: "juiz",
        requisicoes: 3,
        tokensEntrada: 300,
        tokensSaida: 100,
        tokensTotal: 400,
        latenciaMediaMs: 800,
        conversas: 0,
      },
    ],
    conversasAtendidas: 4,
    porDia: [
      { dia: "2026-12-12", origem: "sophia", requisicoes: 5 },
      { dia: "2026-12-13", origem: "sophia", requisicoes: 10 },
      { dia: "2026-12-13", origem: "laboratorio", requisicoes: 6 },
    ],
    porConversa: [{ conversationId: "cv_1", requisicoes: 4, tokensTotal: 600 }],
    cota: {
      provedor: "OpenRouter",
      modelo: "m/free",
      fonte: "openrouter",
      periodo: "dia_utc",
      usado: 46,
      limite: 50,
      restante: 4,
      percentual: 92,
      nivel: "laranja",
      atualizadoEm: "2026-12-13T21:00:00.000Z",
    },
  });

  it("hoje soma tudo, com Laboratório e juiz separados por origem", () => {
    expect(resumo.hoje.requisicoes).toBe(21);
    expect(resumo.hoje.porOrigem).toEqual({
      sophia: 10,
      transcricao: 2,
      laboratorio: 6,
      juiz: 3,
    });
    expect(resumo.laboratorio).toEqual({ requisicoes: 6, conversas: 3 });
  });

  it("média por conversa só conta atendimento (sophia+transcrição)", () => {
    expect(resumo.atendimento.conversasAtendidas).toBe(4);
    expect(resumo.atendimento.requisicoes).toBe(12);
    expect(resumo.atendimento.mediaRequisicoesPorConversa).toBe(3);
    expect(resumo.atendimento.mediaTokensPorConversa).toBe(375);
  });

  it("agregação diária ordenada e alerta de cota em 90%", () => {
    expect(resumo.ultimos7Dias.map((d) => d.dia)).toEqual([
      "2026-12-12",
      "2026-12-13",
    ]);
    expect(resumo.ultimos7Dias[1]?.total).toBe(16);
    expect(resumo.cota.alerta).toBe("90");
    expect(resumo.cota.restante).toBe(4);
  });

  it("sem conversa atendida, média é null (nunca 0)", () => {
    const vazio = montarResumoUso({
      porOrigem: [],
      conversasAtendidas: 0,
      porDia: [],
      porConversa: [],
      cota: null,
    });
    expect(vazio.atendimento.mediaRequisicoesPorConversa).toBeNull();
    expect(vazio.hoje.tokensTotal).toBeNull();
    expect(vazio.cota.alerta).toBeNull();
  });
});

describe("registrarUsoLlm", () => {
  it("grava a linha com origem classificada e sem conversa chutada", async () => {
    insertValues.mockClear();
    await registrarUsoLlm({
      organizationId: "org_1",
      ruta: "chat/completions",
      modelo: "m/uno",
      tokensEntrada: 10,
      tokensSaida: 5,
      tokensTotal: 15,
      httpStatus: 200,
      latenciaMs: 123,
    });
    expect(insertValues).toHaveBeenCalledTimes(1);
    const linha = insertValues.mock.calls[0]?.[0] ?? {};
    expect(linha.origin).toBe("sophia");
    expect(linha.conversationId).toBeNull();
    expect(linha.attribution).toBe("sem_atribuicao");
    expect(linha.totalTokens).toBe(15);
  });

  it("falha ao registrar nunca lança (não quebra a resposta)", async () => {
    dbQuebra.quebra = true;
    try {
      await expect(
        registrarUsoLlm({
          organizationId: "org_1",
          origem: "juiz",
          modelo: "m/uno",
          httpStatus: 200,
          latenciaMs: 10,
        })
      ).resolves.toBeUndefined();
    } finally {
      dbQuebra.quebra = false;
    }
  });
});
