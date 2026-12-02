import type { Evento } from "./modelo.ts";

// HU-09 / G3P-81: reglas de la cancelación motivada de una actividad por su organizador.

export type CodigoErrorCancelacion =
  | "no_encontrado"
  | "sin_usuario"
  | "no_organizador"
  | "motivo_invalido"
  | "ya_cancelada"
  | "finalizada";

export class ErrorDeCancelacion extends Error {
  readonly codigo: CodigoErrorCancelacion;

  constructor(codigo: CodigoErrorCancelacion, message: string) {
    super(message);
    this.codigo = codigo;
  }
}

/** Cabe el texto del motivo predefinido más largo de la web, «: » y los 280 caracteres de detalle. */
export const LONGITUD_MAXIMA_MOTIVO = 500;

/** Devuelve el motivo limpio a partir del cuerpo `{ motivo }` de la petición. */
export function validarMotivoCancelacion(cuerpo: unknown): string {
  const motivo =
    typeof cuerpo === "object" && cuerpo !== null && !Array.isArray(cuerpo)
      ? (cuerpo as Record<string, unknown>).motivo
      : undefined;
  if (typeof motivo !== "string" || motivo.trim().length === 0) {
    throw new ErrorDeCancelacion("motivo_invalido", "Indica el motivo de la cancelación");
  }
  const limpio = motivo.trim();
  if (limpio.length > LONGITUD_MAXIMA_MOTIVO) {
    throw new ErrorDeCancelacion(
      "motivo_invalido",
      `El motivo no puede superar los ${LONGITUD_MAXIMA_MOTIVO} caracteres`,
    );
  }
  return limpio;
}

/**
 * Comprueba que el usuario puede cancelar el evento: debe ser su organizador
 * y el evento no puede estar ya cancelado ni finalizado (por estado o porque su fin ya pasó).
 */
export function asegurarCancelable(
  evento: Pick<Evento, "organizadorId" | "estado" | "fin">,
  usuarioId: string,
  ahora: Date = new Date(),
): void {
  if (usuarioId.trim().length === 0) {
    throw new ErrorDeCancelacion("sin_usuario", "Falta la cabecera X-User-Id");
  }
  if (evento.organizadorId !== usuarioId.trim()) {
    throw new ErrorDeCancelacion("no_organizador", "Solo el organizador del evento puede cancelarlo");
  }
  if (evento.estado === "cancelada") {
    throw new ErrorDeCancelacion("ya_cancelada", "La actividad ya estaba cancelada");
  }
  const fin = Date.parse(evento.fin);
  if (evento.estado === "finalizada" || !Number.isFinite(fin) || fin <= ahora.getTime()) {
    throw new ErrorDeCancelacion("finalizada", "La actividad ya ha finalizado y no se puede cancelar");
  }
}
