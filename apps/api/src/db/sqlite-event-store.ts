import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { EventStore, ReservaConTurno, ResultadoCancelacion, ResultadoReserva } from "../domain/event-store.ts";
import { fechaIsoConOffset } from "../domain/fecha.ts";
import { assertEvento, assertReserva, inscripcionCerradaPorLimite, type Evento, type Reserva } from "../domain/modelo.ts";
import { ErrorDeReserva } from "../domain/errores-reserva.ts";
import { ErrorDeAsistencia } from "../domain/errores-asistencia.ts";
import { asegurarOrganizador, ErrorDeEdicion, validarCambiosEvento } from "../domain/edicion-evento.ts";
import { asegurarCancelable, ErrorDeCancelacion } from "../domain/cancelacion-evento.ts";
import { MENSAJE_SOLAPAMIENTO, buscarSolapamientoConfirmado } from "../domain/solapamiento.ts";

type EventoRow = {
  id: string;
  titulo: string;
  deporte: Evento["deporte"];
  nivel: Evento["nivel"];
  descripcion: string;
  inicio: string;
  fin: string;
  lugar_nombre: string;
  lugar_punto_encuentro: string;
  lugar_municipio: string;
  lugar_direccion: string;
  lugar_lat: number;
  lugar_lng: number;
  capacidad: number;
  plazas_libres: number;
  aforo_minimo: number | null;
  fecha_limite_inscripcion: string | null;
  material: string;
  estado: Evento["estado"];
  organizador_id: string;
  community_group_id: string | null;
  routine_id: string | null;
  motivo_cancelacion: string | null;
  imagen_url: string | null;
};

type ReservaRow = {
  id: string;
  evento_id: string;
  usuario_id: string;
  estado: Reserva["estado"];
  creada_en: string;
  asistida_en?: string | null;
};

const EVENTO_COLUMNS = `
  id, titulo, deporte, nivel, descripcion, inicio, fin,
  lugar_nombre, lugar_punto_encuentro, lugar_municipio, lugar_direccion,
  lugar_lat, lugar_lng, capacidad, plazas_libres, aforo_minimo, fecha_limite_inscripcion,
  material, estado, organizador_id, community_group_id, routine_id, motivo_cancelacion, imagen_url
`;

// Orden de llegada a la lista de espera. creada_en lleva el offset local, que cambia con el horario de verano.
const ORDEN_COLA = "unixepoch(creada_en) ASC, rowid ASC";

function eventoDesdeFila(row: EventoRow): Evento {
  const evento: Evento = {
    id: row.id,
    titulo: row.titulo,
    deporte: row.deporte,
    nivel: row.nivel,
    descripcion: row.descripcion,
    inicio: row.inicio,
    fin: row.fin,
    lugar: {
      nombre: row.lugar_nombre,
      puntoEncuentro: row.lugar_punto_encuentro,
      municipio: row.lugar_municipio,
      direccion: row.lugar_direccion,
      lat: row.lugar_lat,
      lng: row.lugar_lng,
    },
    aforoMaximo: row.capacidad,
    plazasDisponibles: row.plazas_libres,
    aforoMinimo: row.aforo_minimo,
    fechaLimiteInscripcion: row.fecha_limite_inscripcion,
    material: JSON.parse(row.material) as string[],
    estado: row.estado,
    organizadorId: row.organizador_id,
    communityGroupId: row.community_group_id,
    routineId: row.routine_id,
  };
  if (row.motivo_cancelacion !== null) {
    evento.motivoCancelacion = row.motivo_cancelacion;
  }
  if (row.imagen_url !== null) {
    evento.imagenUrl = row.imagen_url;
  }
  return evento;
}

function reservaDesdeFila(row: ReservaRow): Reserva {
  const reserva: Reserva = {
    id: row.id,
    eventoId: row.evento_id,
    usuarioId: row.usuario_id,
    estado: row.estado,
    creadaEn: row.creada_en,
  };
  if (row.asistida_en) {
    reserva.asistidaEn = row.asistida_en;
  }
  return reserva;
}

