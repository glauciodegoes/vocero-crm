import { agendaEnabled } from "@/server/agenda/flag";

/**
 * Capacidad `agenda_v2` para el cerebro (Nea). Anunciarla activa el contrato
 * que usa listar, reagendar y cancelar con token de selección y confirmación.
 * Apagada por defecto: se enciende con AGENDA_V2=1 solo después de homologar
 * en staging. Sin la agenda de la instancia, nunca se anuncia.
 */
export function capacidadesDelAgente(): string[] {
  return agendaEnabled() && process.env.AGENDA_V2 === "1" ? ["agenda_v2"] : [];
}
