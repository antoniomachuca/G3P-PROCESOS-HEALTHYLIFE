import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { SqliteNotificacionStore } from "../db/sqlite-notificacion-store.ts";
import type { Evento, Reserva } from "../domain/modelo.ts";
import {
  crearCicloRecordatorios,
  iniciarProgramadorRecordatorios,
  INTERVALO_RECORDATORIOS_MS,
} from "./programador-recordatorios.ts";

// HU-18 / G3P-87: el programador de ST1 se prueba con el reloj simulado de node:test
// (setInterval y Date), sin esperar minutos reales.

const ARRANQUE = new Date("2026-11-30T10:00:00+01:00");

/** Deja correr las microtareas pendientes (el `finally` que libera `enCurso`). setImmediate no está simulado. */
function vaciarMicrotareas(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function relojSimulado(t: TestContext, ahora: Date): void {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: ahora });
}

/** Silencia los console.log del ciclo real y devuelve el mock de console.error. */
function silenciarConsola(t: TestContext) {
  t.mock.method(console, "log", () => {});
  return t.mock.method(console, "error", () => {});
}

test("ST1/ST4: el ciclo se ejecuta al arrancar y en cada intervalo de 60 s (60, 120 y 180 s), con la hora del reloj", async (t) => {
  relojSimulado(t, ARRANQUE);
  const instantes: number[] = [];

  const detener = iniciarProgramadorRecordatorios({
    ejecutarCiclo: (ahora) => {
      instantes.push(ahora.getTime() - ARRANQUE.getTime());
    },
  });
  t.after(detener);

  assert.equal(INTERVALO_RECORDATORIOS_MS, 60_000);
  assert.deepEqual(instantes, [0], "ciclo al arrancar");

  await vaciarMicrotareas();
  t.mock.timers.tick(59_999);
  assert.deepEqual(instantes, [0], "antes de 60 s no hay otro ciclo");

  for (const segundos of [60, 120, 180]) {
    t.mock.timers.tick(segundos === 60 ? 1 : 60_000);
    await vaciarMicrotareas();
    assert.equal(instantes.at(-1), segundos * 1000, `ciclo a los ${segundos} s`);
  }
  assert.deepEqual(instantes, [0, 60_000, 120_000, 180_000]);
});

test("ST1/ST4: si un ciclo tarda, los turnos que caen mientras sigue en curso se saltan y no se solapan", async (t) => {
  relojSimulado(t, ARRANQUE);
  let enCurso = 0;
  let maximoSimultaneos = 0;
  const lanzados: number[] = [];
  let liberar: () => void = () => {};

  const detener = iniciarProgramadorRecordatorios({
    ejecutarCiclo: (ahora) => {
      lanzados.push(ahora.getTime() - ARRANQUE.getTime());
      enCurso += 1;
      maximoSimultaneos = Math.max(maximoSimultaneos, enCurso);
      return new Promise<void>((resolve) => {
        liberar = () => {
          enCurso -= 1;
          resolve();
        };
      });
    },
  });
  t.after(detener);

  // El ciclo de arranque no termina: los turnos de 60 s y 120 s no lanzan otro.
  t.mock.timers.tick(60_000);
  await vaciarMicrotareas();
  t.mock.timers.tick(60_000);
  await vaciarMicrotareas();
  assert.deepEqual(lanzados, [0]);
  assert.equal(maximoSimultaneos, 1);

  // El test libera el ciclo lento: el turno siguiente (180 s) ya se ejecuta.
  liberar();
  await vaciarMicrotareas();
  t.mock.timers.tick(60_000);
  await vaciarMicrotareas();
  assert.deepEqual(lanzados, [0, 180_000]);
  assert.equal(maximoSimultaneos, 1);
});

test("ST1/ST4: detener() corta las ejecuciones siguientes", async (t) => {
  relojSimulado(t, ARRANQUE);
  let ciclos = 0;
  const detener = iniciarProgramadorRecordatorios({
    ejecutarCiclo: () => {
      ciclos += 1;
    },
  });

  await vaciarMicrotareas();
  t.mock.timers.tick(60_000);
  await vaciarMicrotareas();
  assert.equal(ciclos, 2);

  detener();
  t.mock.timers.tick(180_000);
  await vaciarMicrotareas();
  assert.equal(ciclos, 2);
});

