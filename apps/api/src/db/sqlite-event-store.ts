import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { EventStore, ResultadoCancelacion, ResultadoReserva } from "../domain/event-store.ts";
import { fechaIsoConOffset } from "../domain/fecha.ts";
import { assertEvento, assertReserva, type Evento, type Reserva } from "../domain/modelo.ts";
import { ErrorDeReserva } from "../domain/errores-reserva.ts";
import { asegurarOrganizador, ErrorDeEdicion, validarCambiosEvento } from "../domain/edicion-evento.ts";
import { asegurarCancelable, ErrorDeCancelacion } from "../domain/cancelacion-evento.ts";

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
  material: string;
  estado: Evento["estado"];
  organizador_id: string;
  community_group_id: string | null;
  routine_id: string | null;
  motivo_cancelacion: string | null;
};

type ReservaRow = {
  id: string;
  evento_id: string;
  usuario_id: string;
  estado: Reserva["estado"];
  creada_en: string;
};

const EVENTO_COLUMNS = `
  id, titulo, deporte, nivel, descripcion, inicio, fin,
  lugar_nombre, lugar_punto_encuentro, lugar_municipio, lugar_direccion,
  lugar_lat, lugar_lng, capacidad, plazas_libres, material, estado,
  organizador_id, community_group_id, routine_id, motivo_cancelacion
`;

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
    material: JSON.parse(row.material) as string[],
    estado: row.estado,
    organizadorId: row.organizador_id,
    communityGroupId: row.community_group_id,
    routineId: row.routine_id,
  };
  if (row.motivo_cancelacion !== null) {
    evento.motivoCancelacion = row.motivo_cancelacion;
  }
  return evento;
}

