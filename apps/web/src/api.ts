import type { CuerpoActualizacion } from "./edicion";
import type {
  BusquedaUbicacion,
  EstadoReserva,
  Evento,
  EventoConDistancia,
  Notificacion,
  ParticipantePaseLista,
  ReservaUsuario,
  ResultadoCancelacion,
  ResultadoReserva,
} from "./tipos";

export class ApiError extends Error {
  readonly status: number;
  /** Código estable que envía la API en algunos errores (p. ej. "ubicacion_desconocida"). */
  readonly codigo?: string;

  constructor(status: number, message: string, codigo?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.codigo = codigo;
  }
}

export async function cargarEventos(): Promise<Evento[]> {
  const respuesta = await fetch("/api/v1/events");
  if (!respuesta.ok) {
    throw new ApiError(respuesta.status, "No se han podido cargar las actividades.");
  }

  const datos = (await respuesta.json()) as { eventos: Evento[] };
  return datos.eventos;
}

/**
 * HU-05: eventos activos cuya instalación está dentro del radio (km) de un municipio o código postal.
 * Los textos se envían tal cual los escribió la persona; la API los valida y responde 400 con { codigo, mensaje }.
 */
export async function buscarEventosPorUbicacion(
  ubicacion: string,
  radioKm: string,
): Promise<{ eventos: EventoConDistancia[]; busqueda: BusquedaUbicacion }> {
  const consulta = new URLSearchParams({ ubicacion: ubicacion.trim(), radioKm: radioKm.trim() });
  const respuesta = await fetch(`/api/v1/events?${consulta.toString()}`);
  if (!respuesta.ok) {
    const cuerpo = (await respuesta.json().catch(() => ({}))) as { mensaje?: string; codigo?: string };
    throw new ApiError(respuesta.status, cuerpo.mensaje || "No se ha podido completar la búsqueda por ubicación.", cuerpo.codigo);
  }
  return (await respuesta.json()) as { eventos: EventoConDistancia[]; busqueda: BusquedaUbicacion };
}

/** Lee un evento de la base con sus datos actuales (GET /api/v1/events/{id}). */
export async function cargarEvento(eventoId: string): Promise<Evento> {
  const respuesta = await fetch(`/api/v1/events/${encodeURIComponent(eventoId)}`);
  if (!respuesta.ok) {
    throw new ApiError(
      respuesta.status,
      respuesta.status === 404 ? "La actividad ya no existe." : "No se han podido cargar los datos de la actividad.",
    );
  }
  return (await respuesta.json()) as Evento;
}

export async function cargarPaseLista(eventoId: string, usuarioId: string): Promise<ParticipantePaseLista[]> {
  const respuesta = await fetch(`/api/v1/events/${encodeURIComponent(eventoId)}/attendance`, {
    headers: { "X-User-Id": usuarioId },
  });
  const datos = (await respuesta.json().catch(() => ({}))) as {
    participantes?: ParticipantePaseLista[];
    mensaje?: string;
  };
  if (!respuesta.ok) {
    throw new ApiError(respuesta.status, datos.mensaje || "No se ha podido cargar el pase de lista.");
  }
  if (!Array.isArray(datos.participantes)) {
    throw new ApiError(500, "La respuesta del pase de lista no tiene un formato válido.");
  }
  return datos.participantes;
}

export async function marcarAsistencia(
  eventoId: string,
  reservaId: string,
  usuarioId: string,
): Promise<ParticipantePaseLista> {
  const respuesta = await fetch(
    `/api/v1/events/${encodeURIComponent(eventoId)}/reservations/${encodeURIComponent(reservaId)}/attendance`,
    {
      method: "PATCH",
      headers: { "X-User-Id": usuarioId },
    },
  );
  const datos = (await respuesta.json().catch(() => ({}))) as {
    reserva?: {
      id: string;
      usuarioId: string;
      estado: ParticipantePaseLista["estado"];
      asistidaEn?: string | null;
    };
    mensaje?: string;
  };
  if (!respuesta.ok) {
    throw new ApiError(respuesta.status, datos.mensaje || "No se ha podido registrar la asistencia.");
  }
  if (
    !datos.reserva ||
    typeof datos.reserva.id !== "string" ||
    typeof datos.reserva.usuarioId !== "string" ||
    datos.reserva.estado !== "asistida" ||
    typeof datos.reserva.asistidaEn !== "string"
  ) {
    throw new ApiError(500, "La respuesta de asistencia no tiene un formato válido.");
  }
  return {
    reservaId: datos.reserva.id,
    usuarioId: datos.reserva.usuarioId,
    estado: datos.reserva.estado,
    asistidaEn: datos.reserva.asistidaEn,
  };
}

