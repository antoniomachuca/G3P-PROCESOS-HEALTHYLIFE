import { forwardRef, useCallback, useEffect, useRef, useState, type Ref } from "react";
import { cargarNotificaciones } from "../api";
import type { Notificacion } from "../tipos";
import { IconoCalendario, IconoLugar } from "./Iconos";

/** HU-18 / G3P-86: estado del panel de avisos. «vacio» y «listo» se separan para que la vista no tenga que adivinarlo. */
export type EstadoPanelNotificaciones =
  | { tipo: "cargando" }
  | { tipo: "error" }
  | { tipo: "vacio" }
  | { tipo: "listo"; notificaciones: Notificacion[] };

/** Cada cuánto se vuelven a pedir los avisos mientras la web sigue abierta. */
export const INTERVALO_SONDEO_AVISOS_MS = 60_000;

export const TEXTO_SIN_AVISOS = "No tienes recordatorios pendientes";
export const TEXTO_ERROR_AVISOS = "No se han podido cargar tus avisos.";
export const TEXTO_SIN_MATERIAL = "No hace falta material específico";

const ZONA = "Europe/Madrid";
const FORMATO_DIA = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: ZONA });
const FORMATO_HORA = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: ZONA });

/** «Sábado, 18 de octubre · 10:00», siempre en hora de Madrid aunque el navegador esté en otra zona. */
export function fechaHoraAviso(inicio: string): string {
  const fecha = new Date(inicio);
  const dia = FORMATO_DIA.format(fecha);
  return `${dia.charAt(0).toUpperCase()}${dia.slice(1)} · ${FORMATO_HORA.format(fecha)}`;
}

export function estadoDesdeNotificaciones(notificaciones: Notificacion[]): EstadoPanelNotificaciones {
  return notificaciones.length === 0 ? { tipo: "vacio" } : { tipo: "listo", notificaciones };
}

/** Número de avisos que enseña el botón de la navegación (0 mientras carga o si falla). */
export function contarAvisos(estado: EstadoPanelNotificaciones): number {
  return estado.tipo === "listo" ? estado.notificaciones.length : 0;
}

/** «Avisos (N)», o «Avisos» a secas cuando no hay ninguno. */
export function textoBotonAvisos(numero: number): string {
  return numero > 0 ? `Avisos (${numero})` : "Avisos";
}

export function etiquetaBotonAvisos(numero: number): string {
  if (numero === 0) return "Avisos: sin recordatorios pendientes";
  return `Avisos: ${numero} ${numero === 1 ? "recordatorio pendiente" : "recordatorios pendientes"}`;
}

/**
 * Pide los avisos ya y luego cada `intervaloMs`. Devuelve la función que para el sondeo,
 * pensada para devolverla tal cual desde un useEffect.
 */
export function iniciarSondeoAvisos(cargar: () => void, intervaloMs = INTERVALO_SONDEO_AVISOS_MS): () => void {
  cargar();
  const temporizador = setInterval(cargar, intervaloMs);
  return () => clearInterval(temporizador);
}

/**
 * Una petición de avisos: traduce la lista (o el fallo) a estado del panel y se lo pasa a `alCambiar`.
 * Es lo que ejecuta el sondeo cada 60 s; separado del hook para poder probarlo sin DOM.
 */
export function pedirAvisos(
  cargar: () => Promise<Notificacion[]>,
  alCambiar: (estado: EstadoPanelNotificaciones) => void,
): Promise<void> {
  return cargar()
    .then((lista) => alCambiar(estadoDesdeNotificaciones(lista)))
    .catch(() => alCambiar({ tipo: "error" }));
}

/** Botón «Avisos (N)» de la navegación. El número sale del mismo estado que pinta el panel. */
export const BotonAvisos = forwardRef<
  HTMLButtonElement,
  { estado: EstadoPanelNotificaciones; activo: boolean; onAbrir: () => void }
>(function BotonAvisos({ estado, activo, onAbrir }, ref) {
  const numero = contarAvisos(estado);
  return (
    <button
      ref={ref}
      type="button"
      className={`navegacion__avisos${activo ? " navegacion__activo" : ""}`}
      aria-label={etiquetaBotonAvisos(numero)}
      aria-controls="avisos"
      aria-expanded={activo}
      onClick={onAbrir}
    >
      {textoBotonAvisos(numero)}
    </button>
  );
});