export class SqliteEventStore implements EventStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  guardarEvento(evento: Evento): void {
    assertEvento(evento);
    this.db
      .prepare(
        `INSERT INTO eventos (${EVENTO_COLUMNS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        evento.id,
        evento.titulo,
        evento.deporte,
        evento.nivel,
        evento.descripcion,
        evento.inicio,
        evento.fin,
        evento.lugar.nombre,
        evento.lugar.puntoEncuentro,
        evento.lugar.municipio,
        evento.lugar.direccion,
        evento.lugar.lat,
        evento.lugar.lng,
        evento.aforoMaximo,
        evento.plazasDisponibles,
        evento.aforoMinimo ?? null,
        evento.fechaLimiteInscripcion ?? null,
        JSON.stringify(evento.material),
        evento.estado,
        evento.organizadorId,
        evento.communityGroupId,
        evento.routineId,
        evento.motivoCancelacion ?? null,
        evento.imagenUrl ?? null,
      );
  }

  guardarEventos(eventos: readonly Evento[]): void {
    // HU-10 / G3P-115: las sesiones de un evento recurrente se guardan todas o ninguna.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const evento of eventos) {
        this.guardarEvento(evento);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
      }
      throw error;
    }
  }

  obtenerEvento(id: string): Evento | undefined {
    const row = this.db.prepare(`SELECT ${EVENTO_COLUMNS} FROM eventos WHERE id = ?`).get(id) as
      | EventoRow
      | undefined;
    return row ? eventoDesdeFila(row) : undefined;
  }

  listarEventos(): Evento[] {
    const rows = this.db.prepare(`SELECT ${EVENTO_COLUMNS} FROM eventos ORDER BY inicio`).all() as unknown as EventoRow[];
    return rows.map(eventoDesdeFila);
  }

  guardarReserva(reserva: Reserva): void {
    assertReserva(reserva);
    this.db
      .prepare(
        `INSERT INTO reservas (id, evento_id, usuario_id, estado, creada_en, asistida_en)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(reserva.id, reserva.eventoId, reserva.usuarioId, reserva.estado, reserva.creadaEn, reserva.asistidaEn ?? null);
  }

  listarReservas(eventoId: string): Reserva[] {
    const rows = this.db
      .prepare(
        `SELECT id, evento_id, usuario_id, estado, creada_en, asistida_en
         FROM reservas
         WHERE evento_id = ?
         ORDER BY creada_en ASC, rowid ASC`,
      )
      .all(eventoId) as unknown as ReservaRow[];
    return rows.map(reservaDesdeFila);
  }