/** HU-08 / G3P-58: guarda los cambios de un evento (PATCH /api/v1/events/{id}). Solo puede hacerlo su organizador. */
export async function actualizarEvento(eventoId: string, cuerpo: CuerpoActualizacion, usuarioId: string): Promise<Evento> {
  const respuesta = await fetch(`/api/v1/events/${encodeURIComponent(eventoId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-User-Id": usuarioId },
    body: JSON.stringify(cuerpo),
  });
  const datos = (await respuesta.json().catch(() => ({}))) as Evento | { mensaje?: string };
  if (!respuesta.ok) {
    throw new ApiError(
      respuesta.status,
      "mensaje" in datos && datos.mensaje ? datos.mensaje : "No se han podido guardar los cambios.",
    );
  }
  return datos as Evento;
}

/**
 * HU-09 / G3P-80: el organizador cancela una actividad indicando el motivo.
 * Contrato que implementa G3P-81: POST /api/v1/events/{id}/cancel con { motivo } y X-User-Id.
 * Responde el evento con estado «cancelada».
 */
export async function cancelarEvento(eventoId: string, motivo: string, usuarioId: string): Promise<Evento> {
  const respuesta = await fetch(`/api/v1/events/${encodeURIComponent(eventoId)}/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-User-Id": usuarioId },
    body: JSON.stringify({ motivo }),
  });
  const datos = (await respuesta.json().catch(() => ({}))) as Evento | { mensaje?: string };
  if (!respuesta.ok) {
    const porDefecto =
      respuesta.status === 403
        ? "Solo el organizador de la actividad puede cancelarla."
        : respuesta.status === 404
          ? "El servicio de cancelación de actividades aún no está disponible."
          : respuesta.status === 409
            ? "La actividad ya ha finalizado o ya estaba cancelada."
            : "No se ha podido cancelar la actividad.";
    // Mientras G3P-81 no exista, la API responde «Ruta no encontrada»: se sustituye por un texto comprensible.
    const mensajeApi = "mensaje" in datos && datos.mensaje && datos.mensaje !== "Ruta no encontrada" ? datos.mensaje : "";
    throw new ApiError(respuesta.status, mensajeApi || porDefecto);
  }
  return datos as Evento;
}

export async function reservarPlaza(eventoId: string, usuarioId: string): Promise<ResultadoReserva> {
  const respuesta = await fetch(`/api/v1/events/${encodeURIComponent(eventoId)}/reservations`, {
    method: "POST",
    headers: { "X-User-Id": usuarioId },
  });
  const cuerpo = (await respuesta.json()) as ResultadoReserva | { mensaje?: string; codigo?: string };

  if (!respuesta.ok) {
    throw new ApiError(
      respuesta.status,
      "mensaje" in cuerpo && cuerpo.mensaje ? cuerpo.mensaje : "No se ha podido completar la reserva.",
      "codigo" in cuerpo ? cuerpo.codigo : undefined,
    );
  }

  return cuerpo as ResultadoReserva;
}

/**
 * HU-19 / G3P-125: descarga el .ics del evento (GET /api/v1/events/{id}/calendar.ics).
 * Solo funciona con plaza confirmada; si no, lanza ApiError con el mensaje de la API.
 */
export async function descargarCalendario(eventoId: string, usuarioId: string): Promise<Blob> {
  const respuesta = await fetch(`/api/v1/events/${encodeURIComponent(eventoId)}/calendar.ics`, {
    headers: { "X-User-Id": usuarioId },
  });
  if (!respuesta.ok) {
    let mensaje = "";
    try {
      const cuerpo = (await respuesta.json()) as { mensaje?: string };
      mensaje = typeof cuerpo.mensaje === "string" ? cuerpo.mensaje : "";
    } catch {
      // Respuesta sin JSON (p. ej. un proxy caído): se usa el mensaje por defecto.
    }
    throw new ApiError(respuesta.status, mensaje || "No se ha podido exportar el evento.");
  }
  return respuesta.blob();
}

