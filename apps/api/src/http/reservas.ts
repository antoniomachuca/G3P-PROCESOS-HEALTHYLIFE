import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { EventStore } from "../domain/event-store.ts";
import { ISO_CON_OFFSET } from "../domain/modelo.ts";
import { ErrorDeReserva } from "../domain/errores-reserva.ts";
import { ErrorDeAsistencia } from "../domain/errores-asistencia.ts";
import { ErrorDeEdicion } from "../domain/edicion-evento.ts";
import { ErrorDeCancelacion, validarMotivoCancelacion } from "../domain/cancelacion-evento.ts";
import {
  actividadesHistoricas,
  actividadesProximas,
  esDeporteValido,
  esFranjaHorariaValida,
  esNivelValido,
  eventosActivos,
  eventosEnRadio,
  filtrarCatalogo,
  leerDiasConsulta,
} from "../domain/catalogo.ts";
import { construirSesionesRecurrentes } from "../domain/recurrencia.ts";
import { leerBusquedaUbicacion } from "./busqueda-ubicacion.ts";
import { eventoDeRutaCalendario, manejarCalendario } from "./calendario.ts";
import { manejarEventosUsuario } from "./eventos-usuario.ts";
import { esRutaNotificacionesUsuario, manejarNotificacionesUsuario } from "./notificaciones.ts";
import type { SqliteNotificacionStore } from "../db/sqlite-notificacion-store.ts";

const ORIGEN_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;