  marcarNoPresentados(ahora: Date = new Date()): number {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const resultado = this.db
        .prepare(
          `UPDATE reservas
           SET estado = 'no_presentado'
           WHERE estado = 'confirmada'
             AND evento_id IN (
               SELECT id FROM eventos
               WHERE estado != 'cancelada' AND julianday(fin) <= julianday(?)
             )`,
        )
        .run(fechaIsoConOffset(ahora));
      const actualizadas = Number(resultado.changes);
      this.db.exec("COMMIT");
      return actualizadas;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  marcarAsistencia(eventoId: string, reservaId: string, organizadorId: string, ahora: Date = new Date()): Reserva {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const evento = this.obtenerEvento(eventoId);
      if (!evento) {
        throw new ErrorDeAsistencia("evento_no_encontrado", "La actividad no existe");
      }
      if (!organizadorId.trim()) {
        throw new ErrorDeAsistencia("sin_usuario", "Falta la cabecera X-User-Id");
      }
      if (evento.organizadorId !== organizadorId) {
        throw new ErrorDeAsistencia("no_organizador", "Solo el organizador puede pasar lista");
      }

      const instante = ahora.getTime();
      const inicio = Date.parse(evento.inicio);
      const fin = Date.parse(evento.fin);
      if (!Number.isFinite(inicio) || !Number.isFinite(fin) || instante < inicio || instante >= fin) {
        throw new ErrorDeAsistencia("fuera_de_horario", "La asistencia solo se puede marcar durante la actividad");
      }

      const fila = this.db
        .prepare(
          `SELECT id, evento_id, usuario_id, estado, creada_en, asistida_en
           FROM reservas
           WHERE id = ? AND evento_id = ?`,
        )
        .get(reservaId, eventoId) as ReservaRow | undefined;
      if (!fila) {
        throw new ErrorDeAsistencia("reserva_no_encontrada", "No existe esa inscripción en la actividad");
      }
      if (fila.estado !== "confirmada") {
        throw new ErrorDeAsistencia("reserva_no_confirmada", "Solo se puede marcar la asistencia de una plaza confirmada");
      }

      const resultado = this.db
        .prepare(
          `UPDATE reservas
           SET estado = 'asistida', asistida_en = ?
           WHERE id = ? AND evento_id = ? AND estado = 'confirmada'`,
        )
        .run(fechaIsoConOffset(ahora), reservaId, eventoId);
      if (Number(resultado.changes) !== 1) {
        throw new ErrorDeAsistencia("reserva_no_confirmada", "La inscripción ya no está confirmada");
      }

      const actualizada = this.db
        .prepare(
          `SELECT id, evento_id, usuario_id, estado, creada_en, asistida_en
           FROM reservas WHERE id = ?`,
        )
        .get(reservaId) as ReservaRow;
      this.db.exec("COMMIT");
      return reservaDesdeFila(actualizada);
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private calcularTurnoEnEspera(eventoId: string, reservaId: string): number | null {
    const fila = this.db
      .prepare(
        `SELECT creada_en, rowid AS orden
         FROM reservas
         WHERE id = ? AND evento_id = ? AND estado = 'en_espera'`,
      )
      .get(reservaId, eventoId) as { creada_en: string; orden: number } | undefined;
    if (!fila) return null;

    const conteo = this.db
      .prepare(
        `SELECT COUNT(*) AS posicion
         FROM reservas
         WHERE evento_id = ?
           AND estado = 'en_espera'
           AND (unixepoch(creada_en) < unixepoch(?) OR (unixepoch(creada_en) = unixepoch(?) AND rowid <= ?))`,
      )
      .get(eventoId, fila.creada_en, fila.creada_en, fila.orden) as { posicion: number };
    return Number(conteo.posicion);
  }

  obtenerTurnoListaEspera(eventoId: string, usuarioId: string): number | null {
    const usuario = usuarioId.trim();
    if (!usuario) return null;
    const row = this.db
      .prepare(
        `SELECT id
         FROM reservas
         WHERE evento_id = ? AND usuario_id = ? AND estado = 'en_espera'
         ORDER BY ${ORDEN_COLA}
         LIMIT 1`,
      )
      .get(eventoId, usuario) as { id: string } | undefined;
    return row ? this.calcularTurnoEnEspera(eventoId, row.id) : null;
  }

  listarListaEspera(eventoId: string): ReservaConTurno[] {
    const rows = this.db
      .prepare(
        `SELECT id, evento_id, usuario_id, estado, creada_en
         FROM reservas
         WHERE evento_id = ? AND estado = 'en_espera'
         ORDER BY ${ORDEN_COLA}`,
      )
      .all(eventoId) as unknown as ReservaRow[];
    return rows.map((row, indice) => ({
      ...reservaDesdeFila(row),
      turno: indice + 1,
    }));
  }

  listarReservasActivasPorUsuario(usuarioId: string): ReservaConTurno[] {
    const usuario = usuarioId.trim();
    if (!usuario) return [];
    const rows = this.db
      .prepare(
        `SELECT id, evento_id, usuario_id, estado, creada_en
         FROM reservas
         WHERE usuario_id = ? AND estado IN ('confirmada', 'en_espera')
         ORDER BY creada_en ASC, rowid ASC`,
      )
      .all(usuario) as unknown as ReservaRow[];
    return rows.map((row) => {
      const reserva = reservaDesdeFila(row);
      return {
        ...reserva,
        turno: reserva.estado === "en_espera" ? this.calcularTurnoEnEspera(reserva.eventoId, reserva.id) : null,
      };
    });
  }

  listarReservasPorUsuario(usuarioId: string): Reserva[] {
    const usuario = usuarioId.trim();
    if (!usuario) return [];
    const rows = this.db
      .prepare(
        `SELECT id, evento_id, usuario_id, estado, creada_en
         FROM reservas
         WHERE usuario_id = ?
         ORDER BY creada_en DESC, id`,
      )
      .all(usuario) as unknown as ReservaRow[];
    return rows.map(reservaDesdeFila);
  }

  listarEventosPorUsuario(usuarioId: string): Evento[] {
    const usuario = usuarioId.trim();
    if (!usuario) return [];
    const rows = this.db
      .prepare(
        `SELECT ${EVENTO_COLUMNS}
         FROM eventos
         WHERE id IN (
           SELECT evento_id FROM reservas
           WHERE usuario_id = ? AND estado = 'confirmada'
         )
         ORDER BY inicio`,
      )
      .all(usuario) as unknown as EventoRow[];
    return rows.map(eventoDesdeFila);
  }

  /**
   * HU-16 / G3P-105: detecta si el usuario ya tiene alguna reserva confirmada en un evento abierto
   * cuyo intervalo horario [inicio, fin) se solape con el evento indicado.
   */
  buscarSolapamientoConfirmado(eventoId: string, usuarioId: string): Evento | undefined {
    const usuario = usuarioId.trim();
    if (!usuario) return undefined;
    const objetivo = this.obtenerEvento(eventoId);
    if (!objetivo) return undefined;
    const confirmados = this.listarEventosPorUsuario(usuario);
    return buscarSolapamientoConfirmado(objetivo, confirmados);
  }


  actualizarEvento(id: string, cuerpo: unknown, usuarioId: string, ahora: Date = new Date()): Evento {
    // BEGIN IMMEDIATE: ninguna reserva puede colarse entre la comprobación del aforo y la escritura.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const actual = this.obtenerEvento(id);
      if (!actual) {
        throw new ErrorDeEdicion("no_encontrado", "Evento no encontrado");
      }
      asegurarOrganizador(actual, usuarioId);
      const cambios = validarCambiosEvento(cuerpo, actual, ahora);
      const capacidad = cambios.aforoMaximo ?? actual.aforoMaximo;
      const aforoMinimo = "aforoMinimo" in cambios ? cambios.aforoMinimo : (actual.aforoMinimo ?? null);
      const fechaLimiteInscripcion =
        "fechaLimiteInscripcion" in cambios ? cambios.fechaLimiteInscripcion : (actual.fechaLimiteInscripcion ?? null);

      // Las plazas libres se recalculan en SQL a partir de las ocupadas, y el WHERE vuelve a
      // impedir una capacidad por debajo de ellas aunque alguien se salte la validación.
      const resultado = this.db
        .prepare(
          `UPDATE eventos SET
             titulo = ?, descripcion = ?, inicio = ?, fin = ?, nivel = ?,
             lugar_punto_encuentro = ?, material = ?,
             aforo_minimo = ?, fecha_limite_inscripcion = ?,
             plazas_libres = ? - (capacidad - plazas_libres),
             capacidad = ?
           WHERE id = ? AND capacidad - plazas_libres <= ?`,
        )
        .run(
          cambios.titulo ?? actual.titulo,
          cambios.descripcion ?? actual.descripcion,
          cambios.inicio ?? actual.inicio,
          cambios.fin ?? actual.fin,
          cambios.nivel ?? actual.nivel,
          cambios.puntoEncuentro ?? actual.lugar.puntoEncuentro,
          JSON.stringify(cambios.material ?? actual.material),
          aforoMinimo ?? null,
          fechaLimiteInscripcion ?? null,
          capacidad,
          capacidad,
          id,
          capacidad,
        );
      if (Number(resultado.changes) !== 1) {
        throw new ErrorDeEdicion("aforo_insuficiente", "La capacidad no puede ser menor al número de usuarios ya inscritos");
      }

      const actualizado = this.obtenerEvento(id)!;
      this.db.exec("COMMIT");
      return actualizado;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
      }
      throw error;
    }
  }

