import type { SqliteNotificacionStore } from "../db/sqlite-notificacion-store.ts";
import type { EventStore } from "../domain/event-store.ts";
import { construirRecordatorio, seleccionarReservasPendientes } from "../domain/recordatorios.ts";

export type Reloj = () => Date;

/** Cada cuánto se revisan las reservas pendientes de recordatorio. */
export const INTERVALO_RECORDATORIOS_MS = 60_000;

export type OpcionesProgramador = {
  ejecutarCiclo: (ahora: Date) => void | Promise<void>;
  reloj?: Reloj;
  intervaloMs?: number;
};

/**
 * Ejecuta un ciclo al arrancar y luego cada `intervaloMs`. Si un ciclo sigue en curso
 * cuando toca el siguiente, ese turno se salta: nunca hay dos ciclos a la vez.
 * Un error del ciclo se registra y no tumba la API. Devuelve `detener()`.
 */
export function iniciarProgramadorRecordatorios(opciones: OpcionesProgramador): () => void {
  const { ejecutarCiclo, reloj = () => new Date(), intervaloMs = INTERVALO_RECORDATORIOS_MS } = opciones;
  let enCurso = false;

  const lanzar = async (): Promise<void> => {
    if (enCurso) {
      return;
    }
    enCurso = true;
    try {
      await ejecutarCiclo(reloj());
    } catch (error) {
      console.error("[recordatorios] error en el ciclo:", error);
    } finally {
      enCurso = false;
    }
  };

  void lanzar();
  const temporizador = setInterval(() => {
    void lanzar();
  }, intervaloMs);

  return () => {
    clearInterval(temporizador);
  };
}

/**
 * HU-18 / G3P-85: ciclo real de recordatorios. Lee eventos y reservas, calcula las pendientes
 * saltando las ya avisadas, construye los avisos y los registra. La tabla impide el duplicado
 * aunque dos ciclos lleguen a la vez (UNIQUE (reserva_id, tipo)).
 */
export function crearCicloRecordatorios(
  eventStore: EventStore,
  notificacionStore: SqliteNotificacionStore,
): (ahora: Date) => void {
  return (ahora) => {
    const pendientes = seleccionarReservasPendientes(
      eventStore.listarEventos(),
      (eventoId) => eventStore.listarReservas(eventoId),
      ahora,
      notificacionStore.reservasYaAvisadas("recordatorio_24h"),
    );
    const avisos = pendientes.map(({ evento, reserva }) => construirRecordatorio(evento, reserva, ahora));
    const generadas = notificacionStore.registrar(avisos);
    console.log(`[recordatorios] generadas: ${generadas}`);
  };
}
