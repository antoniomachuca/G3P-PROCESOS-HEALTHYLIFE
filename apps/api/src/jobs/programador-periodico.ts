export type Reloj = () => Date;

export const INTERVALO_CICLO_MS = 60_000;

export type OpcionesProgramadorPeriodico = {
  ejecutarCiclo: (ahora: Date) => void | Promise<void>;
  etiqueta: string;
  reloj?: Reloj;
  intervaloMs?: number;
};

export function iniciarProgramadorPeriodico(opciones: OpcionesProgramadorPeriodico): () => void {
  const { ejecutarCiclo, etiqueta, reloj = () => new Date(), intervaloMs = INTERVALO_CICLO_MS } = opciones;
  let enCurso = false;

  const lanzar = async (): Promise<void> => {
    if (enCurso) {
      return;
    }
    enCurso = true;
    try {
      await ejecutarCiclo(reloj());
    } catch (error) {
      console.error(`[${etiqueta}] error en el ciclo:`, error);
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
