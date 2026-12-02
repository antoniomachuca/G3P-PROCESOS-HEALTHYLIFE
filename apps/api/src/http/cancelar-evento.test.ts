import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Evento } from "../domain/modelo.ts";
import { ErrorDeCancelacion } from "../domain/cancelacion-evento.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { manejarReservas } from "./reservas.ts";

// HU-09 / G3P-81: POST /api/v1/events/{id}/cancel

const ORGANIZADOR = "usr_mock_001";

function eventoDePrueba(cambios: Partial<Evento> = {}): Evento {
  return {
    id: "evt_cancelable",
    titulo: "Pádel en el campus",
    deporte: "padel",
    nivel: "iniciacion",
    descripcion: "Partidos cortos",
    inicio: "2030-11-20T18:00:00+01:00",
    fin: "2030-11-20T19:30:00+01:00",
    lugar: {
      nombre: "Pistas",
      puntoEncuentro: "Entrada del pabellón",
      municipio: "Alcorcón",
      direccion: "Campus de Alcorcón",
      lat: 40.34,
      lng: -3.82,
    },
    aforoMaximo: 2,
    plazasDisponibles: 2,
    material: ["Pala"],
    estado: "abierta",
    organizadorId: ORGANIZADOR,
    communityGroupId: null,
    routineId: null,
    ...cambios,
  };
}

/** Evento lleno (2 confirmadas) con una tercera persona en lista de espera. */
function almacenConInscritos(): SqliteEventStore {
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  store.guardarEvento(eventoDePrueba());
  assert.equal(store.reservar("evt_cancelable", "usr_mock_101").reserva.estado, "confirmada");
  assert.equal(store.reservar("evt_cancelable", "usr_mock_102").reserva.estado, "confirmada");
  assert.equal(store.reservar("evt_cancelable", "usr_mock_103").reserva.estado, "en_espera");
  return store;
}

async function conServidor(store: SqliteEventStore, prueba: (base: string) => Promise<void>): Promise<void> {
  const servidor: Server = createServer((req, res) => manejarReservas(store, req, res));
  await new Promise<void>((resolver) => servidor.listen(0, "127.0.0.1", resolver));
  const { port } = servidor.address() as AddressInfo;
  try {
    await prueba(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolver) => servidor.close(() => resolver()));
  }
}

function cancelar(
  base: string,
  cuerpo: unknown = { motivo: "Lluvia o condiciones meteorológicas adversas" },
  id = "evt_cancelable",
  usuarioId: string | null = ORGANIZADOR,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (usuarioId !== null) headers["X-User-Id"] = usuarioId;
  return fetch(`${base}/api/v1/events/${id}/cancel`, {
    method: "POST",
    headers,
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  });
}

