import type { Evento, Reserva } from "./modelo.ts";

export type ReservaConTurno = Reserva & {
  turno: number | null;
};

export type ResultadoReserva = {
  reserva: Reserva;
  plazasDisponibles: number;
  turno: number | null;
};

export type ResultadoCancelacion = {
  reserva: Reserva;
  plazasDisponibles: number;
  promovida?: Reserva | null;
};

export interface EventStore {
  guardarEvento(evento: Evento): void;
  /** HU-10 / G3P-115: guarda varios eventos en una transacción. Si uno falla, no se guarda ninguno. */
  guardarEventos(eventos: readonly Evento[]): void;
  obtenerEvento(id: string): Evento | undefined;
  listarEventos(): Evento[];
  guardarReserva(reserva: Reserva): void;
  obtenerReserva?(id: string): Reserva | undefined;
  listarReservas(eventoId: string): Reserva[];
  marcarAsistencia(eventoId: string, reservaId: string, organizadorId: string, ahora?: Date): Reserva;
  marcarNoPresentados(ahora?: Date): number;
  reservar(eventoId: string, usuarioId: string, ahora?: Date): ResultadoReserva;
  obtenerTurnoListaEspera?(eventoId: string, usuarioId: string): number | null;
  listarListaEspera?(eventoId: string): ReservaConTurno[];
  listarReservasActivasPorUsuario?(usuarioId: string): ReservaConTurno[];
  cancelarReserva(eventoId: string, usuarioId: string, ahora?: Date): ResultadoCancelacion;
  cancelarReservaPorId?(
    reservaId: string,
    usuarioId?: string,
    ahora?: Date,
    eventoIdEsperado?: string,
  ): ResultadoCancelacion;
  listarEventosPorUsuario(usuarioId: string): Evento[];
  /** HU-16 / G3P-105: devuelve el evento confirmado del usuario cuyo horario se solapa con el evento indicado, si existe. */
  buscarSolapamientoConfirmado?(eventoId: string, usuarioId: string): Evento | undefined;
  listarReservasPorUsuario(usuarioId: string): Reserva[];
  /** Aplica cambios validados en una transacción y devuelve el evento actualizado. Solo el organizador puede hacerlo. */
  actualizarEvento(id: string, cuerpo: unknown, usuarioId: string, ahora?: Date): Evento;
  /**
   * HU-09: el organizador cancela el evento con un motivo. En una transacción pasa el evento a «cancelada»,
   * cancela sus inscripciones confirmadas y en espera y devuelve las plazas. Devuelve el evento cancelado.
   */
  cancelarEvento(id: string, motivo: string, usuarioId: string, ahora?: Date): Evento;
}

