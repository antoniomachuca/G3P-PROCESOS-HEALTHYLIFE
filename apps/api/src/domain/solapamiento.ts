import type { Evento } from "./modelo.ts";

// HU-16 / G3P-27 (G3P-105): detección de solapamiento horario con las reservas confirmadas del usuario.

export const MENSAJE_SOLAPAMIENTO = "Ya tienes una actividad reservada en este intervalo";

export type TramoHorario = Pick<Evento, "inicio" | "fin">;

/**
 * Comprueba si dos tramos horarios [inicio, fin) se solapan.
 * Dos actividades consecutivas (una acaba exactamente cuando empieza la otra, p. ej. 18:00-19:30 y 19:30-21:00)
 * NO se solapan. Compara timestamps ISO-8601 reales (independiente de la zona horaria escrita).
 */
export function seSolapanHorarios(a: TramoHorario, b: TramoHorario): boolean {
  const inicioA = Date.parse(a.inicio);
  const finA = Date.parse(a.fin);
  const inicioB = Date.parse(b.inicio);
  const finB = Date.parse(b.fin);

  if (
    !Number.isFinite(inicioA) ||
    !Number.isFinite(finA) ||
    !Number.isFinite(inicioB) ||
    !Number.isFinite(finB)
  ) {
    return false;
  }
  if (finA <= inicioA || finB <= inicioB) {
    return false;
  }

  return inicioA < finB && inicioB < finA;
}

/**
 * Devuelve el primer evento confirmado y activo del usuario cuyo horario se solapa con el evento objetivo.
 * Ignora el propio evento (su duplicidad se gestiona aparte) y los eventos que no estén abiertos
 * (cancelados o finalizados no bloquean el horario del deportista).
 */
export function buscarSolapamientoConfirmado(
  objetivo: Pick<Evento, "id" | "inicio" | "fin">,
  eventosConfirmados: readonly Evento[],
): Evento | undefined {
  return eventosConfirmados.find(
    (evento) =>
      evento.id !== objetivo.id &&
      evento.estado === "abierta" &&
      seSolapanHorarios(objetivo, evento),
  );
}
