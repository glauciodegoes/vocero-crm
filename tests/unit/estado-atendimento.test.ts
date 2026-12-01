import { describe, expect, it } from "vitest";
import {
  COOLDOWN_PROVEDOR_MS,
  estadoAtendimento,
  precisaFallbackPorEspera,
  marcaErroProveedor,
  podeDevolverSophia,
} from "@/server/webchat/avisos";

const t = (ms: number) => new Date(1_700_000_000_000 + ms);

describe("estadoAtendimento", () => {
  it("IA ativa sem traspaso = sophia", () => {
    expect(
      estadoAtendimento({ aiEnabled: true, handoffAt: null, handoffReason: null, aiPausedUntil: null, operadorDepoisDoTraspaso: false, agora: t(0) })
    ).toBe("sophia");
  });

  it("falha do provedor em cooldown = sophia_indisponivel, nunca equipe", () => {
    const marca = marcaErroProveedor(t(0));
    expect(
      estadoAtendimento({ ...marca, operadorDepoisDoTraspaso: false, agora: t(1000) })
    ).toBe("sophia_indisponivel");
  });

  it("após o cooldown sem operador = aguardando_equipe", () => {
    const marca = marcaErroProveedor(t(0));
    expect(
      estadoAtendimento({ ...marca, operadorDepoisDoTraspaso: false, agora: t(COOLDOWN_PROVEDOR_MS + 1) })
    ).toBe("aguardando_equipe");
  });

  it("traspaso sem saída humana = aguardando_equipe (não 'com a equipe')", () => {
    expect(
      estadoAtendimento({ aiEnabled: false, handoffAt: t(0), handoffReason: "cliente", aiPausedUntil: null, operadorDepoisDoTraspaso: false, agora: t(5000) })
    ).toBe("aguardando_equipe");
  });

  it("operador respondeu depois do traspaso = equipe_em_andamento", () => {
    expect(
      estadoAtendimento({ aiEnabled: false, handoffAt: t(0), handoffReason: "cliente", aiPausedUntil: null, operadorDepoisDoTraspaso: true, agora: t(5000) })
    ).toBe("equipe_em_andamento");
  });
});

describe("podeDevolverSophia", () => {
  it("bloqueia a devolução durante o cooldown de falha", () => {
    const marca = marcaErroProveedor(t(0));
    expect(podeDevolverSophia({ aiPausedUntil: marca.aiPausedUntil, handoffReason: "error", agora: t(1000) })).toBe(false);
  });

  it("permite a devolução após o cooldown", () => {
    const marca = marcaErroProveedor(t(0));
    expect(podeDevolverSophia({ aiPausedUntil: marca.aiPausedUntil, handoffReason: "error", agora: t(COOLDOWN_PROVEDOR_MS + 1) })).toBe(true);
  });

  it("permite a devolução quando o traspaso não foi por falha", () => {
    expect(podeDevolverSophia({ aiPausedUntil: null, handoffReason: "cliente", agora: t(0) })).toBe(true);
  });
});

describe("precisaFallbackPorEspera após reativação da IA", () => {
  it("ignora entrada anterior à reativação (sem aviso imediato)", () => {
    expect(
      precisaFallbackPorEspera({ ultimaEntrada: t(0), ultimaSaida: null, aiEnabled: true, agora: t(200_000), iaReativadaEm: t(100_000) })
    ).toBe(false);
  });

  it("conta entrada posterior à reativação quando a espera passa", () => {
    expect(
      precisaFallbackPorEspera({ ultimaEntrada: t(150_000), ultimaSaida: null, aiEnabled: true, agora: t(150_000 + 90_000), iaReativadaEm: t(100_000) })
    ).toBe(true);
  });
});