export function manejarReservas(
  store: EventStore,
  req: IncomingMessage,
  res: ServerResponse,
  relojFijo?: Date,
  notificaciones?: SqliteNotificacionStore,
): void {
  const ahora = relojFijo ?? new Date();
  // HU-18 / G3P-85: los avisos viven en su propio almacén; se delegan antes del CORS general.
  const rutaPedida = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  if (esRutaNotificacionesUsuario(rutaPedida)) {
    if (!notificaciones) {
      aplicarCors(req, res);
      responder(res, 501, { mensaje: "Operación no soportada por el almacén" });
      return;
    }
    manejarNotificacionesUsuario(notificaciones, req, res);
    return;
  }
  // HU-19 / G3P-124: exportación del evento a calendario externo (.ics).
  const eventoCalendario = eventoDeRutaCalendario(rutaPedida);
  if (eventoCalendario !== null) {
    manejarCalendario(store, eventoCalendario, req, res, ahora);
    return;
  }

  aplicarCors(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const usuarioEnRuta = idDeUsuarioEnRuta(req);
  if (usuarioEnRuta) {
    manejarEventosUsuario(store, usuarioEnRuta, req, res);
    return;
  }

  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const ruta = url.pathname;
  if (req.method === "GET" && (ruta === "/api/v1/events" || ruta === "/events")) {
    const deporte = url.searchParams.get("deporte")?.trim().toLowerCase() ?? "";
    if (deporte && deporte !== "todos" && !esDeporteValido(deporte)) {
      responder(res, 400, { mensaje: "Modalidad deportiva no válida" });
      return;
    }
    const nivel = url.searchParams.get("nivel")?.trim().toLowerCase() ?? "";
    if (nivel && nivel !== "todos" && !esNivelValido(nivel)) {
      responder(res, 400, { mensaje: "Nivel no válido" });
      return;
    }
    const campus = url.searchParams.get("campus")?.trim() ?? "";
    const diasParseados = leerDiasConsulta(url.searchParams);
    if (!diasParseados.ok) {
      responder(res, 400, { mensaje: diasParseados.mensaje });
      return;
    }
    const franja = url.searchParams.get("franja")?.trim().toLowerCase() ?? "";
    if (franja && franja !== "todas" && !esFranjaHorariaValida(franja)) {
      responder(res, 400, { mensaje: "Franja horaria no válida" });
      return;
    }
    const busqueda = leerBusquedaUbicacion(url.searchParams);
    if (busqueda.tipo === "error") {
      responder(res, 400, busqueda.cuerpo);
      return;
    }
    const activos = eventosActivos(store.listarEventos(), ahora);
    const filtrados = filtrarCatalogo(activos, {
      deporte,
      nivel,
      campus,
      dias: diasParseados.dias,
      franja,
    });
    if (busqueda.tipo === "ok") {
      const eventos = eventosEnRadio(filtrados, busqueda.ubicacion, busqueda.radioKm);
      responder(res, 200, { eventos, busqueda: { ubicacion: busqueda.ubicacion, radioKm: busqueda.radioKm } });
      return;
    }
    responder(res, 200, { eventos: filtrados });
    return;
  }

  // HU-21 / G3P-89: historial de reservas confirmadas o asistidas, solo con actividades concluidas.
  if (req.method === "GET" && (ruta === "/api/v1/me/events/history" || ruta === "/me/events/history")) {
    const usuarioId = cabecera(req, "x-user-id");
    if (!usuarioId) {
      responder(res, 400, { mensaje: "Falta la cabecera X-User-Id" });
      return;
    }

    const eventosParticipados = new Set(
      store
        .listarReservasPorUsuario(usuarioId)
        .filter((reserva) => reserva.estado === "confirmada" || reserva.estado === "asistida")
        .map((reserva) => reserva.eventoId),
    );
    const eventos = actividadesHistoricas(
      store.listarEventos().filter((evento) => eventosParticipados.has(evento.id)),
      ahora,
    );
    responder(res, 200, { eventos });
    return;
  }

  // HU-17 / G3P-52: mis actividades futuras con reserva confirmada. El usuario llega en X-User-Id (§5 de AGENTS.md).
  if (req.method === "GET" && (ruta === "/api/v1/me/events" || ruta === "/me/events")) {
    const usuarioId = cabecera(req, "x-user-id");
    if (!usuarioId) {
      responder(res, 400, { mensaje: "Falta la cabecera X-User-Id" });
      return;
    }
    responder(res, 200, { eventos: actividadesProximas(store.listarEventosPorUsuario(usuarioId), ahora) });
    return;
  }

  // HU-14 / G3P-102: reservas activas del usuario (confirmadas y en lista de espera con su número de turno).
  if (req.method === "GET" && (ruta === "/api/v1/me/reservations" || ruta === "/me/reservations")) {
    const usuarioId = cabecera(req, "x-user-id");
    if (!usuarioId) {
      responder(res, 400, { mensaje: "Falta la cabecera X-User-Id" });
      return;
    }
    const reservas = store.listarReservasActivasPorUsuario
      ? store.listarReservasActivasPorUsuario(usuarioId)
      : store
          .listarReservasPorUsuario(usuarioId)
          .filter((reserva) => reserva.estado === "confirmada" || reserva.estado === "en_espera")
          .map((reserva) => ({ ...reserva, turno: null }));
    responder(res, 200, { reservas });
    return;
  }

  const listaAsistenciaEnRuta = ruta.match(/^\/api\/v1\/events\/([^/]+)\/attendance\/?$/);
  if (listaAsistenciaEnRuta && req.method === "GET") {
    const eventoId = decodeURIComponent(listaAsistenciaEnRuta[1]);
    const organizadorId = cabecera(req, "x-user-id");
    if (!organizadorId) {
      responder(res, 401, { mensaje: "Falta la cabecera X-User-Id" });
      return;
    }
    const evento = store.obtenerEvento(eventoId);
    if (!evento) {
      responder(res, 404, { mensaje: "La actividad no existe" });
      return;
    }
    if (evento.organizadorId !== organizadorId) {
      responder(res, 403, { mensaje: "Solo el organizador puede consultar el pase de lista" });
      return;
    }
    const participantes = store
      .listarReservas(eventoId)
      .filter(
        (reserva) =>
          reserva.estado === "confirmada" || reserva.estado === "asistida" || reserva.estado === "no_presentado",
      )
      .map(({ id, usuarioId, estado, asistidaEn }) => ({
        reservaId: id,
        usuarioId,
        estado,
        asistidaEn: asistidaEn ?? null,
      }));
    responder(res, 200, { eventoId, participantes });
    return;
  }

  const marcarAsistenciaEnRuta = ruta.match(
    /^\/api\/v1\/events\/([^/]+)\/reservations\/([^/]+)\/attendance\/?$/,
  );
  if (marcarAsistenciaEnRuta) {
    if (req.method !== "PATCH") {
      req.resume();
      responder(res, 405, { mensaje: "Método no permitido" });
      return;
    }
    const organizadorId = cabecera(req, "x-user-id");
    if (!organizadorId) {
      responder(res, 401, { mensaje: "Falta la cabecera X-User-Id" });
      return;
    }
    try {
      const reserva = store.marcarAsistencia(
        decodeURIComponent(marcarAsistenciaEnRuta[1]),
        decodeURIComponent(marcarAsistenciaEnRuta[2]),
        organizadorId,
        ahora,
      );
      responder(res, 200, { reserva });
    } catch (error) {
      manejarErrorAsistencia(res, error);
    }
    return;
  }

  // Ficha completa de un evento, también fuera del catálogo activo: el formulario de edición la precarga.
  const eventoEnRuta = ruta.match(/^\/api\/v1\/events\/([^/]+)\/?$/);
  if (req.method === "GET" && eventoEnRuta) {
    const evento = store.obtenerEvento(decodeURIComponent(eventoEnRuta[1]));
    if (!evento) {
      responder(res, 404, { mensaje: "Evento no encontrado" });
      return;
    }
    responder(res, 200, evento);
    return;
  }


  if (req.method === "POST" && ruta === "/api/v1/events") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      try {
        const payload = JSON.parse(body);
        
        // Validación de fecha futura requerida por HU-07
        if (Date.parse(payload.inicio) < ahora.getTime()) {
          responder(res, 400, { mensaje: "La fecha del evento debe ser futura" });
          return;
        }

        const aforoMinimo =
          payload.aforoMinimo === undefined || payload.aforoMinimo === null || payload.aforoMinimo === ""
            ? null
            : payload.aforoMinimo;
        const fechaLimiteInscripcion =
          payload.fechaLimiteInscripcion === undefined ||
          payload.fechaLimiteInscripcion === null ||
          payload.fechaLimiteInscripcion === ""
            ? null
            : payload.fechaLimiteInscripcion;

        if (
          typeof fechaLimiteInscripcion === "string" &&
          ISO_CON_OFFSET.test(fechaLimiteInscripcion) &&
          !Number.isNaN(Date.parse(fechaLimiteInscripcion)) &&
          Date.parse(fechaLimiteInscripcion) <= ahora.getTime()
        ) {
          responder(res, 400, { mensaje: "La fecha límite de inscripción debe ser futura" });
          return;
        }

        const { recurrencia, ...datosEvento } = payload;

        // HU-10 / G3P-115: con «recurrencia» se crea una sesión independiente por fecha, todas en una transacción.
        if (recurrencia !== undefined && recurrencia !== null) {
          if (typeof recurrencia !== "object" || Array.isArray(recurrencia)) {
            responder(res, 400, { mensaje: "La recurrencia debe indicar los días y el número de semanas" });
            return;
          }
          const sesiones = construirSesionesRecurrentes(
            { ...datosEvento, estado: "abierta", aforoMinimo, fechaLimiteInscripcion },
            { dias: recurrencia.dias, semanas: recurrencia.semanas },
            () => `evt_${randomBytes(8).toString("hex")}`,
          );
          store.guardarEventos(sesiones);
          responder(res, 201, { eventos: sesiones });
          return;
        }

        const nuevoEvento = {
          ...datosEvento,
          id: `evt_${Date.now()}`,
          estado: "abierta",
          plazasDisponibles: payload.aforoMaximo,
          aforoMinimo,
          fechaLimiteInscripcion,
        };

        store.guardarEvento(nuevoEvento);
        responder(res, 201, nuevoEvento);
      } catch (error: any) {
        responder(res, 400, { mensaje: error.message || "Datos inválidos" });
      }
    });
    return;
  }

  // HU-09 / G3P-81: POST /api/v1/events/{id}/cancel con { motivo }. Solo el organizador (X-User-Id).
  const cancelacionEnRuta = ruta.match(/^\/api\/v1\/events\/([^/]+)\/cancel\/?$/);
  if (cancelacionEnRuta) {
    if (req.method !== "POST") {
      req.resume();
      responder(res, 405, { mensaje: "Método no permitido" });
      return;
    }
    const eventoId = decodeURIComponent(cancelacionEnRuta[1]);
    const usuarioId = cabecera(req, "x-user-id");
    if (!usuarioId) {
      req.resume();
      responder(res, 401, { mensaje: "Falta la cabecera X-User-Id" });
      return;
    }
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      let cuerpo: unknown;
      try {
        cuerpo = JSON.parse(body);
      } catch {
        responder(res, 400, { mensaje: "El cuerpo de la petición no es JSON válido" });
        return;
      }
      try {
        const motivo = validarMotivoCancelacion(cuerpo);
        responder(res, 200, store.cancelarEvento(eventoId, motivo, usuarioId, ahora));
      } catch (error) {
        manejarErrorCancelacion(res, error);
      }
    });
    return;
  }

  // HU-08 / G3P-56: PATCH /api/v1/events/{id} con los campos editables del evento.
  // G3P-57: solo el organizador (X-User-Id igual a organizadorId) puede editarlo.
  if (eventoEnRuta && req.method === "PATCH") {
    const eventoId = decodeURIComponent(eventoEnRuta[1]);
    const usuarioId = cabecera(req, "x-user-id");
    if (!usuarioId) {
      req.resume();
      responder(res, 401, { mensaje: "Falta la cabecera X-User-Id" });
      return;
    }
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      let cuerpo: unknown;
      try {
        cuerpo = JSON.parse(body);
      } catch {
        responder(res, 400, { mensaje: "El cuerpo de la petición no es JSON válido" });
        return;
      }
      try {
        responder(res, 200, store.actualizarEvento(eventoId, cuerpo, usuarioId, ahora));
      } catch (error) {
        manejarErrorEdicion(res, error);
      }
    });
    return;
  }

  const rutaReserva = parsearRutaReservas(ruta);
  if (!rutaReserva) {
    responder(res, 404, { mensaje: "Ruta no encontrada" });
    return;
  }

  if (req.method === "POST") {
    if (rutaReserva.tipo !== "evento_reservas" || rutaReserva.reservaId) {
      responder(res, 405, { mensaje: "Método no permitido" });
      return;
    }

    const usuarioId = cabecera(req, "x-user-id");
    if (!usuarioId) {
      responder(res, 400, { mensaje: "Falta la cabecera X-User-Id" });
      return;
    }

    try {
      const resultado = store.reservar(rutaReserva.eventoId, usuarioId, relojFijo);
      responder(res, 201, {
        id: resultado.reserva.id,
        eventoId: resultado.reserva.eventoId,
        usuarioId: resultado.reserva.usuarioId,
        estado: resultado.reserva.estado,
        creadaEn: resultado.reserva.creadaEn,
        plazasDisponibles: resultado.plazasDisponibles,
        turno: resultado.turno,
      });
    } catch (error) {
      manejarErrorReserva(res, error, "No se ha podido completar la reserva");
    }
    return;
  }

  if (req.method === "DELETE" || req.method === "PATCH") {
    const usuarioId = cabecera(req, "x-user-id");

    try {
      let resultado;
      if (rutaReserva.tipo === "reserva_directa" || (rutaReserva.tipo === "evento_reservas" && rutaReserva.reservaId)) {
        const idAUsar = rutaReserva.reservaId!;
        const eventoEsperado = rutaReserva.tipo === "evento_reservas" ? rutaReserva.eventoId : undefined;
        if (store.cancelarReservaPorId) {
          resultado = store.cancelarReservaPorId(idAUsar, usuarioId || undefined, ahora, eventoEsperado);
        } else if (rutaReserva.tipo === "evento_reservas") {
          resultado = store.cancelarReserva(rutaReserva.eventoId, usuarioId, ahora);
        } else {
          responder(res, 501, { mensaje: "Operación no soportada por el almacén" });
          return;
        }
      } else {
        if (!usuarioId) {
          responder(res, 400, { mensaje: "Falta la cabecera X-User-Id" });
          return;
        }
        resultado = store.cancelarReserva(rutaReserva.eventoId, usuarioId, ahora);
      }

      responder(res, 200, {
        id: resultado.reserva.id,
        eventoId: resultado.reserva.eventoId,
        usuarioId: resultado.reserva.usuarioId,
        estado: resultado.reserva.estado,
        plazasDisponibles: resultado.plazasDisponibles,
        plazaPromovida: Boolean(resultado.promovida),
        mensaje: resultado.promovida
          ? "Inscripción cancelada correctamente. La plaza se ha asignado al primer usuario de la lista de espera."
          : "Inscripción cancelada correctamente",
      });
    } catch (error) {
      manejarErrorReserva(res, error, "No se ha podido cancelar la inscripción");
    }
    return;
  }

  responder(res, 405, { mensaje: "Método no permitido" });
}

