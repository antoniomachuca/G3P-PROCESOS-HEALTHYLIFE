import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { SqliteNotificacionStore } from "../db/sqlite-notificacion-store.ts";
import type { Evento, Reserva } from "../domain/modelo.ts";
import { seleccionarReservasPendientes } from "../domain/recordatorios.ts";
import { crearCicloRecordatorios } from "../jobs/programador-recordatorios.ts";
import { manejarReservas } from "./reservas.ts";

// HU-18 / G3P-87: extremo a extremo con reloj simulado. SQLite real en memoria + ciclo real +
// GET /api/v1/me/notifications. El veredicto se lee en las filas de `notificaciones` y en la
// respuesta HTTP, no en lo que devuelve la función.

/** Día D: el evento empieza a las 10:00 (Madrid) del 1/12/2026. */
const INICIO_D = "2026-12-01T10:00:00+01:00";
const D_MENOS_1_09_59_59 = new Date("2026-11-30T09:59:59+01:00");
const D_MENOS_1_10_00_00 = new Date("2026-11-30T10:00:00+01:00");
const D_10_00 = new Date(INICIO_D);

type Entorno = {
  db: DatabaseSync;
  eventos: SqliteEventStore;
  notificaciones: SqliteNotificacionStore;
  ciclo: (ahora: Date) => void;
};

function entorno(t: TestContext): Entorno {
  t.mock.method(console, "log", () => {});
  const db = openDatabase(":memory:");
  migrate(db);
  const eventos = new SqliteEventStore(db);
  const notificaciones = new SqliteNotificacionStore(db);
  return { db, eventos, notificaciones, ciclo: crearCicloRecordatorios(eventos, notificaciones) };
}

function evento(id: string, cambios: Partial<Evento> = {}): Evento {
  return {
    id,
    titulo: "Running por Casa de Campo",
    deporte: "running",
    nivel: "intermedio",
    descripcion: "Salida grupal",
    inicio: INICIO_D,
    fin: "2026-12-01T11:00:00+01:00",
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
    ...cambios,
  };
}

function reserva(id: string, eventoId: string, usuarioId: string, estado: Reserva["estado"] = "confirmada"): Reserva {
  return { id, eventoId, usuarioId, estado, creadaEn: "2026-11-20T09:00:00+01:00" };
}

type Fila = { reserva_id: string; usuario_id: string; mensaje: string };

function filas(db: DatabaseSync): Fila[] {
  return db
    .prepare("SELECT reserva_id, usuario_id, mensaje FROM notificaciones ORDER BY reserva_id")
    .all() as unknown as Fila[];
}

function contarPorReserva(db: DatabaseSync): { reserva_id: string; n: number }[] {
  return db
    .prepare("SELECT reserva_id, COUNT(*) AS n FROM notificaciones GROUP BY reserva_id ORDER BY reserva_id")
    .all() as unknown as { reserva_id: string; n: number }[];
}

