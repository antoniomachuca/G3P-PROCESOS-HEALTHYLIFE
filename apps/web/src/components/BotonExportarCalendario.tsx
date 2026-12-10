import { useState } from "react";
import { descargarCalendario } from "../api";
import {
  TEXTO_ERROR_EXPORTAR_CALENDARIO,
  TEXTO_EXPORTANDO_CALENDARIO,
  TEXTO_EXPORTAR_CALENDARIO,
  TEXTO_GOOGLE_CALENDAR,
  exportarCalendario,
  guardarArchivo,
  urlGoogleCalendar,
  type DependenciasExportacion,
} from "../calendario";
import type { Evento } from "../tipos";
import { IconoCalendarioMas } from "./Iconos";

export type EstadoExportacion = "inactivo" | "descargando" | "error";

/** Vista pura del botón (se prueba con renderToString, sin red ni efectos). */
export function VistaBotonExportarCalendario({
  estado,
  tituloEvento,
  urlGoogle,
  onExportar,
}: {
  estado: EstadoExportacion;
  tituloEvento: string;
  urlGoogle: string | null;
  onExportar: () => void;
}) {
  const descargando = estado === "descargando";
  return (
    <div className="exportar-calendario">
      <button
        type="button"
        className="boton boton--secundario boton--exportar"
        onClick={onExportar}
        disabled={descargando}
        aria-busy={descargando}
        aria-label={`${TEXTO_EXPORTAR_CALENDARIO}: ${tituloEvento}`}
      >
        <IconoCalendarioMas />
        <span>{descargando ? TEXTO_EXPORTANDO_CALENDARIO : TEXTO_EXPORTAR_CALENDARIO}</span>
      </button>
      {urlGoogle && (
        <a className="exportar-calendario__google" href={urlGoogle} target="_blank" rel="noopener noreferrer">
          {TEXTO_GOOGLE_CALENDAR}
        </a>
      )}
      {estado === "error" && (
        <p className="exportar-calendario__error" role="alert">
          {TEXTO_ERROR_EXPORTAR_CALENDARIO}
        </p>
      )}
    </div>
  );
}

/**
 * HU-19 / G3P-125: botón «Exportar a calendario». Descarga el .ics de la API con la
 * cabecera X-User-Id y lo guarda; ofrece también la plantilla de Google Calendar.
 * Quien lo renderiza decide si se muestra (puedeExportarCalendario).
 */
export function BotonExportarCalendario({
  evento,
  usuarioId,
  dependencias = { descargar: descargarCalendario, guardar: guardarArchivo },
}: {
  evento: Evento;
  usuarioId: string;
  dependencias?: DependenciasExportacion;
}) {
  const [estado, setEstado] = useState<EstadoExportacion>("inactivo");

  let urlGoogle: string | null = null;
  try {
    urlGoogle = urlGoogleCalendar(evento);
  } catch {
    // Sin fechas legibles no se ofrece el enlace; el .ics sigue disponible.
  }

  const exportar = () => {
    if (estado === "descargando") return;
    setEstado("descargando");
    exportarCalendario(evento, usuarioId, dependencias)
      .then(() => setEstado("inactivo"))
      .catch(() => setEstado("error"));
  };

  return (
    <VistaBotonExportarCalendario
      estado={estado}
      tituloEvento={evento.titulo}
      urlGoogle={urlGoogle}
      onExportar={exportar}
    />
  );
}