export async function cancelarInscripcion(
  eventoId: string,
  usuarioId: string,
): Promise<ResultadoCancelacion> {
  const respuesta = await fetch(`/api/v1/events/${encodeURIComponent(eventoId)}/reservations`, {
    method: "DELETE",
    headers: { "X-User-Id": usuarioId },
  });
  const cuerpo = (await respuesta.json()) as ResultadoCancelacion | { mensaje?: string };

  if (!respuesta.ok) {
    throw new ApiError(
      respuesta.status,
      "mensaje" in cuerpo && cuerpo.mensaje ? cuerpo.mensaje : "No se ha podido cancelar la inscripción.",
    );
  }

  return cuerpo as ResultadoCancelacion;
}

/** Consulta /api/v1/me/reservations y devuelve null si hay fallo de red o del servidor. */
export async function consultarInscripcionesUsuario(
  usuarioId: string,
): Promise<Record<string, ReservaUsuario> | null> {
  try {
    const respuesta = await fetch("/api/v1/me/reservations", {
      headers: { "X-User-Id": usuarioId },
    });
    if (!respuesta.ok) return null;
    const datos = (await respuesta.json()) as {
      reservas?: Array<{
        eventoId?: string;
        estado?: EstadoReserva;
        turno?: number | null;
      }>;
    };
    const mapa: Record<string, ReservaUsuario> = {};
    for (const r of datos.reservas || []) {
      if (r.eventoId && (r.estado === "confirmada" || r.estado === "en_espera")) {
        mapa[r.eventoId] = {
          estado: r.estado,
          turno: typeof r.turno === "number" && Number.isInteger(r.turno) && r.turno > 0 ? r.turno : null,
        };
      }
    }
    return mapa;
  } catch {
    return null;
  }
}

export async function cargarInscripcionesUsuario(usuarioId: string): Promise<Record<string, ReservaUsuario>> {
  return (await consultarInscripcionesUsuario(usuarioId)) ?? {};
}

/**
 * Alta de evento (POST /api/v1/events). Devuelve siempre una lista: un único evento,
 * o todas las sesiones si el payload lleva `recurrencia` (HU-10 / G3P-116).
 */
export async function crearEvento(
  datosEvento: Omit<Evento, "id" | "estado" | "plazasDisponibles"> & {
    recurrencia?: { dias: string[]; semanas: number } | null;
  },
): Promise<Evento[]> {
  const respuesta = await fetch("/api/v1/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(datosEvento),
  });

  const cuerpo = (await respuesta.json()) as Evento | { eventos: Evento[] } | { mensaje?: string };

  if (!respuesta.ok) {
    throw new ApiError(
      respuesta.status,
      "mensaje" in cuerpo && cuerpo.mensaje ? cuerpo.mensaje : "No se ha podido publicar el evento."
    );
  }

  return "eventos" in cuerpo && Array.isArray(cuerpo.eventos) ? cuerpo.eventos : [cuerpo as Evento];
}


/** Mis actividades (HU-17): reservas confirmadas con fin futuro, ordenadas por inicio (GET /api/v1/me/events). */
export async function cargarMisActividades(usuarioId: string): Promise<Evento[]> {
  const respuesta = await fetch("/api/v1/me/events", { headers: { "X-User-Id": usuarioId } });
  if (!respuesta.ok) {
    throw new ApiError(respuesta.status, "No se han podido cargar tus actividades.");
  }
  const datos = (await respuesta.json()) as { eventos: Evento[] };
  return datos.eventos;
}

/** Histórico (HU-21): actividades pasadas en las que participó el usuario. */
export async function cargarHistorico(usuarioId: string): Promise<Evento[]> {
  const respuesta = await fetch("/api/v1/me/events/history", { headers: { "X-User-Id": usuarioId } });
  if (!respuesta.ok) {
    throw new ApiError(respuesta.status, "No se ha podido cargar tu historial deportivo.");
  }
  const datos = (await respuesta.json()) as { eventos: Evento[] };
  return datos.eventos;
}

/** Avisos (HU-18 / G3P-86): recordatorios de actividades que aún no han empezado (GET /api/v1/me/notifications). */
export async function cargarNotificaciones(usuarioId: string): Promise<Notificacion[]> {
  const respuesta = await fetch("/api/v1/me/notifications", { headers: { "X-User-Id": usuarioId } });
  if (!respuesta.ok) {
    throw new ApiError(respuesta.status, "No se han podido cargar tus avisos.");
  }
  const datos = (await respuesta.json()) as { notificaciones: Notificacion[] };
  return datos.notificaciones;
}
