import type { Evento, ReservaUsuario } from "./tipos";

/** HU-19 / G3P-125: textos de la exportación a calendario. */
export const TEXTO_EXPORTAR_CALENDARIO = "Exportar a calendario";
export const TEXTO_EXPORTANDO_CALENDARIO = "Preparando…";
export const TEXTO_ERROR_EXPORTAR_CALENDARIO = "No se ha podido exportar el evento. Inténtalo de nuevo.";
export const TEXTO_GOOGLE_CALENDAR = "Añadir a Google Calendar";

/**
 * El botón solo sale con plaza confirmada en un evento abierto, y nunca en el histórico
 * (la API también lo comprueba: responde 403 sin plaza confirmada y 409 si está cancelado).
 */
export function puedeExportarCalendario(
  evento: Pick<Evento, "estado">,
  reserva: Pick<ReservaUsuario, "estado"> | undefined,
  historico = false,
): boolean {
  return reserva?.estado === "confirmada" && evento.estado === "abierta" && !historico;
}

/** Fecha en UTC con formato `YYYYMMDDTHHMMSSZ`, igual que el .ics de la API. */
export function fechaCalendarioUtc(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new Error(`Fecha no válida para el calendario: ${iso}`);
  }
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "");
}

/** Mismo nombre que el `Content-Disposition` de la API: `healthy-life-<titulo-sin-tildes>.ics`. */
export function nombreArchivoIcs(evento: Pick<Evento, "titulo">): string {
  const slug = evento.titulo
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `healthy-life-${slug || "evento"}.ics`;
}

/** Instalación, dirección y municipio, como el `LOCATION` del .ics. */
export function ubicacionCalendario(evento: Pick<Evento, "lugar">): string {
  const { nombre, direccion, municipio } = evento.lugar;
  return [nombre, direccion, municipio].map((parte) => parte?.trim() ?? "").filter(Boolean).join(", ");
}

/**
 * Plantilla de Google Calendar con el evento relleno. Se construye en el cliente:
 * no hace falta la API de Google ni iniciar sesión desde la aplicación.
 */
export function urlGoogleCalendar(evento: Pick<Evento, "titulo" | "inicio" | "fin" | "lugar" | "material">): string {
  const material = evento.material.length > 0 ? `Material: ${evento.material.join(", ")}` : "No hace falta material específico";
  const detalles = [evento.lugar.puntoEncuentro ? `Punto de encuentro: ${evento.lugar.puntoEncuentro}` : "", material]
    .filter(Boolean)
    .join("\n");
  const parametros = new URLSearchParams({
    action: "TEMPLATE",
    text: evento.titulo,
    dates: `${fechaCalendarioUtc(evento.inicio)}/${fechaCalendarioUtc(evento.fin)}`,
    location: ubicacionCalendario(evento),
    details: detalles,
  });
  return `https://calendar.google.com/calendar/render?${parametros.toString()}`;
}

/**
 * Guarda un Blob como archivo. Un `<a href>` no puede enviar la cabecera X-User-Id,
 * así que la web descarga con fetch y aquí crea un enlace temporal con `download`.
 */
export function guardarArchivo(blob: Blob, nombre: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob);
  const enlace = doc.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  enlace.rel = "noopener";
  enlace.style.display = "none";
  doc.body.appendChild(enlace);
  try {
    enlace.click();
  } finally {
    enlace.remove();
    // Se libera en el siguiente turno para que el navegador haya empezado la descarga.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export type DependenciasExportacion = {
  descargar: (eventoId: string, usuarioId: string) => Promise<Blob>;
  guardar: (blob: Blob, nombre: string) => void;
};

/** Descarga el .ics del evento y lo guarda. Propaga el error para que la vista lo muestre. */
export async function exportarCalendario(
  evento: Pick<Evento, "id" | "titulo">,
  usuarioId: string,
  { descargar, guardar }: DependenciasExportacion,
): Promise<void> {
  const blob = await descargar(evento.id, usuarioId);
  guardar(blob, nombreArchivoIcs(evento));
}
