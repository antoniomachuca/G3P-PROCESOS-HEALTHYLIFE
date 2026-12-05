import type { IncomingMessage, ServerResponse } from "node:http";
import type { SqliteNotificacionStore } from "../db/sqlite-notificacion-store.ts";

const ORIGEN_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;

export function esRutaNotificacionesUsuario(ruta: string): boolean {
  return ruta === "/api/v1/me/notifications" || ruta === "/me/notifications";
}

/**
 * HU-18 / G3P-85: GET /api/v1/me/notifications. Devuelve los recordatorios del usuario
 * (cabecera X-User-Id, §5 de AGENTS.md) de eventos que aún no han empezado, por inicio.
 */
export function manejarNotificacionesUsuario(
  store: SqliteNotificacionStore,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  aplicarCors(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "GET") {
    responder(res, 405, { mensaje: "Método no permitido" });
    return;
  }

  const valor = req.headers["x-user-id"];
  const usuarioId = (Array.isArray(valor) ? valor[0] : valor)?.trim() ?? "";
  if (!usuarioId) {
    responder(res, 400, { mensaje: "Falta la cabecera X-User-Id" });
    return;
  }
  responder(res, 200, { notificaciones: store.listarPorUsuario(usuarioId) });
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
}

function responder(res: ServerResponse, status: number, cuerpo: unknown): void {
  const json = JSON.stringify(cuerpo);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
  });
  res.end(json);
}