test("ST1/ST4: un error en un ciclo se registra y no impide el siguiente", async (t) => {
  relojSimulado(t, ARRANQUE);
  const error = silenciarConsola(t);
  let ciclos = 0;
  const detener = iniciarProgramadorRecordatorios({
    ejecutarCiclo: async () => {
      ciclos += 1;
      if (ciclos === 1) {
        throw new Error("fallo síncrono simulado");
      }
      if (ciclos === 2) {
        await Promise.resolve();
        throw new Error("fallo asíncrono simulado");
      }
    },
  });
  t.after(detener);

  await vaciarMicrotareas();
  assert.equal(error.mock.callCount(), 1);
  assert.match(String(error.mock.calls[0].arguments[1]), /fallo síncrono simulado/);

  t.mock.timers.tick(60_000);
  await vaciarMicrotareas();
  assert.equal(ciclos, 2);
  assert.equal(error.mock.callCount(), 2);
  assert.match(String(error.mock.calls[1].arguments[1]), /fallo asíncrono simulado/);

  t.mock.timers.tick(60_000);
  await vaciarMicrotareas();
  assert.equal(ciclos, 3, "el tercer ciclo se ejecuta pese a los dos errores");
  assert.equal(error.mock.callCount(), 2);
});

// --- Programador + ciclo real + SQLite en memoria: el veredicto se lee en la tabla. ---

function evento(id: string, inicio: string): Evento {
  return {
    id,
    titulo: "Running por Casa de Campo",
    deporte: "running",
    nivel: "intermedio",
    descripcion: "Salida grupal",
    inicio,
    fin: inicio.replace("T10:", "T11:"),
    lugar: {
      nombre: "Casa de Campo",
      puntoEncuentro: "Puerta del Ángel",
      municipio: "Madrid",
      direccion: "Paseo de la Puerta del Ángel",
      lat: 40.41,
      lng: -3.73,
    },
    aforoMaximo: 10,
    plazasDisponibles: 9,
    material: ["zapatillas", "agua"],
    estado: "abierta",
    organizadorId: "usr_mock_001",
    communityGroupId: null,
    routineId: null,
  };
}

function reserva(id: string, eventoId: string, usuarioId: string): Reserva {
  return { id, eventoId, usuarioId, estado: "confirmada", creadaEn: "2026-11-20T09:00:00+01:00" };
}

function filas(db: DatabaseSync): { reserva_id: string; creada_en: string }[] {
  return db.prepare("SELECT reserva_id, creada_en FROM notificaciones ORDER BY reserva_id").all() as unknown as {
    reserva_id: string;
    creada_en: string;
  }[];
}

test("ST4: arrancado a las D−1 09:58, el programador crea el aviso justo en el turno de D−1 10:00 y solo una vez", async (t) => {
  // Evento a las 10:00 del 1/12 (Madrid). El programador arranca dos minutos antes de la ventana.
  relojSimulado(t, new Date("2026-11-30T09:58:00+01:00"));
  silenciarConsola(t);
  const db = openDatabase(":memory:");
  migrate(db);
  const eventos = new SqliteEventStore(db);
  const notificaciones = new SqliteNotificacionStore(db);
  eventos.guardarEvento(evento("evt_d", "2026-12-01T10:00:00+01:00"));
  eventos.guardarReserva(reserva("ins_a", "evt_d", "usr_mock_010"));

  const detener = iniciarProgramadorRecordatorios({ ejecutarCiclo: crearCicloRecordatorios(eventos, notificaciones) });
  t.after(detener);
  await vaciarMicrotareas();
  assert.equal(filas(db).length, 0, "09:58: fuera de la ventana");

  t.mock.timers.tick(60_000);
  await vaciarMicrotareas();
  assert.equal(filas(db).length, 0, "09:59: fuera de la ventana");

  t.mock.timers.tick(60_000);
  await vaciarMicrotareas();
  const [fila] = filas(db);
  assert.equal(filas(db).length, 1, "10:00: entra en la ventana");
  assert.equal(fila.reserva_id, "ins_a");
  assert.equal(Date.parse(fila.creada_en), Date.parse("2026-11-30T10:00:00+01:00"));

  t.mock.timers.tick(60_000 * 5);
  await vaciarMicrotareas();
  assert.equal(filas(db).length, 1, "los ciclos siguientes no duplican el aviso");
});
