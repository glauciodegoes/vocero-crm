import { describe, expect, it } from "vitest";
import { decidirCiclo } from "@/server/ciclos";

const T = (iso: string) => new Date(iso);

describe("decidirCiclo (ciclos comerciais)", () => {
  it("sin historial abre un ciclo", () => {
    expect(decidirCiclo({ aberto: null, ultimo: null }, T("2026-12-04T10:00:00Z"))).toEqual({ accion: "abrir" });
  });
  it("con ciclo abierto deduplica por oportunidad", () => {
    expect(decidirCiclo({ aberto: { id: "ciclo_a" }, ultimo: { id: "ciclo_a", fechadoEm: null } }, T("2026-12-04T10:00:00Z")))
      .toEqual({ accion: "anexar", cicloId: "ciclo_a" });
  });
  it("una solicitud posterior al cierre abre un ciclo nuevo y conserva el anterior", () => {
    expect(decidirCiclo({ aberto: null, ultimo: { id: "ciclo_viejo", fechadoEm: T("2026-11-01T00:00:00Z") } }, T("2026-12-04T10:00:00Z")))
      .toEqual({ accion: "abrir" });
  });
  it("una llegada anterior al cierre (envío atrasado) queda en el ciclo cerrado", () => {
    expect(decidirCiclo({ aberto: null, ultimo: { id: "ciclo_viejo", fechadoEm: T("2026-11-01T00:00:00Z") } }, T("2026-10-30T00:00:00Z")))
      .toEqual({ accion: "anexar", cicloId: "ciclo_viejo" });
  });
});
