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
