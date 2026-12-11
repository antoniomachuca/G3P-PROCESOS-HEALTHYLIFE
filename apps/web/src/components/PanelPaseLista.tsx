import { useEffect, useState } from "react";
import { ApiError, cargarPaseLista, marcarAsistencia } from "../api";
import type { ParticipantePaseLista } from "../tipos";

type EstadoPanel =
  | { tipo: "cargando" }
  | { tipo: "error"; mensaje: string }
  | { tipo: "listo"; participantes: ParticipantePaseLista[] };

type PanelPaseListaProps = {
  eventoId: string;
  inicio: string;
  fin: string;
  usuarioId: string;
};

type VistaPanelPaseListaProps = {
  estado: EstadoPanel;
  puedeMarcar: boolean;
  marcandoId: string;
  errorMarca: string;
  errorActualizacion: string;
  onMarcar: (reservaId: string) => void;
  onReintentar: () => void;
};

function mostrarError(error: unknown): string {
  return error instanceof ApiError ? error.message : "No se ha podido completar la operación. Inténtalo de nuevo.";
}

export function PanelPaseLista({ eventoId, inicio, fin, usuarioId }: PanelPaseListaProps) {
  const [estado, setEstado] = useState<EstadoPanel>({ tipo: "cargando" });
  const [marcandoId, setMarcandoId] = useState("");
  const [errorMarca, setErrorMarca] = useState("");
  const [errorActualizacion, setErrorActualizacion] = useState("");
  const [ahora, setAhora] = useState(() => Date.now());

  async function cargar(vigente: () => boolean = () => true, mostrarCarga = true): Promise<void> {
    if (mostrarCarga) {
      setEstado({ tipo: "cargando" });
    }
    try {
      const participantes = await cargarPaseLista(eventoId, usuarioId);
      if (vigente()) {
        setEstado({ tipo: "listo", participantes });
        setErrorActualizacion("");
      }
    } catch (error) {
      if (vigente()) {
        if (mostrarCarga) {
          setEstado({ tipo: "error", mensaje: mostrarError(error) });
        } else {
          setErrorActualizacion(mostrarError(error));
        }
      }
    }
  }

  useEffect(() => {
    let vigente = true;
    void cargar(() => vigente);
    return () => {
      vigente = false;
    };
  }, [eventoId, usuarioId]);

  useEffect(() => {
    let vigente = true;
    const temporizador = window.setInterval(() => {
      setAhora(Date.now());
      void cargar(() => vigente, false);
    }, 30_000);
    return () => {
      vigente = false;
      window.clearInterval(temporizador);
    };
  }, [eventoId, usuarioId]);

  async function marcar(reservaId: string): Promise<void> {
    if (marcandoId) return;
    setMarcandoId(reservaId);
    setErrorMarca("");
    try {
      const actualizada = await marcarAsistencia(eventoId, reservaId, usuarioId);
      setErrorActualizacion("");
      setEstado((actual) =>
        actual.tipo === "listo"
          ? {
              tipo: "listo",
              participantes: actual.participantes.map((participante) =>
                participante.reservaId === reservaId ? actualizada : participante,
              ),
            }
          : actual,
      );
    } catch (error) {
      setErrorMarca(mostrarError(error));
    } finally {
      setMarcandoId("");
    }
  }

  const inicioMs = Date.parse(inicio);
  const finMs = Date.parse(fin);
  const puedeMarcar = ahora >= inicioMs && ahora < finMs;

  return (
    <VistaPanelPaseLista
      estado={estado}
      puedeMarcar={puedeMarcar}
      marcandoId={marcandoId}
      errorMarca={errorMarca}
      errorActualizacion={errorActualizacion}
      onMarcar={(reservaId) => void marcar(reservaId)}
      onReintentar={() => void cargar()}
    />
  );
}

export function VistaPanelPaseLista({
  estado,
  puedeMarcar,
  marcandoId,
  errorMarca,
  errorActualizacion,
  onMarcar,
  onReintentar,
}: VistaPanelPaseListaProps) {
  if (estado.tipo === "cargando") {
    return (
      <section className="pase-lista" aria-label="Pase de lista">
        <h2>Pase de lista</h2>
        <p role="status">Cargando participantes...</p>
      </section>
    );
  }

  if (estado.tipo === "error") {
    return (
      <section className="pase-lista" aria-label="Pase de lista">
        <h2>Pase de lista</h2>
        <div className="pase-lista__error" role="alert">
          <p>{estado.mensaje}</p>
          <button className="boton boton--secundario" type="button" onClick={onReintentar}>
            Reintentar
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="pase-lista" aria-label="Pase de lista">
      <h2>Pase de lista</h2>
      {errorMarca && <p className="pase-lista__error" role="alert">{errorMarca}</p>}
      {errorActualizacion && <p className="pase-lista__error" role="alert">{errorActualizacion}</p>}
      {!puedeMarcar && (
        <p className="pase-lista__nota">
          El pase de lista se habilita durante el horario de la actividad.
        </p>
      )}
      {estado.participantes.length === 0 ? (
        <p className="pase-lista__vacio">No hay participantes inscritos en esta actividad.</p>
      ) : (
        <ul className="pase-lista__participantes">
          {estado.participantes.map((participante) => (
            <li className="pase-lista__participante" key={participante.reservaId}>
              <span className="pase-lista__usuario">Participante {participante.usuarioId}</span>
              {participante.estado === "confirmada" ? (
                <div className="pase-lista__accion">
                  <span>Pendiente de asistencia</span>
                  <button
                    className="boton boton--primario"
                    type="button"
                    disabled={!puedeMarcar || marcandoId !== ""}
                    onClick={() => onMarcar(participante.reservaId)}
                  >
                    {marcandoId === participante.reservaId ? "Guardando..." : "Marcar asistencia"}
                  </button>
                </div>
              ) : participante.estado === "asistida" ? (
                <span className="pase-lista__estado">
                  Asistió{participante.asistidaEn ? ` · ${new Intl.DateTimeFormat("es-ES", {
                    dateStyle: "short",
                    timeStyle: "short",
                  }).format(new Date(participante.asistidaEn))}` : ""}
                </span>
              ) : (
                <span className="pase-lista__estado">No presentado</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
