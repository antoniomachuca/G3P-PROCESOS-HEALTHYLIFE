import { inscripcionCerrada } from "../cancelacion";
import type { EstadoReserva, Evento, ReservaUsuario } from "../tipos";

export type VarianteBotonReserva = "primario" | "lista-espera" | "bloqueado";

export type VistaBotonReserva = {
  texto: string;
  bloqueado: boolean;
  variante: VarianteBotonReserva;
  mostrarIndicadorEspera: boolean;
  mostrarIndicadorPromocion: boolean;
  etiquetaEstadoEspera: string | null;
  textoTurno: string | null;
};

/** Formatea el número de turno en lista de espera según HU-14 (ej. "Turno #2"). */
export function formatearTurnoListaEspera(turno?: number | null): string | null {
  if (typeof turno !== "number" || !Number.isInteger(turno) || turno <= 0) {
    return null;
  }
  return `Turno #${turno}`;
}

/** Resuelve texto, bloqueo y estado visual del botón de reserva / lista de espera (HU-14 / G3P-101). */
export function resolverVistaBotonReserva({
  plazasDisponibles,
  reservando,
  reserva,
  cerrada = false,
}: {
  plazasDisponibles: number;
  reservando: boolean;
  reserva?: ReservaUsuario;
  cerrada?: boolean;
}): VistaBotonReserva {
  const sinPlazas = plazasDisponibles <= 0;

  if (reservando) {
    return {
      texto: sinPlazas ? "Apuntándome..." : "Reservando...",
      bloqueado: true,
      variante: sinPlazas ? "lista-espera" : "primario",
      mostrarIndicadorEspera: false,
      mostrarIndicadorPromocion: false,
      etiquetaEstadoEspera: null,
      textoTurno: null,
    };
  }

  if (reserva?.estado === "confirmada") {
    return {
      texto: "Plaza confirmada",
      bloqueado: true,
      variante: "bloqueado",
      mostrarIndicadorEspera: false,
      mostrarIndicadorPromocion: Boolean(reserva.promovida),
      etiquetaEstadoEspera: null,
      textoTurno: null,
    };
  }

  if (reserva?.estado === "en_espera") {
    return {
      texto: "En Espera",
      bloqueado: true,
      variante: "bloqueado",
      mostrarIndicadorEspera: true,
      mostrarIndicadorPromocion: false,
      etiquetaEstadoEspera: "En Espera",
      textoTurno: formatearTurnoListaEspera(reserva.turno),
    };
  }

  // HU-11: pasada la hora límite no hay altas, tampoco en la lista de espera.
  if (cerrada) {
    return {
      texto: "Inscripción cerrada",
      bloqueado: true,
      variante: "bloqueado",
      mostrarIndicadorEspera: false,
      mostrarIndicadorPromocion: false,
      etiquetaEstadoEspera: null,
      textoTurno: null,
    };
  }

  if (sinPlazas) {
    return {
      texto: "Apuntarme a lista de espera",
      bloqueado: false,
      variante: "lista-espera",
      mostrarIndicadorEspera: false,
      mostrarIndicadorPromocion: false,
      etiquetaEstadoEspera: null,
      textoTurno: null,
    };
  }

  return {
    texto: "Reservar plaza",
    bloqueado: false,
    variante: "primario",
    mostrarIndicadorEspera: false,
    mostrarIndicadorPromocion: false,
    etiquetaEstadoEspera: null,
    textoTurno: null,
  };
}

export function IndicadorListaEspera({
  turno,
  compacto = false,
}: {
  turno?: number | null;
  compacto?: boolean;
}) {
  const textoTurno = formatearTurnoListaEspera(turno);

  return (
    <div
      className={compacto ? "indicador-espera indicador-espera--compacto" : "indicador-espera"}
      role="status"
      aria-live="polite"
    >
      <span className="indicador-espera__estado">En Espera</span>
      <span className="indicador-espera__turno">{textoTurno ?? "En cola por orden de llegada"}</span>
    </div>
  );
}

export function IndicadorPromocionConfirmada({
  compacto = false,
}: {
  compacto?: boolean;
}) {
  return (
    <div
      className={compacto ? "indicador-promocion indicador-promocion--compacto" : "indicador-promocion"}
      role="status"
      aria-live="polite"
    >
      <span className="indicador-promocion__estado">Confirmada</span>
      <span className="indicador-promocion__texto">Promovida desde lista de espera</span>
    </div>
  );
}

export type BotonReservaProps = {
  evento: Pick<Evento, "plazasDisponibles" | "fechaLimiteInscripcion">;
  reservando: boolean;
  reserva?: ReservaUsuario;
  estadoReserva?: EstadoReserva;
  turno?: number | null;
  promovida?: boolean;
  onReservar: () => void;
  className?: string;
  mostrarIndicador?: boolean;
};

/**
 * Botón principal de inscripción y lista de espera (HU-14 / G3P-101 y HU-15 / G3P-121):
 * - Con plazas libres: permite reservar plaza.
 * - Con 0 plazas libres: muestra "Apuntarme a lista de espera" habilitado.
 * - Si el usuario ya tiene reserva confirmada o está en lista de espera: aparece bloqueado
 *   evitando duplicados y muestra su turno en espera o el distintivo de promoción confirmada.
 */
export function BotonReserva({
  evento,
  reservando,
  reserva,
  estadoReserva,
  turno,
  promovida,
  onReservar,
  className = "",
  mostrarIndicador = true,
}: BotonReservaProps) {
  const reservaEfectiva: ReservaUsuario | undefined =
    reserva ?? (estadoReserva ? { estado: estadoReserva, turno, promovida } : undefined);

  const vista = resolverVistaBotonReserva({
    plazasDisponibles: evento.plazasDisponibles,
    reservando,
    reserva: reservaEfectiva,
    cerrada: inscripcionCerrada(evento.fechaLimiteInscripcion),
  });

  const claseVariante =
    vista.variante === "lista-espera" ? "boton--lista-espera" : "boton--primario";
  const clasesBoton = `boton ${claseVariante} boton--reserva ${className}`.trim();

  function manejarClick() {
    if (vista.bloqueado) return;
    onReservar();
  }

  return (
    <div className="reserva-control">
      <button
        className={clasesBoton}
        type="button"
        onClick={manejarClick}
        disabled={vista.bloqueado}
        aria-disabled={vista.bloqueado}
      >
        {vista.texto}
      </button>
      {mostrarIndicador && vista.mostrarIndicadorEspera && (
        <IndicadorListaEspera turno={reservaEfectiva?.turno} />
      )}
      {mostrarIndicador && vista.mostrarIndicadorPromocion && (
        <IndicadorPromocionConfirmada />
      )}
    </div>
  );
}