function reservaDesdeFila(row: ReservaRow): Reserva {
  return {
    id: row.id,
    eventoId: row.evento_id,
    usuarioId: row.usuario_id,
    estado: row.estado,
    creadaEn: row.creada_en,
  };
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
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        JSON.stringify(evento.material),
        evento.estado,
        evento.organizadorId,
        evento.communityGroupId,
        evento.routineId,
        evento.motivoCancelacion ?? null,
      );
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
        `INSERT INTO reservas (id, evento_id, usuario_id, estado, creada_en)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(reserva.id, reserva.eventoId, reserva.usuarioId, reserva.estado, reserva.creadaEn);
  }

  listarReservas(eventoId: string): Reserva[] {
    const rows = this.db
      .prepare(
        `SELECT id, evento_id, usuario_id, estado, creada_en
         FROM reservas
         WHERE evento_id = ?
         ORDER BY creada_en, id`,
      )
      .all(eventoId) as unknown as ReservaRow[];
    return rows.map(reservaDesdeFila);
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

      // Las plazas libres se recalculan en SQL a partir de las ocupadas, y el WHERE vuelve a
      // impedir una capacidad por debajo de ellas aunque alguien se salte la validación.
      const resultado = this.db
        .prepare(
          `UPDATE eventos SET
             titulo = ?, descripcion = ?, inicio = ?, fin = ?, nivel = ?,
             lugar_punto_encuentro = ?, material = ?,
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

  reservar(eventoId: string, usuarioId: string): ResultadoReserva {
    const usuario = usuarioId.trim();
    if (usuario.length === 0) {
      throw new ErrorDeReserva("usuario_invalido", "El usuario de la reserva es obligatorio");
    }

    const reserva: Reserva = {
      id: `ins_${randomBytes(8).toString("hex")}`,
      eventoId,
      usuarioId: usuario,
      estado: "en_espera",
      creadaEn: fechaIsoConOffset(),
    };

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const evento = this.obtenerEvento(eventoId);
      if (!evento) {
        throw new ErrorDeReserva("no_encontrado", "No existe ese evento");
      }
      if (!admiteReserva(evento)) {
        throw new ErrorDeReserva("no_reservable", "Este evento no admite reservas");
      }

      const yaActiva = this.db
        .prepare(
          `SELECT id FROM reservas
           WHERE evento_id = ? AND usuario_id = ? AND estado IN ('confirmada', 'en_espera')`,
        )
        .get(eventoId, usuario);
      if (yaActiva) {
        throw new ErrorDeReserva("duplicada", "Ya tienes una reserva en este evento");
      }

      const actualizacion = this.db
        .prepare(
          `UPDATE eventos
           SET plazas_libres = plazas_libres - 1
           WHERE id = ? AND plazas_libres > 0 AND estado = 'abierta'`,
        )
        .run(eventoId);
      reserva.estado = Number(actualizacion.changes) === 1 ? "confirmada" : "en_espera";
      this.guardarReserva(reserva);
      const plazasDisponibles =
        reserva.estado === "confirmada" ? evento.plazasDisponibles - 1 : evento.plazasDisponibles;
      this.db.exec("COMMIT");
      return { reserva, plazasDisponibles };
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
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

  cancelarReserva(eventoId: string, usuarioId: string): ResultadoCancelacion {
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
      if (Number.isFinite(inicio) && Date.now() >= inicio) {
        throw new ErrorDeReserva(
          "evento_iniciado",
          "No se puede cancelar una inscripción de un evento que ya ha comenzado",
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

      this.db
        .prepare(`UPDATE reservas SET estado = 'cancelada' WHERE id = ?`)
        .run(row.id);

      let plazasDisponibles = evento.plazasDisponibles;
      if (row.estado === "confirmada") {
        this.db
          .prepare(
            `UPDATE eventos
             SET plazas_libres = MIN(capacidad, plazas_libres + 1)
             WHERE id = ?`,
          )
          .run(eventoId);
        plazasDisponibles = Math.min(evento.aforoMaximo, evento.plazasDisponibles + 1);
      }

      this.db.exec("COMMIT");

      return {
        reserva: {
          id: row.id,
          eventoId: row.evento_id,
          usuarioId: row.usuario_id,
          estado: "cancelada",
          creadaEn: row.creada_en,
        },
        plazasDisponibles,
      };
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
      }
      throw error;
    }
  }

  cancelarReservaPorId(reservaId: string, usuarioId?: string): ResultadoCancelacion {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(
          `SELECT id, evento_id, usuario_id, estado, creada_en
           FROM reservas
           WHERE id = ?`,
        )
        .get(reservaId) as ReservaRow | undefined;

      if (!row) {
        throw new ErrorDeReserva("no_encontrado", "No se ha encontrado la reserva");
      }

      if (usuarioId && row.usuario_id !== usuarioId.trim()) {
        throw new ErrorDeReserva("usuario_invalido", "La reserva no pertenece a este usuario");
      }

      if (row.estado === "cancelada") {
        throw new ErrorDeReserva("ya_cancelada", "La inscripción ya estaba cancelada");
      }

      const evento = this.obtenerEvento(row.evento_id);
      if (!evento) {
        throw new ErrorDeReserva("no_encontrado", "No existe ese evento");
      }

      const inicio = Date.parse(evento.inicio);
      if (Number.isFinite(inicio) && Date.now() >= inicio) {
        throw new ErrorDeReserva(
          "evento_iniciado",
          "No se puede cancelar una inscripción de un evento que ya ha comenzado",
        );
      }

      this.db
        .prepare(`UPDATE reservas SET estado = 'cancelada' WHERE id = ?`)
        .run(reservaId);

      let plazasDisponibles = evento.plazasDisponibles;
      if (row.estado === "confirmada") {
        this.db
          .prepare(
            `UPDATE eventos
             SET plazas_libres = MIN(capacidad, plazas_libres + 1)
             WHERE id = ?`,
          )
          .run(row.evento_id);
        plazasDisponibles = Math.min(evento.aforoMaximo, evento.plazasDisponibles + 1);
      }

      this.db.exec("COMMIT");

      return {
        reserva: {
          id: row.id,
          eventoId: row.evento_id,
          usuarioId: row.usuario_id,
          estado: "cancelada",
          creadaEn: row.creada_en,
        },
        plazasDisponibles,
      };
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

function admiteReserva(evento: Evento): boolean {
  if (evento.estado !== "abierta") {
    return false;
  }
  const fin = Date.parse(evento.fin);
  return Number.isFinite(fin) && fin > Date.now();
}
