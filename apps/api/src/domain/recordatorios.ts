import { randomBytes } from "node:crypto";
import { fechaIsoConOffset } from "./fecha.ts";
import type { Evento, Notificacion, Reserva } from "./modelo.ts";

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

/** El contenedor de la API corre en UTC: la hora del aviso se fija siempre en hora de Madrid. */
const ZONA_HORARIA_AVISOS = "Europe/Madrid";
const FORMATO_DIA = new Intl.DateTimeFormat("es-ES", { timeZone: ZONA_HORARIA_AVISOS, day: "2-digit", month: "2-digit" });
const FORMATO_HORA = new Intl.DateTimeFormat("es-ES", {
  timeZone: ZONA_HORARIA_AVISOS,
  hour: "2-digit",
  minute: "2-digit",
});

/** «dd/mm» en hora de Madrid. ICU devuelve el día sin cero a la izquierda en es-ES, así que se rellena aquí. */
function diaYMes(instante: Date): string {
  const partes = FORMATO_DIA.formatToParts(instante);
  const valor = (tipo: "day" | "month") => (partes.find((parte) => parte.type === tipo)?.value ?? "").padStart(2, "0");
  return `${valor("day")}/${valor("month")}`;
}

export const SIN_MATERIAL = "No hace falta material específico";

/**
 * HU-18 / G3P-85: aviso `recordatorio_24h` para una reserva pendiente, con la fecha y hora de
 * inicio en hora de Madrid, el punto de encuentro, el lugar y el material.
 */
export function construirRecordatorio(evento: Evento, reserva: Reserva, ahora: Date = new Date()): Notificacion {
  const inicio = new Date(evento.inicio);
  const material = [...evento.material];
  const textoMaterial = material.length > 0 ? `Material: ${material.join(", ")}.` : `${SIN_MATERIAL}.`;
  const mensaje =
    `«${evento.titulo}» empieza el ${diaYMes(inicio)} a las ${FORMATO_HORA.format(inicio)}. ` +
    `Punto de encuentro: ${evento.lugar.puntoEncuentro} (${evento.lugar.nombre}). ${textoMaterial}`;

  return {
    id: `ntf_${randomBytes(8).toString("hex")}`,
    tipo: "recordatorio_24h",
    usuarioId: reserva.usuarioId,
    eventoId: evento.id,
    reservaId: reserva.id,
    titulo: `Recordatorio: ${evento.titulo}`,
    mensaje,
    inicio: evento.inicio,
    puntoEncuentro: evento.lugar.puntoEncuentro,
    lugar: evento.lugar.nombre,
    material,
    creadaEn: fechaIsoConOffset(ahora),
  };
}
