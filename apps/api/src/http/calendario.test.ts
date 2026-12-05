import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import type { Evento, Reserva } from "../domain/modelo.ts";
import { MENSAJE_EVENTO_CANCELADO, MENSAJE_SIN_PLAZA_CONFIRMADA } from "./calendario.ts";
import { manejarReservas } from "./reservas.ts";

function almacen(): SqliteEventStore {
  const db = openDatabase(":memory:");
  migrate(db);
  return new SqliteEventStore(db);
}

function evento(id: string, cambios: Partial<Evento> = {}): Evento {
  return {
    id,
    titulo: "Yoga al aire libre",
    deporte: "yoga",
    nivel: "iniciacion",
    descripcion: "Sesión suave",
    inicio: "2026-12-10T18:00:00+01:00",
    fin: "2026-12-10T19:00:00+01:00",
    lugar: {
      nombre: "Jardín del campus",
      puntoEncuentro: "Puerta norte",
      municipio: "Móstoles",
      direccion: "Calle Tulipán s/n",
      lat: 40.33,
      lng: -3.88,
    },
    aforoMaximo: 10,
    plazasDisponibles: 10,
    material: ["esterilla"],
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

const AHORA = new Date("2026-12-05T12:00:00+01:00");

async function conServidor(store: SqliteEventStore, fn: (base: string) => Promise<void>): Promise<void> {
  const server: Server = createServer((req, res) => manejarReservas(store, req, res, AHORA));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("HU-19: con plaza confirmada, GET /calendar.ics descarga el .ics del evento", async () => {
  const store = almacen();
  store.guardarEvento(evento("evt_yoga"));
  store.guardarReserva(reserva("ins_ok", "evt_yoga", "usr_mock_010"));

  await conServidor(store, async (base) => {
    const res = await fetch(`${base}/api/v1/events/evt_yoga/calendar.ics`, { headers: { "X-User-Id": "usr_mock_010" } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/calendar; charset=utf-8");
    assert.equal(res.headers.get("content-disposition"), 'attachment; filename="healthy-life-yoga-al-aire-libre.ics"');
    const cuerpo = await res.text();
    assert.match(cuerpo, /\r\nSUMMARY:Yoga al aire libre\r\n/);
    assert.match(cuerpo, /\r\nDTSTART:20261210T170000Z\r\n/);
    assert.match(cuerpo, /\r\nDTEND:20261210T180000Z\r\n/);
    assert.match(cuerpo, /\r\nLOCATION:Jardín del campus\\, Calle Tulipán s\/n\\, Móstoles\r\n/);

    const directa = await fetch(`${base}/events/evt_yoga/calendar.ics`, { headers: { "X-User-Id": "usr_mock_010" } });
    assert.equal(directa.status, 200);
  });
});

test("HU-19: sin plaza confirmada, sin cabecera, evento inexistente o cancelado, no hay .ics", async () => {
  const store = almacen();
  store.guardarEvento(evento("evt_yoga"));
  store.guardarEvento(evento("evt_cancelado", { estado: "cancelada", motivoCancelacion: "Lluvia" }));
  store.guardarReserva(reserva("ins_espera", "evt_yoga", "usr_mock_011", "en_espera"));
  store.guardarReserva(reserva("ins_cancelada", "evt_yoga", "usr_mock_012", "cancelada"));
  store.guardarReserva(reserva("ins_otro", "evt_cancelado", "usr_mock_010"));

  await conServidor(store, async (base) => {
    const url = `${base}/api/v1/events/evt_yoga/calendar.ics`;
    for (const usuario of ["usr_mock_011", "usr_mock_012", "usr_sin_reserva"]) {
      const res = await fetch(url, { headers: { "X-User-Id": usuario } });
      assert.equal(res.status, 403, usuario);
      assert.deepEqual(await res.json(), { mensaje: MENSAJE_SIN_PLAZA_CONFIRMADA });
    }

    const sinCabecera = await fetch(url);
    assert.equal(sinCabecera.status, 400);

    const inexistente = await fetch(`${base}/api/v1/events/evt_nada/calendar.ics`, {
      headers: { "X-User-Id": "usr_mock_010" },
    });
    assert.equal(inexistente.status, 404);

    const cancelado = await fetch(`${base}/api/v1/events/evt_cancelado/calendar.ics`, {
      headers: { "X-User-Id": "usr_mock_010" },
    });
    assert.equal(cancelado.status, 409);
    assert.deepEqual(await cancelado.json(), { mensaje: MENSAJE_EVENTO_CANCELADO });

    const post = await fetch(url, { method: "POST", headers: { "X-User-Id": "usr_mock_010" } });
    assert.equal(post.status, 405);
  });
});