  cancelarEvento(id: string, motivo: string, usuarioId: string, ahora: Date = new Date()): Evento {
    // BEGIN IMMEDIATE: ninguna reserva puede entrar entre la comprobación y el cierre del evento.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const actual = this.obtenerEvento(id);
      if (!actual) {
        throw new ErrorDeCancelacion("no_encontrado", "Evento no encontrado");
      }
      asegurarCancelable(actual, usuarioId, ahora);

      // Se liberan las inscripciones: las confirmadas y en espera pasan a «cancelada»
      // y todas las plazas vuelven a quedar libres.
      this.db
        .prepare(
          `UPDATE reservas SET estado = 'cancelada'
           WHERE evento_id = ? AND estado IN ('confirmada', 'en_espera')`,
        )
        .run(id);
      const resultado = this.db
        .prepare(
          `UPDATE eventos
           SET estado = 'cancelada', motivo_cancelacion = ?, plazas_libres = capacidad
           WHERE id = ? AND estado = 'abierta'`,
        )
        .run(motivo, id);
      if (Number(resultado.changes) !== 1) {
        throw new ErrorDeCancelacion("ya_cancelada", "La actividad ya estaba cancelada");
      }

      const cancelado = this.obtenerEvento(id)!;
      this.db.exec("COMMIT");
      return cancelado;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
      }
      throw error;
    }
  }

  reservar(eventoId: string, usuarioId: string, ahora?: Date): ResultadoReserva {
    const usuario = usuarioId.trim();
    if (usuario.length === 0) {
      throw new ErrorDeReserva("usuario_invalido", "El usuario de la reserva es obligatorio");
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      // El instante se fija con el bloqueo ya tomado: antes, quien esperase para escribir adelantaría a otros
      // en la cola. `ahora` solo llega desde un reloj simulado.
      const instante = ahora ?? new Date();
      const evento = this.obtenerEvento(eventoId);
      if (!evento) {
        throw new ErrorDeReserva("no_encontrado", "No existe ese evento");
      }
      if (!admiteReserva(evento, instante)) {
        throw new ErrorDeReserva("no_reservable", "Este evento no admite reservas");
      }
      if (inscripcionCerradaPorLimite(evento, instante)) {
        throw new ErrorDeReserva(
          "inscripcion_cerrada",
          "El plazo de inscripción ha finalizado y el evento está cerrado",
        );
      }

      const yaActiva = this.db
        .prepare(
          `SELECT id, estado FROM reservas
           WHERE evento_id = ? AND usuario_id = ? AND estado IN ('confirmada', 'en_espera')`,
        )
        .get(eventoId, usuario) as { id: string; estado: Reserva["estado"] } | undefined;
      if (yaActiva) {
        const mensaje =
          yaActiva.estado === "en_espera"
            ? "Ya estás en la lista de espera de este evento"
            : "Ya tienes una reserva confirmada en este evento";
        throw new ErrorDeReserva("duplicada", mensaje);
      }

      // HU-16 / G3P-106: rechaza la inscripción si el usuario ya tiene otra reserva confirmada
      // en el mismo intervalo horario (dentro de BEGIN IMMEDIATE para evitar carreras).
      const solapado = buscarSolapamientoConfirmado(evento, this.listarEventosPorUsuario(usuario));
      if (solapado) {
        throw new ErrorDeReserva("solapamiento_horario", MENSAJE_SOLAPAMIENTO);
      }

      const actualizacion = this.db
        .prepare(
          `UPDATE eventos
           SET plazas_libres = plazas_libres - 1
           WHERE id = ? AND plazas_libres > 0 AND estado = 'abierta'`,
        )
        .run(eventoId);
      const reserva: Reserva = {
        id: `ins_${randomBytes(8).toString("hex")}`,
        eventoId,
        usuarioId: usuario,
        estado: Number(actualizacion.changes) === 1 ? "confirmada" : "en_espera",
        creadaEn: fechaIsoConOffset(instante),
      };
      this.guardarReserva(reserva);
      const turno = reserva.estado === "en_espera" ? this.calcularTurnoEnEspera(eventoId, reserva.id) : null;
      const plazasDisponibles =
        reserva.estado === "confirmada" ? evento.plazasDisponibles - 1 : evento.plazasDisponibles;
      this.db.exec("COMMIT");
      return { reserva, plazasDisponibles, turno };
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
      }
      if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
        throw new ErrorDeReserva("duplicada", "Ya tienes una reserva activa en este evento");
      }
      throw error;
    }
  }

  obtenerReserva(id: string): Reserva | undefined {
    const row = this.db
      .prepare(
        `SELECT id, evento_id, usuario_id, estado, creada_en
         FROM reservas
         WHERE id = ?`,
      )
      .get(id) as ReservaRow | undefined;
    return row ? reservaDesdeFila(row) : undefined;
  }

  /**
   * HU-15 / G3P-119: registra la baja y, si era plaza confirmada en un evento abierto,
   * promueve automáticamente al turno #1 de la lista de espera dentro de la misma transacción
   * sin exponer la plaza como libre al público general. Solo si la cola está vacía suma +1 plaza.
   */
  private ejecutarCancelacionActiva(row: ReservaRow, evento: Evento): ResultadoCancelacion {
    this.db
      .prepare(`UPDATE reservas SET estado = 'cancelada' WHERE id = ?`)
      .run(row.id);

    let plazasDisponibles = evento.plazasDisponibles;
    let promovida: Reserva | null = null;

    if (row.estado === "confirmada") {
      const siguienteEnCola =
        evento.estado === "abierta"
          ? (this.db
              .prepare(
                `SELECT id, evento_id, usuario_id, estado, creada_en
                 FROM reservas
                 WHERE evento_id = ? AND estado = 'en_espera'
                 ORDER BY ${ORDEN_COLA}
                 LIMIT 1`,
              )
              .get(evento.id) as ReservaRow | undefined)
          : undefined;

      if (siguienteEnCola) {
        this.db
          .prepare(`UPDATE reservas SET estado = 'confirmada' WHERE id = ? AND estado = 'en_espera'`)
          .run(siguienteEnCola.id);
        promovida = reservaDesdeFila({ ...siguienteEnCola, estado: "confirmada" });
      } else {
        this.db
          .prepare(
            `UPDATE eventos
             SET plazas_libres = MIN(capacidad, plazas_libres + 1)
             WHERE id = ?`,
          )
          .run(evento.id);
        plazasDisponibles = Math.min(evento.aforoMaximo, evento.plazasDisponibles + 1);
      }
    }

    return {
      reserva: {
        id: row.id,
        eventoId: row.evento_id,
        usuarioId: row.usuario_id,
        estado: "cancelada",
        creadaEn: row.creada_en,
      },
      plazasDisponibles,
      promovida,
    };
  }

  cancelarReserva(eventoId: string, usuarioId: string, ahora: Date = new Date()): ResultadoCancelacion {
    const usuario = usuarioId.trim();
    if (usuario.length === 0) {
      throw new ErrorDeReserva("usuario_invalido", "El usuario de la reserva es obligatorio");
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const evento = this.obtenerEvento(eventoId);
      if (!evento) {
        throw new ErrorDeReserva("no_encontrado", "No existe ese evento");
      }

      const inicio = Date.parse(evento.inicio);
      if (Number.isFinite(inicio) && ahora.getTime() >= inicio) {
        throw new ErrorDeReserva(
          "evento_iniciado",
          "No se puede cancelar una inscripción de un evento que ya ha comenzado",
        );
      }
      if (inscripcionCerradaPorLimite(evento, ahora)) {
        throw new ErrorDeReserva(
          "inscripcion_cerrada",
          "El plazo límite de inscripción ha pasado; no se permiten cancelaciones directas",
        );
      }

      const row = this.db
        .prepare(
          `SELECT id, evento_id, usuario_id, estado, creada_en
           FROM reservas
           WHERE evento_id = ? AND usuario_id = ? AND estado IN ('confirmada', 'en_espera')
           ORDER BY creada_en DESC
           LIMIT 1`,
        )
        .get(eventoId, usuario) as ReservaRow | undefined;

      if (!row) {
        const canceladaPrevia = this.db
          .prepare(
            `SELECT id FROM reservas
             WHERE evento_id = ? AND usuario_id = ? AND estado = 'cancelada'`,
          )
          .get(eventoId, usuario);
        if (canceladaPrevia) {
          throw new ErrorDeReserva("ya_cancelada", "La inscripción ya estaba cancelada");
        }
        throw new ErrorDeReserva(
          "no_encontrado",
          "No se ha encontrado ninguna reserva activa para este evento",
        );
      }

      const resultado = this.ejecutarCancelacionActiva(row, evento);
      this.db.exec("COMMIT");
      return resultado;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
      }
      throw error;
    }
  }

  cancelarReservaPorId(
    reservaId: string,
    usuarioId?: string,
    ahora: Date = new Date(),
    eventoIdEsperado?: string,
  ): ResultadoCancelacion {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(
          `SELECT id, evento_id, usuario_id, estado, creada_en
           FROM reservas
           WHERE id = ?`,
        )
        .get(reservaId) as ReservaRow | undefined;

      if (!row || (eventoIdEsperado && row.evento_id !== eventoIdEsperado)) {
        throw new ErrorDeReserva("no_encontrado", "No se ha encontrado la reserva");
      }

      if (usuarioId && row.usuario_id !== usuarioId.trim()) {
        throw new ErrorDeReserva("usuario_invalido", "La reserva no pertenece a este usuario");
      }

      if (row.estado === "cancelada") {
        throw new ErrorDeReserva("ya_cancelada", "La inscripción ya estaba cancelada");
      }
      if (row.estado !== "confirmada" && row.estado !== "en_espera") {
        throw new ErrorDeReserva("no_encontrado", "La inscripción no está activa");
      }

      const evento = this.obtenerEvento(row.evento_id);
      if (!evento) {
        throw new ErrorDeReserva("no_encontrado", "No existe ese evento");
      }

      const inicio = Date.parse(evento.inicio);
      if (Number.isFinite(inicio) && ahora.getTime() >= inicio) {
        throw new ErrorDeReserva(
          "evento_iniciado",
          "No se puede cancelar una inscripción de un evento que ya ha comenzado",
        );
      }
      if (inscripcionCerradaPorLimite(evento, ahora)) {
        throw new ErrorDeReserva(
          "inscripcion_cerrada",
          "El plazo límite de inscripción ha pasado; no se permiten cancelaciones directas",
        );
      }

      const resultado = this.ejecutarCancelacionActiva(row, evento);
      this.db.exec("COMMIT");
      return resultado;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
      }
      throw error;
    }
  }
}

function admiteReserva(evento: Evento, ahora: Date = new Date()): boolean {
  if (evento.estado !== "abierta") {
    return false;
  }
  const fin = Date.parse(evento.fin);
  return Number.isFinite(fin) && fin > ahora.getTime();
}
