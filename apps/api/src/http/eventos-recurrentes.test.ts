import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Evento } from "../domain/modelo.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { manejarReservas } from "./reservas.ts";

// HU-10 / G3P-21 (G3P-115 / HU10-ST2): alta de evento recurrente con sesiones independientes en una transacción.

function crearAlmacen(): SqliteEventStore {
  const db = openDatabase(":memory:");
  migrate(db);
  return new SqliteEventStore(db);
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

function payloadBase(cambios: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    titulo: "Entrenamiento de running",
    deporte: "running",
    nivel: "intermedio",
    descripcion: "Series en la pista del campus",
    inicio: "2099-06-02T19:00:00+02:00",
    fin: "2099-06-02T20:00:00+02:00",
    lugar: {
      nombre: "Pista de atletismo",
      puntoEncuentro: "Gradas",
      municipio: "Fuenlabrada",
      direccion: "Campus de Fuenlabrada",
      lat: 40.2849,
      lng: -3.8188,
    },
    aforoMaximo: 12,
    aforoMinimo: 4,
    fechaLimiteInscripcion: "2099-06-02T17:00:00+02:00",
    material: ["Zapatillas de running"],
    organizadorId: "usr_mock_010",
    communityGroupId: null,
    routineId: null,
    recurrencia: { dias: ["martes"], semanas: 4 },
    ...cambios,
  };
}

async function crear(base: string, payload: Record<string, unknown>): Promise<Response> {
  return fetch(`${base}/api/v1/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

test("G3P-115: «martes por 4 semanas» crea 4 sesiones independientes con el mismo aforo y datos base", async () => {
  const store = crearAlmacen();
  await conServidor(store, async (base) => {
    const res = await crear(base, payloadBase());
    assert.equal(res.status, 201);
    const { eventos } = (await res.json()) as { eventos: Evento[] };

    // 2099-06-02 es martes.
    assert.deepEqual(
      eventos.map((evento) => [evento.inicio, evento.fin]),
      [
        ["2099-06-02T19:00:00+02:00", "2099-06-02T20:00:00+02:00"],
        ["2099-06-09T19:00:00+02:00", "2099-06-09T20:00:00+02:00"],
        ["2099-06-16T19:00:00+02:00", "2099-06-16T20:00:00+02:00"],
        ["2099-06-23T19:00:00+02:00", "2099-06-23T20:00:00+02:00"],
      ],
    );
    assert.equal(new Set(eventos.map((evento) => evento.id)).size, 4);
    for (const evento of eventos) {
      assert.match(evento.id, /^evt_/);
      assert.equal(evento.titulo, "Entrenamiento de running");
      assert.equal(evento.aforoMaximo, 12);
      assert.equal(evento.plazasDisponibles, 12);
      assert.equal(evento.aforoMinimo, 4);
      assert.equal(evento.estado, "abierta");
      assert.equal(evento.organizadorId, "usr_mock_010");
      assert.deepEqual(evento.material, ["Zapatillas de running"]);
      assert.equal("recurrencia" in evento, false);
      // Lo que devuelve la API es lo que quedó guardado.
      assert.deepEqual(store.obtenerEvento(evento.id), evento);
    }
    assert.equal(store.listarEventos().length, 4);
  });
});

test("G3P-115: cada sesión conserva la antelación de la fecha límite de inscripción", async () => {
  const store = crearAlmacen();
  await conServidor(store, async (base) => {
    const res = await crear(base, payloadBase({ recurrencia: { dias: ["martes"], semanas: 2 } }));
    assert.equal(res.status, 201);
    const { eventos } = (await res.json()) as { eventos: Evento[] };
    assert.deepEqual(
      eventos.map((evento) => evento.fechaLimiteInscripcion),
      ["2099-06-02T17:00:00+02:00", "2099-06-09T17:00:00+02:00"],
    );
  });
});

test("G3P-115: las sesiones son independientes: reservar en una no toca las plazas de las demás", async () => {
  const store = crearAlmacen();
  await conServidor(store, async (base) => {
    const res = await crear(base, payloadBase({ recurrencia: { dias: ["martes", "jueves"], semanas: 2 } }));
    assert.equal(res.status, 201);
    const { eventos } = (await res.json()) as { eventos: Evento[] };
    assert.equal(eventos.length, 4);

    const reserva = await fetch(`${base}/api/v1/events/${eventos[1].id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_mock_020" },
    });
    assert.equal(reserva.status, 201);

    assert.deepEqual(
      eventos.map((evento) => store.obtenerEvento(evento.id)?.plazasDisponibles),
      [12, 11, 12, 12],
    );
  });
});

