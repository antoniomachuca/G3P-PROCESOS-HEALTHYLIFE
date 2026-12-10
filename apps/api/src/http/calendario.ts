import type { IncomingMessage, ServerResponse } from "node:http";
import { generarIcs, nombreArchivoIcs } from "../domain/calendario-ics.ts";
import type { EventStore } from "../domain/event-store.ts";

const ORIGEN_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;
const RUTA_CALENDARIO = /^(?:\/api\/v1)?\/events\/([^/]+)\/calendar\.ics\/?$/;

export const MENSAJE_SIN_PLAZA_CONFIRMADA = "Solo puedes exportar actividades con plaza confirmada";
export const MENSAJE_EVENTO_CANCELADO = "El evento está cancelado y no se puede exportar";

/** Devuelve el id del evento si la ruta es `/api/v1/events/{id}/calendar.ics` (o sin prefijo). */
export function eventoDeRutaCalendario(ruta: string): string | null {
  const coincidencia = ruta.match(RUTA_CALENDARIO);
  if (!coincidencia) {
    return null;
  }
  try {
    return decodeURIComponent(coincidencia[1]);
  } catch {
    return null;
  }
}

/**
 * HU-19 / G3P-124: GET /api/v1/events/{id}/calendar.ics. Descarga el evento en formato
 * iCalendar, solo para el usuario (cabecera X-User-Id) con reserva `confirmada`.
 */
export function manejarCalendario(
  store: EventStore,
  eventoId: string,
  req: IncomingMessage,
  res: ServerResponse,
  ahora: Date = new Date(),
): void {
  aplicarCors(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, OPTIONS");
    responder(res, 405, { mensaje: "Método no permitido" });
    return;
  }

  const valor = req.headers["x-user-id"];
  const usuarioId = (Array.isArray(valor) ? valor[0] : valor)?.trim() ?? "";
  if (!usuarioId) {
    responder(res, 400, { mensaje: "Falta la cabecera X-User-Id" });
    return;
  }

  const evento = store.obtenerEvento(eventoId);
  if (!evento) {
    responder(res, 404, { mensaje: "Evento no encontrado" });
    return;
  }
  if (evento.estado === "cancelada") {
    responder(res, 409, { mensaje: MENSAJE_EVENTO_CANCELADO });
    return;
  }

  const confirmada = store
    .listarReservasPorUsuario(usuarioId)
    .some((reserva) => reserva.eventoId === evento.id && reserva.estado === "confirmada");
  if (!confirmada) {
    responder(res, 403, { mensaje: MENSAJE_SIN_PLAZA_CONFIRMADA });
    return;
  }

  let ics: string;
  try {
    ics = generarIcs(evento, ahora);
  } catch {
    responder(res, 500, { mensaje: "No se ha podido generar el archivo de calendario" });
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/calendar; charset=utf-8",
    "Content-Disposition": `attachment; filename="${nombreArchivoIcs(evento)}"`,
    "Content-Length": Buffer.byteLength(ics),
    // El archivo depende de la reserva del usuario: no se guarda en cachés compartidas.
    "Cache-Control": "private, no-store",
  });
  res.end(ics);
}

function aplicarCors(req: IncomingMessage, res: ServerResponse): void {
  const origen = req.headers.origin;
  if (typeof origen !== "string" || !ORIGEN_LOCAL.test(origen)) {
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", origen);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-User-Id");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
}

function responder(res: ServerResponse, status: number, cuerpo: unknown): void {
  const json = JSON.stringify(cuerpo);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
  });
  res.end(json);
}