/** Pide los avisos por HTTP con el reloj del proceso fijado en `ahora` (mock de Date). */
async function pedirAvisos(
  t: TestContext,
  { eventos, notificaciones }: Entorno,
  usuarioId: string,
  ahora: Date,
): Promise<{ status: number; cuerpo: { notificaciones: { reservaId: string; mensaje: string }[] } }> {
  const server: Server = createServer((req, res) => {
    manejarReservas(eventos, req, res, undefined, notificaciones);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    // Solo Date: los timers reales siguen funcionando para el servidor y fetch.
    t.mock.timers.enable({ apis: ["Date"], now: ahora });
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/me/notifications`, {
      headers: { "X-User-Id": usuarioId },
    });
    const cuerpo = (await res.json()) as { notificaciones: { reservaId: string; mensaje: string }[] };
    return { status: res.status, cuerpo };
  } finally {
    t.mock.timers.reset();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("ST4: evento a las 10:00 de D → a D−1 09:59:59 no hay aviso, a D−1 10:00:00 sí, y el GET lo devuelve", async (t) => {
  const ent = entorno(t);
  ent.eventos.guardarEvento(evento("evt_d"));
  ent.eventos.guardarReserva(reserva("ins_a", "evt_d", "usr_mock_010"));

  ent.ciclo(D_MENOS_1_09_59_59);
  assert.equal(filas(ent.db).length, 0, "un segundo antes de la ventana no se genera nada");
  const antes = await pedirAvisos(t, ent, "usr_mock_010", D_MENOS_1_09_59_59);
  assert.equal(antes.status, 200);
  assert.deepEqual(antes.cuerpo, { notificaciones: [] });

  ent.ciclo(D_MENOS_1_10_00_00);
  assert.deepEqual(
    filas(ent.db).map((f) => [f.reserva_id, f.usuario_id]),
    [["ins_a", "usr_mock_010"]],
    "justo a 24 h se genera el aviso",
  );
  const despues = await pedirAvisos(t, ent, "usr_mock_010", D_MENOS_1_10_00_00);
  assert.equal(despues.status, 200);
  assert.deepEqual(
    despues.cuerpo.notificaciones.map((n) => n.reservaId),
    ["ins_a"],
  );

  // Cuando el evento empieza, el aviso deja de salir en el GET (sigue en la tabla).
  const empezado = await pedirAvisos(t, ent, "usr_mock_010", D_10_00);
  assert.deepEqual(empezado.cuerpo, { notificaciones: [] });
  assert.equal(filas(ent.db).length, 1);
});

test("ST4: si el evento ya empezó (D 10:00) cuando pasa el ciclo, no se genera aviso", async (t) => {
  const ent = entorno(t);
  ent.eventos.guardarEvento(evento("evt_d"));
  ent.eventos.guardarReserva(reserva("ins_a", "evt_d", "usr_mock_010"));

  ent.ciclo(D_10_00);
  ent.ciclo(new Date(D_10_00.getTime() + 60_000));

  assert.equal(filas(ent.db).length, 0);
  const respuesta = await pedirAvisos(t, ent, "usr_mock_010", D_10_00);
  assert.deepEqual(respuesta.cuerpo, { notificaciones: [] });
});

test("ST4: las fronteras también valen en la regla pura con `ahora` explícito", () => {
  const e = evento("evt_d");
  const reservas = () => [reserva("ins_a", "evt_d", "usr_mock_010")];
  assert.equal(seleccionarReservasPendientes([e], reservas, D_MENOS_1_09_59_59).length, 0);
  assert.equal(seleccionarReservasPendientes([e], reservas, D_MENOS_1_10_00_00).length, 1);
  assert.equal(seleccionarReservasPendientes([e], reservas, new Date(D_10_00.getTime() - 1)).length, 1);
  assert.equal(seleccionarReservasPendientes([e], reservas, D_10_00).length, 0);
});

test("ST4: dos ciclos seguidos con el mismo reloj dejan una sola notificación por reserva", async (t) => {
  const ent = entorno(t);
  ent.eventos.guardarEvento(evento("evt_d"));
  ent.eventos.guardarReserva(reserva("ins_a", "evt_d", "usr_mock_010"));
  ent.eventos.guardarReserva(reserva("ins_b", "evt_d", "usr_mock_011"));

  const ahora = new Date("2026-11-30T18:00:00+01:00");
  ent.ciclo(ahora);
  ent.ciclo(ahora);

  assert.deepEqual(
    contarPorReserva(ent.db).map((f) => [f.reserva_id, f.n]),
    [
      ["ins_a", 1],
      ["ins_b", 1],
    ],
  );
  const respuesta = await pedirAvisos(t, ent, "usr_mock_010", ahora);
  assert.deepEqual(
    respuesta.cuerpo.notificaciones.map((n) => n.reservaId),
    ["ins_a"],
  );
});

test("ST4: con el proceso en UTC, un inicio 2026-12-01T10:00:00+01:00 se anuncia a las «10:00»", async (t) => {
  const tzOriginal = process.env.TZ;
  process.env.TZ = "UTC";
  t.after(() => {
    if (tzOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = tzOriginal;
  });
  // El proceso está de verdad en UTC: un getHours() daría las 09, no las 10.
  assert.equal(new Date(INICIO_D).getHours(), 9);
  assert.equal(new Date(INICIO_D).getTimezoneOffset(), 0);

  const ent = entorno(t);
  ent.eventos.guardarEvento(evento("evt_d"));
  ent.eventos.guardarReserva(reserva("ins_a", "evt_d", "usr_mock_010"));
  ent.ciclo(new Date("2026-11-30T12:00:00Z"));

  const [fila] = filas(ent.db);
  assert.equal(
    fila.mensaje,
    "«Running por Casa de Campo» empieza el 01/12 a las 10:00. Punto de encuentro: Puerta del Ángel (Casa de Campo). Material: zapatillas, agua.",
  );
  const respuesta = await pedirAvisos(t, ent, "usr_mock_010", new Date("2026-11-30T12:00:00Z"));
  assert.match(respuesta.cuerpo.notificaciones[0].mensaje, / a las 10:00\. /);
});

test("ST4: reservas en_espera, cancelada, asistida o no_presentado, y eventos cancelada o finalizada, no reciben aviso", async (t) => {
  const ent = entorno(t);
  const { eventos } = ent;
  eventos.guardarEvento(evento("evt_abierto"));
  eventos.guardarReserva(reserva("ins_confirmada", "evt_abierto", "usr_mock_010"));
  eventos.guardarReserva(reserva("ins_espera", "evt_abierto", "usr_mock_011", "en_espera"));
  eventos.guardarReserva(reserva("ins_cancelada", "evt_abierto", "usr_mock_012", "cancelada"));
  eventos.guardarReserva(reserva("ins_asistida", "evt_abierto", "usr_mock_013", "asistida"));
  eventos.guardarReserva(reserva("ins_no_presentado", "evt_abierto", "usr_mock_014", "no_presentado"));

  eventos.guardarEvento(evento("evt_cancelado", { estado: "cancelada" }));
  eventos.guardarReserva(reserva("ins_evt_cancelado", "evt_cancelado", "usr_mock_015"));
  eventos.guardarEvento(evento("evt_finalizado", { estado: "finalizada" }));
  eventos.guardarReserva(reserva("ins_evt_finalizado", "evt_finalizado", "usr_mock_016"));

  const ahora = new Date("2026-11-30T12:00:00+01:00");
  ent.ciclo(ahora);

  assert.deepEqual(
    filas(ent.db).map((f) => f.reserva_id),
    ["ins_confirmada"],
  );
  for (const usuario of ["usr_mock_011", "usr_mock_012", "usr_mock_013", "usr_mock_014", "usr_mock_015", "usr_mock_016"]) {
    const respuesta = await pedirAvisos(t, ent, usuario, ahora);
    assert.deepEqual(respuesta.cuerpo, { notificaciones: [] }, `${usuario} no debe tener avisos`);
  }
  const confirmado = await pedirAvisos(t, ent, "usr_mock_010", ahora);
  assert.equal(confirmado.cuerpo.notificaciones.length, 1);
});