type RutaReserva =
  | { tipo: "evento_reservas"; eventoId: string; reservaId?: string }
  | { tipo: "reserva_directa"; reservaId: string };

function parsearRutaReservas(ruta: string): RutaReserva | null {
  const mEvento = ruta.match(/^(?:\/api\/v1)?\/events\/([^/]+)\/reservations(?:\/([^/]+))?\/?$/);
  if (mEvento) {
    return {
      tipo: "evento_reservas",
      eventoId: decodeURIComponent(mEvento[1]),
      reservaId: mEvento[2] ? decodeURIComponent(mEvento[2]) : undefined,
    };
  }
  const mDirecta = ruta.match(/^(?:\/api\/v1)?\/reservations\/([^/]+)\/?$/);
  if (mDirecta) {
    return {
      tipo: "reserva_directa",
      reservaId: decodeURIComponent(mDirecta[1]),
    };
  }
  return null;
}

function manejarErrorReserva(res: ServerResponse, error: unknown, fallbackMensaje: string): void {
  if (error instanceof ErrorDeReserva) {
    let status = 400;
    if (error.codigo === "no_encontrado") status = 404;
    else if (error.codigo === "duplicada" || error.codigo === "ya_cancelada" || error.codigo === "solapamiento_horario") {
      status = 409;
    } else if (error.codigo === "evento_iniciado" || error.codigo === "inscripcion_cerrada") {
      status = 400;
    } else if (error.codigo === "usuario_invalido") {
      status = 400;
    }
    const cuerpo =
      error.codigo === "solapamiento_horario"
        ? { codigo: error.codigo, mensaje: error.message }
        : { mensaje: error.message };
    responder(res, status, cuerpo);
    return;
  }
  responder(res, 500, { mensaje: fallbackMensaje });
}

