import type { DatabaseSync } from "node:sqlite";
import { assertNotificacion, type Notificacion, type TipoNotificacion } from "../domain/modelo.ts";

type NotificacionRow = {
  id: string;
  tipo: TipoNotificacion;
  usuario_id: string;
  evento_id: string;
  reserva_id: string;
  titulo: string;
  mensaje: string;
  inicio: string;
  punto_encuentro: string;
  lugar: string;
  material: string;
  creada_en: string;
};

const COLUMNAS = `
  id, tipo, usuario_id, evento_id, reserva_id, titulo, mensaje,
  inicio, punto_encuentro, lugar, material, creada_en
`;

function notificacionDesdeFila(row: NotificacionRow): Notificacion {
  return {
    id: row.id,
    tipo: row.tipo,
    usuarioId: row.usuario_id,
    eventoId: row.evento_id,
    reservaId: row.reserva_id,
    titulo: row.titulo,
    mensaje: row.mensaje,
    inicio: row.inicio,
    puntoEncuentro: row.punto_encuentro,
    lugar: row.lugar,
    material: JSON.parse(row.material) as string[],
    creadaEn: row.creada_en,
  };
}

/**
 * HU-18 / G3P-85: avisos guardados en la tabla `notificaciones`. Comparte la misma `DatabaseSync`
 * que `SqliteEventStore`, pero va aparte para no ampliar la interfaz `EventStore`.
 */
export class SqliteNotificacionStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /**
   * Guarda los avisos en una sola transacción y devuelve cuántos se han insertado de verdad.
   * `UNIQUE (reserva_id, tipo)` + `ON CONFLICT DO NOTHING`: un aviso repetido (otro ciclo u otro
   * proceso) no crea una segunda fila. Si algo falla, no se guarda ninguno.
   */
  registrar(notificaciones: Notificacion[]): number {
    if (notificaciones.length === 0) {
      return 0;
    }
    for (const notificacion of notificaciones) {
      assertNotificacion(notificacion);
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const insertar = this.db.prepare(
        `INSERT INTO notificaciones (${COLUMNAS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (reserva_id, tipo) DO NOTHING`,
      );
      let insertadas = 0;
      for (const n of notificaciones) {
        const resultado = insertar.run(
          n.id,
          n.tipo,
          n.usuarioId,
          n.eventoId,
          n.reservaId,
          n.titulo,
          n.mensaje,
          n.inicio,
          n.puntoEncuentro,
          n.lugar,
          JSON.stringify(n.material),
          n.creadaEn,
        );
        insertadas += Number(resultado.changes);
      }
      this.db.exec("COMMIT");
      return insertadas;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // La transacción ya estaba cerrada.
      }
      throw error;
    }
  }

  /** Ids de las reservas que ya tienen un aviso de ese tipo. */
  reservasYaAvisadas(tipo: TipoNotificacion): Set<string> {
    const filas = this.db.prepare("SELECT reserva_id FROM notificaciones WHERE tipo = ?").all(tipo);
    return new Set(filas.map((fila) => String(fila.reserva_id)));
  }

  /**
   * Avisos del usuario cuyo evento aún no ha empezado, del más próximo al más lejano.
   * La comparación se hace con instantes, no con texto: `inicio` puede llevar offsets distintos.
   */
  listarPorUsuario(usuarioId: string, ahora: Date = new Date()): Notificacion[] {
    const usuario = usuarioId.trim();
    if (!usuario) return [];
    const filas = this.db
      .prepare(`SELECT ${COLUMNAS} FROM notificaciones WHERE usuario_id = ?`)
      .all(usuario) as unknown as NotificacionRow[];
    const instante = ahora.getTime();
    return filas
      .map(notificacionDesdeFila)
      .map((notificacion) => ({ notificacion, inicio: Date.parse(notificacion.inicio) }))
      .filter(({ inicio }) => Number.isFinite(inicio) && inicio > instante)
      .sort((a, b) => a.inicio - b.inicio || a.notificacion.id.localeCompare(b.notificacion.id))
      .map(({ notificacion }) => notificacion);
  }
}
