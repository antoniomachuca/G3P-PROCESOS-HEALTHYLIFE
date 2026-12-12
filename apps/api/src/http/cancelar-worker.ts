import { parentPort, workerData } from "node:worker_threads";
import { openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";

const datos = workerData as {
  databasePath: string;
  eventoId: string;
  usuarioId: string;
  reservaId?: string;
  avisarAntes?: boolean;
};

const db = openDatabase(datos.databasePath);
const store = new SqliteEventStore(db);

try {
  if (datos.avisarAntes) {
    parentPort?.postMessage({ listo: true });
  }
  const resultado = datos.reservaId
    ? store.cancelarReservaPorId(datos.reservaId, datos.usuarioId, undefined, datos.eventoId)
    : store.cancelarReserva(datos.eventoId, datos.usuarioId);
  parentPort?.postMessage({
    ok: true,
    estado: resultado.reserva.estado,
    plazasDisponibles: resultado.plazasDisponibles,
    promovidaUsuarioId: resultado.promovida?.usuarioId ?? null,
    promovidaReservaId: resultado.promovida?.id ?? null,
  });
} catch (error) {
  parentPort?.postMessage({ ok: false, mensaje: error instanceof Error ? error.message : "error" });
} finally {
  db.close();
}