function manejarErrorAsistencia(res: ServerResponse, error: unknown): void {
  if (error instanceof ErrorDeAsistencia) {
    const status: Record<ErrorDeAsistencia["codigo"], number> = {
      evento_no_encontrado: 404,
      reserva_no_encontrada: 404,
      sin_usuario: 401,
      no_organizador: 403,
      fuera_de_horario: 409,
      reserva_no_confirmada: 409,
    };
    responder(res, status[error.codigo], { mensaje: error.message });
    return;
  }
  responder(res, 500, { mensaje: "No se ha podido registrar la asistencia" });
}


const ESTADO_ERROR_EDICION: Record<ErrorDeEdicion["codigo"], number> = {
  no_encontrado: 404,
  sin_usuario: 401,
  no_organizador: 403,
  datos_invalidos: 400,
  campo_bloqueado: 400,
  fecha_pasada: 400,
  aforo_insuficiente: 409,
};

function manejarErrorEdicion(res: ServerResponse, error: unknown): void {
  if (error instanceof ErrorDeEdicion) {
    responder(res, ESTADO_ERROR_EDICION[error.codigo], { mensaje: error.message });
    return;
  }
  responder(res, 500, { mensaje: "No se ha podido actualizar el evento" });
}

const ESTADO_ERROR_CANCELACION: Record<ErrorDeCancelacion["codigo"], number> = {
  no_encontrado: 404,
  sin_usuario: 401,
  no_organizador: 403,
  motivo_invalido: 400,
  ya_cancelada: 409,
  finalizada: 409,
};

