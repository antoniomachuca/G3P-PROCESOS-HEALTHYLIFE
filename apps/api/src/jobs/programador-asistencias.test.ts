import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import type { Evento, Reserva } from "../domain/modelo.ts";
import { crearCicloAsistencias, iniciarProgramadorAsistencias, INTERVALO_ASISTENCIAS_MS } from "./programador-asistencias.ts";

const INICIO = new Date("2026-11-30T09:59:00+01:00");

function evento(id: string, inicio: string, fin: string, estado: Evento["estado"] = "abierta"): Evento {
  return {
    id,
    titulo: "Running de prueba",
    deporte: "running",
    nivel: "intermedio",
    descripcion: "Salida grupal",
    inicio,
    fin,
    lugar: {
      nombre: "Casa de Campo",
      puntoEncuentro: "Entrada",
      municipio: "Madrid",
      direccion: "Casa de Campo",
      lat: 40.41,
      lng: -3.73,
    },
    aforoMaximo: 8,
    plazasDisponibles: 4,
    material: ["Agua"],
    estado,
    organizadorId: "usr_organizador",
    communityGroupId: null,
    routineId: null,
  };
}

function reserva(id: string, eventoId: string, estado: Reserva["estado"] = "confirmada"): Reserva {
  return { id, eventoId, usuarioId: `usr_${id}`, estado, creadaEn: "2026-11-20T09:00:00+01:00" };
}

function relojSimulado(t: TestContext): void {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: INICIO });
}

function vaciarMicrotareas(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function estadoReserva(db: DatabaseSync, id: string): string {
  const fila = db.prepare("SELECT estado FROM reservas WHERE id = ?").get(id) as { estado: string };
  return fila.estado;
}

test("al finalizar un evento marca solo sus reservas confirmadas como no presentadas", async (t) => {
  relojSimulado(t);
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  store.guardarEvento(evento("evt_fin", "2026-11-30T09:00:00+01:00", "2026-11-30T10:00:00+01:00"));
  store.guardarEvento(evento("evt_futuro", "2026-11-30T10:00:00+01:00", "2026-11-30T11:00:00+01:00"));
  store.guardarEvento(
    evento("evt_cancelado", "2026-11-30T09:00:00+01:00", "2026-11-30T10:00:00+01:00", "cancelada"),
  );
  store.guardarReserva(reserva("ins_fin", "evt_fin"));
  store.guardarReserva(reserva("ins_asistida", "evt_fin", "asistida"));
  store.guardarReserva(reserva("ins_espera", "evt_fin", "en_espera"));
  store.guardarReserva(reserva("ins_futuro", "evt_futuro"));
  store.guardarReserva(reserva("ins_cancelada", "evt_cancelado"));

  const error = t.mock.method(console, "error", () => {});
  const log = t.mock.method(console, "log", () => {});
  const detener = iniciarProgramadorAsistencias({ ejecutarCiclo: crearCicloAsistencias(store) });
  t.after(() => {
    detener();
    db.close();
  });

  await vaciarMicrotareas();
  assert.equal(estadoReserva(db, "ins_fin"), "confirmada", "antes de la hora de fin sigue confirmada");

  assert.equal(INTERVALO_ASISTENCIAS_MS, 60_000);
  t.mock.timers.tick(INTERVALO_ASISTENCIAS_MS);
  await vaciarMicrotareas();
  assert.equal(estadoReserva(db, "ins_fin"), "no_presentado");
  assert.equal(estadoReserva(db, "ins_asistida"), "asistida");
  assert.equal(estadoReserva(db, "ins_espera"), "en_espera");
  assert.equal(estadoReserva(db, "ins_futuro"), "confirmada");
  assert.equal(estadoReserva(db, "ins_cancelada"), "confirmada");
  assert.equal(log.mock.callCount(), 1);
  // Node 22 avisa por console.error de que node:sqlite y los relojes simulados son experimentales: solo cuentan los errores del ciclo.
  const erroresDelCiclo = error.mock.calls.filter((llamada) => String(llamada.arguments[0]).startsWith("[asistencias]"));
  assert.equal(erroresDelCiclo.length, 0);
});
