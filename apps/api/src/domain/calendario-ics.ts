import type { Evento } from "./modelo.ts";
import { SIN_MATERIAL } from "./recordatorios.ts";

/**
 * HU-19 / G3P-124: archivo iCalendar (RFC 5545) de un evento, para importarlo en
 * cualquier calendario externo. Se escribe a mano: es texto plano y no hace falta
 * ninguna dependencia.
 */

const CRLF = "\r\n";
/** RFC 5545 §3.1: las líneas no deben superar 75 octetos, sin contar el salto de línea. */
const MAX_OCTETOS_LINEA = 75;
const PRODID = "-//Healthy Life//Equipo 3//ES";
const DOMINIO_UID = "healthy-life";

/** RFC 5545 §3.3.11: en un valor TEXT se escapan `\`, `;`, `,` y los saltos de línea. */
export function escaparTextoIcs(texto: string): string {
  return texto
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * RFC 5545 §3.1: pliega una línea en trozos de 75 octetos como máximo. Cada
 * continuación empieza por un espacio (que cuenta en los 75). Corta por caracteres,
 * nunca a mitad de una secuencia UTF-8 (tildes, «ñ», emoji).
 */
export function plegarLineaIcs(linea: string): string {
  const trozos: string[] = [];
  let actual = "";
  let octetos = 0;
  for (const caracter of linea) {
    const tam = Buffer.byteLength(caracter, "utf8");
    if (octetos + tam > MAX_OCTETOS_LINEA) {
      trozos.push(actual);
      actual = " ";
      octetos = 1;
    }
    actual += caracter;
    octetos += tam;
  }
  trozos.push(actual);
  return trozos.join(CRLF);
}

/**
 * Fecha en UTC con el formato `YYYYMMDDTHHMMSSZ`. Al ir en UTC no hace falta
 * VTIMEZONE y el resultado no depende de la zona horaria del proceso.
 */
export function fechaIcsUtc(fecha: string | Date): string {
  const ms = fecha instanceof Date ? fecha.getTime() : Date.parse(fecha);
  if (!Number.isFinite(ms)) {
    throw new Error(`Fecha no válida para el calendario: ${String(fecha)}`);
  }
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "");
}

/** `healthy-life-<titulo-sin-tildes>.ics`, solo con `[a-z0-9-]` para que valga en cualquier sistema. */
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

/** Ubicación legible: nombre de la instalación, dirección y municipio. */
export function ubicacionIcs(evento: Pick<Evento, "lugar">): string {
  const { nombre, direccion, municipio } = evento.lugar;
  return [nombre, direccion, municipio].map((parte) => parte?.trim() ?? "").filter(Boolean).join(", ");
}

/** Punto de encuentro, material (mismo texto que el recordatorio de HU-18) y descripción. */
export function descripcionIcs(evento: Pick<Evento, "lugar" | "material" | "descripcion">): string {
  const lineas: string[] = [];
  const punto = evento.lugar.puntoEncuentro?.trim();
  if (punto) {
    lineas.push(`Punto de encuentro: ${punto}`);
  }
  lineas.push(evento.material.length > 0 ? `Material: ${evento.material.join(", ")}` : SIN_MATERIAL);
  const descripcion = evento.descripcion?.trim();
  if (descripcion) {
    lineas.push("", descripcion);
  }
  return lineas.join("\n");
}

/**
 * Genera el .ics de un evento. `ahora` solo se usa para DTSTAMP (inyectable en tests).
 * El UID depende del evento: si el usuario lo vuelve a exportar, su calendario lo
 * actualiza en vez de duplicarlo.
 */
export function generarIcs(evento: Evento, ahora: Date = new Date()): string {
  const propiedades: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escaparTextoIcs(evento.id)}@${DOMINIO_UID}`,
    `DTSTAMP:${fechaIcsUtc(ahora)}`,
    `DTSTART:${fechaIcsUtc(evento.inicio)}`,
    `DTEND:${fechaIcsUtc(evento.fin)}`,
    `SUMMARY:${escaparTextoIcs(evento.titulo)}`,
    `LOCATION:${escaparTextoIcs(ubicacionIcs(evento))}`,
  ];
  const { lat, lng } = evento.lugar;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    propiedades.push(`GEO:${lat};${lng}`);
  }
  propiedades.push(
    `DESCRIPTION:${escaparTextoIcs(descripcionIcs(evento))}`,
    "STATUS:CONFIRMED",
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  );
  return propiedades.map(plegarLineaIcs).join(CRLF) + CRLF;
}
