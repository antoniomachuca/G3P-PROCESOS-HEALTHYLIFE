import type { EventStore } from "../domain/event-store.ts";
import { iniciarProgramadorPeriodico, type OpcionesProgramadorPeriodico } from "./programador-periodico.ts";

export const INTERVALO_ASISTENCIAS_MS = 60_000;

export type OpcionesProgramadorAsistencias = Omit<OpcionesProgramadorPeriodico, "etiqueta">;

export function iniciarProgramadorAsistencias(opciones: OpcionesProgramadorAsistencias): () => void {
  return iniciarProgramadorPeriodico({ ...opciones, etiqueta: "asistencias", intervaloMs: INTERVALO_ASISTENCIAS_MS });
}

export function crearCicloAsistencias(eventStore: EventStore): (ahora: Date) => void {
  return (ahora) => {
    const actualizadas = eventStore.marcarNoPresentados(ahora);
    if (actualizadas > 0) {
      console.log(`[asistencias] reservas marcadas como no presentadas: ${actualizadas}`);
    }
  };
}
