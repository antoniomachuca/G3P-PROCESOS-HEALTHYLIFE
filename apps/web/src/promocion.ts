import type { Evento, ReservaUsuario } from "./tipos";

/**
 * HU-15 / G3P-121: detecta qué actividades han pasado de estado "en_espera" a "confirmada"
 * entre dos instantáneas del mapa de inscripciones del usuario.
 */
export function detectarPromocionesDesdeEspera(
  anteriores: Record<string, ReservaUsuario>,
  actuales: Record<string, ReservaUsuario>,
): string[] {
  const promovidos: string[] = [];
  for (const [eventoId, reservaActual] of Object.entries(actuales)) {
    if (anteriores[eventoId]?.estado === "en_espera" && reservaActual.estado === "confirmada") {
      promovidos.push(eventoId);
    }
  }
  return promovidos;
}

/**
 * Combina las reservas devueltas por la API con el estado local previo para:
 * 1) sustituir de forma autoritativa "en_espera" por "confirmada" cuando hubo promoción,
 * 2) conservar el distintivo `promovida` mientras la reserva siga confirmada, y
 * 3) informar de los eventos recién promovidos en esta sincronización.
 */
export function combinarReservasConPromocion(
  anteriores: Record<string, ReservaUsuario>,
  actuales: Record<string, ReservaUsuario>,
): { reservas: Record<string, ReservaUsuario>; eventosPromovidos: string[] } {
  const eventosPromovidos = detectarPromocionesDesdeEspera(anteriores, actuales);
  const recienPromovidos = new Set(eventosPromovidos);
  const reservas: Record<string, ReservaUsuario> = {};

  for (const [eventoId, reservaActual] of Object.entries(actuales)) {
    const yaEstabaPromovida =
      reservaActual.estado === "confirmada" &&
      (recienPromovidos.has(eventoId) || Boolean(anteriores[eventoId]?.promovida));

    reservas[eventoId] = yaEstabaPromovida
      ? { ...reservaActual, turno: null, promovida: true }
      : { ...reservaActual };
  }

  return { reservas, eventosPromovidos };
}

/** Genera el texto de aviso en español cuando el usuario pasa de lista de espera a plaza confirmada. */
export function formatearAvisoPromocion(
  eventosPromovidos: ReadonlyArray<Pick<Evento, "id" | "titulo">>,
): string | null {
  if (eventosPromovidos.length === 0) return null;
  if (eventosPromovidos.length === 1) {
    return `¡Has pasado de la lista de espera a plaza confirmada en «${eventosPromovidos[0].titulo}»!`;
  }
  return `¡Has pasado de la lista de espera a plaza confirmada en ${eventosPromovidos.length} actividades!`;
}
