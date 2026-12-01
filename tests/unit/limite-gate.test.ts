import { describe, expect, it } from "vitest";
import {
  bloqueioDesde,
  bloqueioVigente,
  proximaMedianocheUtc,
  segundosHasta,
} from "@/server/bot/limite-gate";

// 1 de dezembro de 2026, 15:30 UTC
const AGORA = Date.UTC(2026, 11, 1, 15, 30, 0);
const MEIA_NOITE = Date.UTC(2026, 11, 2, 0, 0, 0);
const MARGEM = 60_000;

describe("proximaMedianocheUtc", () => {
  it("retorna a meia-noite UTC do dia seguinte", () => {
    expect(proximaMedianocheUtc(AGORA)).toBe(MEIA_NOITE);
  });
});

describe("bloqueioDesde", () => {
  it("cota diária esgotada bloqueia até a meia-noite UTC mais margem", () => {
    const b = bloqueioDesde({ categoria: "cuota_diaria_agotada", reintentarTrasSegundos: null }, AGORA);
    expect(b).toEqual({ categoria: "cuota_diaria_agotada", hastaMs: MEIA_NOITE + MARGEM });
  });

  it("usa X-RateLimit-Reset (epoch ms) quando coerente", () => {
    const reset = AGORA + 3 * 60 * 60 * 1000;
    const b = bloqueioDesde({ categoria: "cuota_diaria_agotada", reintentarTrasSegundos: null }, AGORA, String(reset));
    expect(b?.hastaMs).toBe(reset + MARGEM);
  });

  it("ignora X-RateLimit-Reset incoerente (no passado ou muito distante)", () => {
    const passado = AGORA - 1000;
    const longe = AGORA + 10 * 24 * 60 * 60 * 1000;
    const cat = { categoria: "cuota_diaria_agotada" as const, reintentarTrasSegundos: null };
    expect(bloqueioDesde(cat, AGORA, String(passado))?.hastaMs).toBe(MEIA_NOITE + MARGEM);
    expect(bloqueioDesde(cat, AGORA, String(longe))?.hastaMs).toBe(MEIA_NOITE + MARGEM);
  });

  it("limite temporal bloqueia pelo Retry-After", () => {
    const b = bloqueioDesde({ categoria: "limite_temporal", reintentarTrasSegundos: 30 }, AGORA);
    expect(b).toEqual({ categoria: "limite_temporal", hastaMs: AGORA + 30_000 });
  });

  it("resposta que não é limite não gera bloqueio", () => {
    expect(bloqueioDesde({ categoria: "no_es_limite", reintentarTrasSegundos: null }, AGORA)).toBeNull();
  });
});

describe("bloqueioVigente e segundosHasta", () => {
  it("vigente antes do fim e expirado depois", () => {
    const b = { categoria: "limite_temporal" as const, hastaMs: AGORA + 30_000 };
    expect(bloqueioVigente(b, AGORA + 29_999)).toBe(true);
    expect(bloqueioVigente(b, AGORA + 30_000)).toBe(false);
    expect(bloqueioVigente(null, AGORA)).toBe(false);
  });

  it("segundos restantes nunca são menores que 1", () => {
    const b = { categoria: "limite_temporal" as const, hastaMs: AGORA + 500 };
    expect(segundosHasta(b, AGORA)).toBe(1);
    expect(segundosHasta({ ...b, hastaMs: AGORA + 30_000 }, AGORA)).toBe(30);
  });
});