/**
 * Contenedor de datos: carga los avisos del usuario y los vuelve a pedir cada 60 s.
 * Lo usa App para que el número del botón y el panel lean la misma lista.
 * Los sondeos de fondo no vuelven a «cargando», para que el panel abierto no parpadee.
 */
export function useNotificaciones(usuarioId: string, intervaloMs = INTERVALO_SONDEO_AVISOS_MS) {
  const [estado, setEstado] = useState<EstadoPanelNotificaciones>({ tipo: "cargando" });

  const pedir = useCallback(() => {
    void pedirAvisos(() => cargarNotificaciones(usuarioId), setEstado);
  }, [usuarioId]);

  useEffect(() => iniciarSondeoAvisos(pedir, intervaloMs), [pedir, intervaloMs]);

  const reintentar = useCallback(() => {
    setEstado({ tipo: "cargando" });
    pedir();
  }, [pedir]);

  return { estado, reintentar };
}

function TarjetaAviso({ notificacion }: { notificacion: Notificacion }) {
  return (
    <li className="aviso-recordatorio">
      <h2 className="aviso-recordatorio__titulo">{notificacion.titulo}</h2>
      <p className="aviso-recordatorio__dato">
        <IconoCalendario />
        <span>
          <span className="sr-only">Fecha y hora: </span>
          {fechaHoraAviso(notificacion.inicio)}
        </span>
      </p>
      <dl className="aviso-recordatorio__detalles">
        <div>
          <dt>Punto de encuentro</dt>
          <dd>{notificacion.puntoEncuentro}</dd>
        </div>
        <div>
          <dt>Lugar</dt>
          <dd>
            <IconoLugar /> {notificacion.lugar}
          </dd>
        </div>
        <div>
          <dt>Material</dt>
          <dd>{notificacion.material.length ? notificacion.material.join(", ") : TEXTO_SIN_MATERIAL}</dd>
        </div>
      </dl>
    </li>
  );
}

/** Vista pura del panel de avisos: recibe el estado ya resuelto, sin efectos (se prueba con renderToString). */
export function VistaPanelNotificaciones({
  estado,
  onReintentar,
  onCerrar,
  refTitulo,
}: {
  estado: EstadoPanelNotificaciones;
  onReintentar: () => void;
  onCerrar: () => void;
  refTitulo?: Ref<HTMLHeadingElement>;
}) {
  return (
    <main id="avisos" className="contenido contenido--panel" aria-labelledby="titulo-avisos">
      <section className="presentacion">
        <div>
          <p className="ceja">Recordatorios</p>
          <h1 id="titulo-avisos" ref={refTitulo} tabIndex={-1}>
            Avisos
          </h1>
          <p className="presentacion__bajada">
            Te avisamos 24 horas antes de cada actividad con plaza confirmada.
          </p>
        </div>
        <button className="boton boton--secundario" type="button" onClick={onCerrar}>
          Cerrar avisos
        </button>
      </section>

      {estado.tipo === "cargando" && (
        <div className="estado-pagina" role="status">
          Cargando tus avisos...
        </div>
      )}

      {estado.tipo === "error" && (
        <div className="estado-pagina estado-pagina--error" role="alert">
          <p>{TEXTO_ERROR_AVISOS}</p>
          <button className="boton boton--secundario" type="button" onClick={onReintentar}>
            Reintentar
          </button>
        </div>
      )}

      {estado.tipo === "vacio" && (
        <div className="estado-pagina estado-pagina--vacio" role="status">
          <p>{TEXTO_SIN_AVISOS}</p>
        </div>
      )}

      {estado.tipo === "listo" && (
        <ul className="lista-avisos" aria-label="Recordatorios pendientes">
          {estado.notificaciones.map((notificacion) => (
            <TarjetaAviso key={notificacion.id} notificacion={notificacion} />
          ))}
        </ul>
      )}

      <footer className="pie">Universidad Rey Juan Carlos · Healthy Life</footer>
    </main>
  );
}

/** Panel de avisos: al abrirse lleva el foco al título para que el lector de pantalla anuncie el cambio. */
export function PanelNotificaciones({
  estado,
  onReintentar,
  onCerrar,
}: {
  estado: EstadoPanelNotificaciones;
  onReintentar: () => void;
  onCerrar: () => void;
}) {
  const refTitulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    refTitulo.current?.focus();
  }, []);

  return <VistaPanelNotificaciones estado={estado} onReintentar={onReintentar} onCerrar={onCerrar} refTitulo={refTitulo} />;
}