test("cancela el evento, guarda el motivo, libera las inscripciones y lo saca del catálogo", async () => {
  const store = almacenConInscritos();
  await conServidor(store, async (base) => {
    const respuesta = await cancelar(base, { motivo: "  Cierre de las pistas o la instalación  " });
    assert.equal(respuesta.status, 200);
    const evento = (await respuesta.json()) as Evento;
    assert.equal(evento.estado, "cancelada");
    assert.equal(evento.motivoCancelacion, "Cierre de las pistas o la instalación");
    assert.equal(evento.plazasDisponibles, 2);

    const guardado = store.obtenerEvento("evt_cancelable")!;
    assert.equal(guardado.estado, "cancelada");
    assert.equal(guardado.motivoCancelacion, "Cierre de las pistas o la instalación");
    assert.deepEqual(
      store.listarReservas("evt_cancelable").map((r) => r.estado),
      ["cancelada", "cancelada", "cancelada"],
    );

    const catalogo = (await (await fetch(`${base}/api/v1/events`)).json()) as { eventos: Evento[] };
    assert.equal(catalogo.eventos.some((e) => e.id === "evt_cancelable"), false);

    const misActividades = (await (
      await fetch(`${base}/api/v1/me/events`, { headers: { "X-User-Id": "usr_mock_101" } })
    ).json()) as { eventos: Evento[] };
    assert.deepEqual(misActividades.eventos, []);

    // Un evento cancelado ya no admite reservas.
    const reserva = await fetch(`${base}/api/v1/events/evt_cancelable/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_mock_104" },
    });
    assert.equal(reserva.status, 400);
  });
});

test("no deja cancelar dos veces", async () => {
  const store = almacenConInscritos();
  await conServidor(store, async (base) => {
    assert.equal((await cancelar(base)).status, 200);
    const segunda = await cancelar(base, { motivo: "Otra vez" });
    assert.equal(segunda.status, 409);
    assert.deepEqual(await segunda.json(), { mensaje: "La actividad ya estaba cancelada" });
    assert.equal(store.obtenerEvento("evt_cancelable")!.motivoCancelacion, "Lluvia o condiciones meteorológicas adversas");
  });
});

test("rechaza cancelar un evento finalizado y lo deja como estaba", async () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  store.guardarEvento(eventoDePrueba({ id: "evt_pasado", inicio: "2020-01-01T10:00:00+01:00", fin: "2020-01-01T11:00:00+01:00" }));
  store.guardarEvento(eventoDePrueba({ id: "evt_finalizado", estado: "finalizada" }));
  await conServidor(store, async (base) => {
    for (const id of ["evt_pasado", "evt_finalizado"]) {
      const respuesta = await cancelar(base, undefined, id);
      assert.equal(respuesta.status, 409);
      assert.deepEqual(await respuesta.json(), { mensaje: "La actividad ya ha finalizado y no se puede cancelar" });
      assert.equal(store.obtenerEvento(id)!.motivoCancelacion, undefined);
    }
    assert.equal(store.obtenerEvento("evt_pasado")!.estado, "abierta");
  });
});

test("G3P-82: si el evento termina antes de confirmar, se rechaza sin tocar inscripciones ni plazas", () => {
  const store = almacenConInscritos();
  const trasElFin = new Date("2030-11-20T19:30:00+01:00");
  assert.throws(
    () => store.cancelarEvento("evt_cancelable", "Lluvia", ORGANIZADOR, trasElFin),
    (error: unknown) => error instanceof ErrorDeCancelacion && error.codigo === "finalizada",
  );
  const evento = store.obtenerEvento("evt_cancelable")!;
  assert.equal(evento.estado, "abierta");
  assert.equal(evento.plazasDisponibles, 0);
  assert.equal(evento.motivoCancelacion, undefined);
  assert.deepEqual(
    store.listarReservas("evt_cancelable").map((r) => r.estado),
    ["confirmada", "confirmada", "en_espera"],
  );

  // El rechazo cierra su transacción: el almacén sigue aceptando escrituras.
  const antesDelFin = new Date("2030-11-20T19:29:59+01:00");
  assert.equal(store.cancelarEvento("evt_cancelable", "Lluvia", ORGANIZADOR, antesDelFin).estado, "cancelada");
});

test("G3P-82: un evento finalizado con inscritos responde 409 y conserva sus inscripciones", async () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  store.guardarEvento(eventoDePrueba({ id: "evt_finalizado", aforoMaximo: 3, plazasDisponibles: 3 }));
  store.reservar("evt_finalizado", "usr_mock_101");
  store.reservar("evt_finalizado", "usr_mock_102");
  db.prepare("UPDATE eventos SET estado = 'finalizada' WHERE id = ?").run("evt_finalizado");
  await conServidor(store, async (base) => {
    const respuesta = await cancelar(base, undefined, "evt_finalizado");
    assert.equal(respuesta.status, 409);
    assert.deepEqual(await respuesta.json(), { mensaje: "La actividad ya ha finalizado y no se puede cancelar" });
  });
  const evento = store.obtenerEvento("evt_finalizado")!;
  assert.equal(evento.estado, "finalizada");
  assert.equal(evento.plazasDisponibles, 1);
  assert.deepEqual(store.listarReservas("evt_finalizado").map((r) => r.estado), ["confirmada", "confirmada"]);
});

test("solo el organizador puede cancelar y sin cambios en el evento", async () => {
  const store = almacenConInscritos();
  await conServidor(store, async (base) => {
    const sinUsuario = await cancelar(base, undefined, undefined, null);
    assert.equal(sinUsuario.status, 401);

    const otro = await cancelar(base, undefined, undefined, "usr_mock_999");
    assert.equal(otro.status, 403);
    assert.deepEqual(await otro.json(), { mensaje: "Solo el organizador del evento puede cancelarlo" });

    assert.equal(store.obtenerEvento("evt_cancelable")!.estado, "abierta");
    assert.equal(store.obtenerEvento("evt_cancelable")!.plazasDisponibles, 0);
  });
});

test("exige un motivo válido", async () => {
  const store = almacenConInscritos();
  await conServidor(store, async (base) => {
    for (const cuerpo of [{}, { motivo: "   " }, { motivo: 3 }, { motivo: "x".repeat(501) }, "no es json"]) {
      const respuesta = await cancelar(base, cuerpo);
      assert.equal(respuesta.status, 400, JSON.stringify(cuerpo));
    }
    assert.equal(store.obtenerEvento("evt_cancelable")!.estado, "abierta");
  });
});

test("responde 404 si el evento no existe y 405 con otro método", async () => {
  const store = almacenConInscritos();
  await conServidor(store, async (base) => {
    const respuesta = await cancelar(base, undefined, "evt_inexistente");
    assert.equal(respuesta.status, 404);
    assert.deepEqual(await respuesta.json(), { mensaje: "Evento no encontrado" });

    const get = await fetch(`${base}/api/v1/events/evt_cancelable/cancel`);
    assert.equal(get.status, 405);
  });
});
