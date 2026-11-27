import type { Evento, Reserva } from "./modelo.ts";

/** HU-18 / G3P-84: el recordatorio se envía cuando faltan 24 h o menos para el inicio. */
export const ANTELACION_RECORDATORIO_MS = 24 * 60 * 60 * 1000;

/**
 * Un evento está en la ventana de recordatorio si sigue `abierta` y
 * `inicio − 24 h ≤ ahora < inicio`. Un `inicio` que no se puede leer no entra nunca.
 */
export function estaEnVentanaDeRecordatorio(
  evento: Pick<Evento, "inicio" | "estado">,
  ahora: Date = new Date(),
): boolean {
  if (evento.estado !== "abierta") {
    return false;
  }
  const inicio = new Date(evento.inicio).getTime();
  if (Number.isNaN(inicio)) {
    return false;
  }
  const instante = ahora.getTime();
  return inicio - ANTELACION_RECORDATORIO_MS <= instante && instante < inicio;
}

/**
 * Devuelve un par evento/reserva por cada reserva `confirmada` de un evento en la ventana,
 * saltando las reservas cuyo id ya está en `yaAvisadas`.
 */
export function seleccionarReservasPendientes(
  eventos: Evento[],
  reservasDe: (eventoId: string) => Reserva[],
  ahora: Date = new Date(),
  yaAvisadas: ReadonlySet<string> = new Set(),
): { evento: Evento; reserva: Reserva }[] {
  const pendientes: { evento: Evento; reserva: Reserva }[] = [];
  for (const evento of eventos) {
    if (!estaEnVentanaDeRecordatorio(evento, ahora)) {
      continue;
    }
    for (const reserva of reservasDe(evento.id)) {
      if (reserva.estado === "confirmada" && !yaAvisadas.has(reserva.id)) {
        pendientes.push({ evento, reserva });
      }
    }
  }
  return pendientes;
}
