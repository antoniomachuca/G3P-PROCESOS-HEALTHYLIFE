export type Deporte = "futbol" | "running" | "padel" | "natacion" | "yoga" | "ciclismo";
export type Nivel = "iniciacion" | "intermedio" | "competicion";
export type DiaSemana = "lunes" | "martes" | "miercoles" | "jueves" | "viernes" | "sabado" | "domingo";
export type FranjaHoraria = "manana" | "tarde" | "noche";
export type EstadoReserva = "confirmada" | "en_espera";
export type EstadoAsistencia = "confirmada" | "asistida" | "no_presentado";

export type Lugar = {
  nombre: string;
  puntoEncuentro: string;
  municipio: string;
  direccion: string;
  lat: number;
  lng: number;
};

export type Evento = {
  id: string;
  titulo: string;
  deporte: Deporte;
  nivel: Nivel;
  descripcion: string;
  inicio: string;
  fin: string;
  lugar: Lugar;
  aforoMaximo: number;
  plazasDisponibles: number;
  aforoMinimo?: number | null;
  fechaLimiteInscripcion?: string | null;
  material: string[];
  estado: "abierta" | "cancelada" | "finalizada";
  organizadorId: string;
  communityGroupId: string | null;
  routineId: string | null;
  // Ruta o URL de la imagen (contracts/eventos.ejemplo.json). Puede ser null.
  imagenUrl?: string | null;
};

export type ResultadoReserva = {
  id: string;
  eventoId: string;
  usuarioId: string;
  estado: EstadoReserva;
  creadaEn: string;
  plazasDisponibles: number;
  turno?: number | null;
};

export type ReservaUsuario = {
  estado: EstadoReserva;
  turno?: number | null;
  promovida?: boolean;
};

export type ResultadoCancelacion = {
  id: string;
  eventoId: string;
  usuarioId: string;
  estado: string;
  plazasDisponibles: number;
  plazaPromovida?: boolean;
  mensaje: string;
};

export type ParticipantePaseLista = {
  reservaId: string;
  usuarioId: string;
  estado: EstadoAsistencia;
  asistidaEn: string | null;
};


/** Punto de partida de una búsqueda por ubicación (GET /api/v1/events?ubicacion=&radioKm=). */
export type UbicacionBuscada = {
  tipo: "municipio" | "codigoPostal";
  municipio: string;
  lat: number;
  lng: number;
};

export type BusquedaUbicacion = {
  ubicacion: UbicacionBuscada;
  radioKm: number;
};

/** Evento devuelto por la búsqueda por ubicación: añade la distancia en km al punto buscado. */
export type EventoConDistancia = Evento & { distanciaKm: number };

// HU-18 / G3P-86: misma forma que GET /api/v1/me/notifications (contracts/notificaciones.ejemplo.json).
export type TipoNotificacion = "recordatorio_24h";

export type Notificacion = {
  id: string;
  tipo: TipoNotificacion;
  usuarioId: string;
  eventoId: string;
  reservaId: string;
  titulo: string;
  mensaje: string;
  inicio: string;
  puntoEncuentro: string;
  lugar: string;
  material: string[];
  creadaEn: string;
};
