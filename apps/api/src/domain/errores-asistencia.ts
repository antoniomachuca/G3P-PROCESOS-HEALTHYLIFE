export type CodigoErrorAsistencia =
  | "evento_no_encontrado"
  | "reserva_no_encontrada"
  | "sin_usuario"
  | "no_organizador"
  | "fuera_de_horario"
  | "reserva_no_confirmada";

export class ErrorDeAsistencia extends Error {
  readonly codigo: CodigoErrorAsistencia;

  constructor(codigo: CodigoErrorAsistencia, message: string) {
    super(message);
    this.codigo = codigo;
  }
}
