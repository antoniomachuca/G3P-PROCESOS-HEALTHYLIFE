import type { Evento, Reserva } from "./modelo.ts";

export type ResultadoReserva = {
  reserva: Reserva;
  plazasDisponibles: number;
};

export type ResultadoCancelacion = {
  reserva: Reserva;
  plazasDisponibles: number;
};

export interface EventStore {
  guardarEvento(evento: Evento): void;
  obtenerEvento(id: string): Evento | undefined;
  listarEventos(): Evento[];
  guardarReserva(reserva: Reserva): void;
  obtenerReserva?(id: string): Reserva | undefined;
  listarReservas(eventoId: string): Reserva[];
  reservar(eventoId: string, usuarioId: string): ResultadoReserva;
  cancelarReserva(eventoId: string, usuarioId: string): ResultadoCancelacion;
  cancelarReservaPorId?(reservaId: string, usuarioId?: string): ResultadoCancelacion;
  listarEventosPorUsuario(usuarioId: string): Evento[];
  listarReservasPorUsuario(usuarioId: string): Reserva[];
  /** Aplica cambios validados en una transacción y devuelve el evento actualizado. Solo el organizador puede hacerlo. */
  actualizarEvento(id: string, cuerpo: unknown, usuarioId: string, ahora?: Date): Evento;
  /**
   * HU-09: el organizador cancela el evento con un motivo. En una transacción pasa el evento a «cancelada»,
   * cancela sus inscripciones confirmadas y en espera y devuelve las plazas. Devuelve el evento cancelado.
   */
  cancelarEvento(id: string, motivo: string, usuarioId: string, ahora?: Date): Evento;
}