function manejarErrorCancelacion(res: ServerResponse, error: unknown): void {
  if (error instanceof ErrorDeCancelacion) {
    responder(res, ESTADO_ERROR_CANCELACION[error.codigo], { mensaje: error.message });
    return;
  }
  responder(res, 500, { mensaje: "No se ha podido cancelar la actividad" });
}

function idDeUsuarioEnRuta(req: IncomingMessage): string | undefined {
  const ruta = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  const coincidencia = ruta.match(/^(?:\/api\/v1)?\/users\/([^/]+)\/events\/?$/);
  return coincidencia ? decodeURIComponent(coincidencia[1]) : undefined;
}

function cabecera(req: IncomingMessage, nombre: string): string {
  const valor = req.headers[nombre];
  const texto = Array.isArray(valor) ? valor[0] : valor;
  return texto?.trim() ?? "";
}

function aplicarCors(req: IncomingMessage, res: ServerResponse): void {
  const origen = req.headers.origin;
  if (typeof origen !== "string" || !ORIGEN_LOCAL.test(origen)) {
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", origen);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-User-Id");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, PATCH, OPTIONS");
}

function responder(res: ServerResponse, status: number, cuerpo: unknown): void {
  const json = JSON.stringify(cuerpo);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
  });
  res.end(json);
}