test("G3P-115: sin recurrencia (o con recurrencia null) se crea un único evento como antes", async () => {
  const store = crearAlmacen();
  await conServidor(store, async (base) => {
    for (const cambios of [{ recurrencia: undefined }, { recurrencia: null }]) {
      const res = await crear(base, payloadBase(cambios));
      assert.equal(res.status, 201);
      const creado = (await res.json()) as Evento;
      assert.equal(creado.inicio, "2099-06-02T19:00:00+02:00");
      assert.equal("recurrencia" in creado, false);
    }
    assert.equal(store.listarEventos().length, 2);
  });
});

test("G3P-115: una recurrencia no válida responde 400 y no guarda ninguna sesión", async () => {
  const store = crearAlmacen();
  await conServidor(store, async (base) => {
    const casos: Array<[unknown, string]> = [
      ["martes", "La recurrencia debe indicar los días y el número de semanas"],
      [["martes"], "La recurrencia debe indicar los días y el número de semanas"],
      [{ dias: [], semanas: 4 }, "Indica al menos un día de la semana para el evento recurrente"],
      [{ semanas: 4 }, "Indica al menos un día de la semana para el evento recurrente"],
      [{ dias: ["martes", "festivo"], semanas: 4 }, "Día de la semana no válido"],
      [{ dias: ["martes"], semanas: 0 }, "El número de semanas debe ser un entero entre 1 y 52"],
      [{ dias: ["martes"], semanas: "4" }, "El número de semanas debe ser un entero entre 1 y 52"],
      [{ dias: ["martes"] }, "El número de semanas debe ser un entero entre 1 y 52"],
    ];
    for (const [recurrencia, mensaje] of casos) {
      const res = await crear(base, payloadBase({ recurrencia }));
      assert.equal(res.status, 400, JSON.stringify(recurrencia));
      assert.deepEqual(await res.json(), { mensaje });
    }
    assert.equal(store.listarEventos().length, 0);
  });
});

test("G3P-115: los datos base no válidos se rechazan sin guardar ninguna sesión", async () => {
  const store = crearAlmacen();
  await conServidor(store, async (base) => {
    const casos: Array<[Record<string, unknown>, string]> = [
      [{ inicio: "2020-06-02T19:00:00+02:00", fin: "2020-06-02T20:00:00+02:00" }, "La fecha del evento debe ser futura"],
      [{ aforoMinimo: 20 }, "El aforo mínimo no puede superar el aforo máximo"],
      [{ deporte: "ajedrez" }, "Deporte no reconocido"],
    ];
    for (const [cambios, mensaje] of casos) {
      const res = await crear(base, payloadBase(cambios));
      assert.equal(res.status, 400, mensaje);
      assert.deepEqual(await res.json(), { mensaje });
    }
    assert.equal(store.listarEventos().length, 0);
  });
});

test("G3P-115: guardarEventos es todo o nada: si una sesión falla, se deshacen las anteriores", () => {
  const store = crearAlmacen();
  const primera = (payloadBase() as unknown) as Evento;
  const sesion = (id: string, cambios: Partial<Evento> = {}): Evento => {
    const { recurrencia: _recurrencia, ...datos } = primera as Evento & { recurrencia?: unknown };
    return { ...datos, id, estado: "abierta", plazasDisponibles: 12, ...cambios };
  };

  assert.throws(() =>
    store.guardarEventos([
      sesion("evt_rec_1"),
      sesion("evt_rec_2", { inicio: "2099-06-09T19:00:00+02:00", fin: "2099-06-09T20:00:00+02:00" }),
      // Mismo id que la primera: la clave primaria hace fallar la tercera inserción.
      sesion("evt_rec_1", { inicio: "2099-06-16T19:00:00+02:00", fin: "2099-06-16T20:00:00+02:00" }),
    ]),
  );
  assert.equal(store.listarEventos().length, 0);

  // Tras el ROLLBACK la conexión sigue usable.
  store.guardarEventos([sesion("evt_rec_3")]);
  assert.equal(store.listarEventos().length, 1);
});
