import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CatalogoEventos } from "../domain/modelo.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { SqliteNotificacionStore } from "../db/sqlite-notificacion-store.ts";
import { manejarReservas } from "./reservas.ts";
import { crearCicloRecordatorios, iniciarProgramadorRecordatorios } from "../jobs/programador-recordatorios.ts";
import { crearCicloAsistencias, iniciarProgramadorAsistencias } from "../jobs/programador-asistencias.ts";

const PUERTO = 3001;
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

export function crearAlmacen(): SqliteEventStore {
  return crearAlmacenes().store;
}

/** El almacén de eventos y el de notificaciones comparten la misma conexión SQLite. */
export function crearAlmacenes(): { store: SqliteEventStore; notificaciones: SqliteNotificacionStore } {
  const db = openDatabase(join(repoRoot, "data", "e3.sqlite"));
  migrate(db);
  const store = new SqliteEventStore(db);
  const notificaciones = new SqliteNotificacionStore(db);
  const catalogo = JSON.parse(readFileSync(join(repoRoot, "data", "eventos.json"), "utf8")) as CatalogoEventos;
  for (const evento of catalogo.eventos) {
    if (!store.obtenerEvento(evento.id)) {
      store.guardarEvento(evento);
    }
  }
  return { store, notificaciones };
}

const esPrincipal = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];

if (esPrincipal) {
  const { store, notificaciones } = crearAlmacenes();
  const servidor = createServer((req, res) => {
    manejarReservas(store, req, res, undefined, notificaciones);
  });
  servidor.listen(PUERTO, "0.0.0.0", () => {
    console.log(`API de eventos y reservas en http://127.0.0.1:${PUERTO}/api/v1/events`);
  });
  // HU-18 / G3P-84 y G3P-85: cada minuto se generan los recordatorios de las próximas 24 h.
  iniciarProgramadorRecordatorios({ ejecutarCiclo: crearCicloRecordatorios(store, notificaciones) });
  // HU-20 / G3P-110: las reservas confirmadas pasan a no presentado cuando acaba la actividad.
  iniciarProgramadorAsistencias({ ejecutarCiclo: crearCicloAsistencias(store) });
}

