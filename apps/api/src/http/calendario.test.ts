import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { leerEventoIcs } from "../test/lector-ics.ts";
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

// --- G3P-126: pruebas de la exportación a calendario ---------------------------------

test("ST3: el .ics descargado, leído como un calendario, trae título, ubicación y horario exactos del evento guardado", async () => {
  const store = almacen();
  store.guardarEvento(evento("evt_yoga"));
  store.guardarReserva(reserva("ins_ok", "evt_yoga", "usr_mock_010"));

  await conServidor(store, async (base) => {
    const res = await fetch(`${base}/api/v1/events/evt_yoga/calendar.ics`, { headers: { "X-User-Id": "usr_mock_010" } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(Number(res.headers.get("content-length")), bytes.length);

    // El veredicto sale del evento persistido, no de una copia en el test.
    const guardado = store.obtenerEvento("evt_yoga")!;
    const p = leerEventoIcs(bytes.toString("utf8"));
    assert.equal(p.get("SUMMARY"), guardado.titulo);
    assert.equal(p.get("LOCATION"), `${guardado.lugar.nombre}, ${guardado.lugar.direccion}, ${guardado.lugar.municipio}`);
    assert.equal(p.get("GEO"), `${guardado.lugar.lat};${guardado.lugar.lng}`);
    assert.equal(p.get("DTSTART"), "20261210T170000Z");
    assert.equal(p.get("DTEND"), "20261210T180000Z");
    assert.equal(p.get("UID"), "evt_yoga@healthy-life");
    assert.equal(p.get("DTSTAMP"), "20261205T110000Z");
    assert.equal(p.get("DESCRIPTION"), "Punto de encuentro: Puerta norte\nMaterial: esterilla\n\nSesión suave");
  });
});

test("ST3: flujo real: sin reserva 403, tras reservar 200, tras cancelar 403", async () => {
  const store = almacen();
  store.guardarEvento(evento("evt_yoga"));

  await conServidor(store, async (base) => {
    const url = `${base}/api/v1/events/evt_yoga/calendar.ics`;
    const cabeceras = { "X-User-Id": "usr_mock_020" };

    assert.equal((await fetch(url, { headers: cabeceras })).status, 403);

    const reservada = await fetch(`${base}/api/v1/events/evt_yoga/reservations`, { method: "POST", headers: cabeceras });
    assert.equal(reservada.status, 201);
    const tras = await fetch(url, { headers: cabeceras });
    assert.equal(tras.status, 200);
    assert.equal(leerEventoIcs(await tras.text()).get("SUMMARY"), "Yoga al aire libre");

    const cancelada = await fetch(`${base}/api/v1/events/evt_yoga/reservations`, { method: "DELETE", headers: cabeceras });
    assert.equal(cancelada.status, 200);
    const final = await fetch(url, { headers: cabeceras });
    assert.equal(final.status, 403);
    assert.deepEqual(await final.json(), { mensaje: MENSAJE_SIN_PLAZA_CONFIRMADA });
  });
});

test("ST3: la plaza de otro usuario no sirve, y asistida o no_presentado no son plaza confirmada", async () => {
  const store = almacen();
  store.guardarEvento(evento("evt_yoga"));
  store.guardarReserva(reserva("ins_a", "evt_yoga", "usr_mock_010"));
  store.guardarReserva(reserva("ins_asistida", "evt_yoga", "usr_mock_030", "asistida"));
  store.guardarReserva(reserva("ins_no", "evt_yoga", "usr_mock_031", "no_presentado"));
  store.guardarEvento(evento("evt_otro"));
  store.guardarReserva(reserva("ins_otro", "evt_otro", "usr_mock_032"));

  await conServidor(store, async (base) => {
    for (const usuario of ["usr_mock_030", "usr_mock_031", "usr_mock_032", "USR_MOCK_010"]) {
      const res = await fetch(`${base}/api/v1/events/evt_yoga/calendar.ics`, { headers: { "X-User-Id": usuario } });
      assert.equal(res.status, 403, usuario);
    }
  });
});

test("ST3: X-User-Id en blanco es 400, un id mal codificado es 404, un evento finalizado con plaza confirmada se puede exportar y OPTIONS responde con CORS", async () => {
  const store = almacen();
  store.guardarEvento(evento("evt_yoga"));
  store.guardarEvento(evento("evt_pasado", { estado: "finalizada", inicio: "2026-11-01T10:00:00+01:00", fin: "2026-11-01T11:00:00+01:00" }));
  store.guardarReserva(reserva("ins_pasado", "evt_pasado", "usr_mock_010"));

  await conServidor(store, async (base) => {
    const blanco = await fetch(`${base}/api/v1/events/evt_yoga/calendar.ics`, { headers: { "X-User-Id": "   " } });
    assert.equal(blanco.status, 400);
    assert.deepEqual(await blanco.json(), { mensaje: "Falta la cabecera X-User-Id" });

    // La API solo bloquea los cancelados; la web oculta el botón fuera de los eventos abiertos.
    const pasado = await fetch(`${base}/api/v1/events/evt_pasado/calendar.ics`, { headers: { "X-User-Id": "usr_mock_010" } });
    assert.equal(pasado.status, 200);
    assert.equal(leerEventoIcs(await pasado.text()).get("DTSTART"), "20261101T090000Z");

    const preflight = await fetch(`${base}/api/v1/events/evt_yoga/calendar.ics`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "http://localhost:5173");
    assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /X-User-Id/);
    assert.equal(preflight.headers.get("access-control-expose-headers"), "Content-Disposition");

    const ajeno = await fetch(`${base}/api/v1/events/evt_yoga/calendar.ics`, {
      method: "OPTIONS",
      headers: { Origin: "https://otro-sitio.example" },
    });
    assert.equal(ajeno.headers.get("access-control-allow-origin"), null);

    const idCodificado = await fetch(`${base}/api/v1/events/%E0%A4%A/calendar.ics`, { headers: { "X-User-Id": "usr_mock_010" } });
    // Un id mal codificado no se descodifica ni se trata como evento: no es una ruta de calendario.
    assert.equal(idCodificado.status, 404);
  });
});
