import { ApiError } from "./api";

// HU-16 / G3P-27 (G3P-106): detección y texto de aviso cuando la API rechaza una reserva por solapamiento horario.

export const MENSAJE_SOLAPAMIENTO = "Ya tienes una actividad reservada en este intervalo";

export function esErrorDeSolapamiento(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return (
    error.codigo === "solapamiento_horario" ||
    (error.status === 409 && error.message === MENSAJE_SOLAPAMIENTO)
  );
}

export function mensajeErrorReserva(error: unknown): string {
  if (esErrorDeSolapamiento(error)) {
    return error instanceof ApiError && error.message ? error.message : MENSAJE_SOLAPAMIENTO;
  }
  if (error instanceof ApiError) {
    return error.message || "No se ha podido completar la reserva.";
  }
  return "No se ha podido contactar con el servicio de reservas.";
}
