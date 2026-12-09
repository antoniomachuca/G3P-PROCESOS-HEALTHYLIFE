import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Evento } from "../domain/modelo.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { manejarReservas } from "./reservas.ts";

const AHORA = new Date("2028-11-20T17:30:00Z");

function eventoDePrueba(): Evento {
  return {
    id: "evt_asistencia",
    titulo: "Yoga al aire libre",
    deporte: "yoga",
    nivel: "intermedio",
    descripcion: "Sesión de estiramientos",
    inicio: "2028-11-20T18:00:00+01:00",
    fin: "2028-11-20T19:30:00+01:00",
    lugar: {
      nombre: "Jardín central",
      puntoEncuentro: "Fuente del jardín",
      municipio: "Fuenlabrada",
      direccion: "Campus de Fuenlabrada",
      lat: 40.28,
      lng: -3.81,
    },
    aforoMaximo: 12,
    plazasDisponibles: 9,
    material: ["Esterilla"],
    estado: "abierta",
    organizadorId: "usr_organizador",
    communityGroupId: null,
    routineId: null,
  };
}

async function conServidor(
  store: SqliteEventStore,
  prueba: (base: string) => Promise<void>,
  ahora = AHORA,
): Promise<void> {
  const servidor: Server = createServer((req, res) => manejarReservas(store, req, res, ahora));
  await new Promise<void>((resolver) => servidor.listen(0, "127.0.0.1", resolver));
  const { port } = servidor.address() as AddressInfo;
  try {
    await prueba(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolver) => servidor.close(() => resolver()));
  }
}

function almacen(): SqliteEventStore {
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  store.guardarEvento(eventoDePrueba());
  return store;
}

test("el organizador marca una reserva confirmada y conserva la marca temporal", async () => {
  const store = almacen();
  store.guardarReserva({
    id: "ins_confirmada",
    eventoId: "evt_asistencia",
    usuarioId: "usr_deportista",
    estado: "confirmada",
    creadaEn: "2028-11-01T10:00:00+01:00",
  });

  await conServidor(store, async (base) => {
    const respuesta = await fetch(`${base}/api/v1/events/evt_asistencia/reservations/ins_confirmada/attendance`, {
      method: "PATCH",
      headers: { "X-User-Id": "usr_organizador" },
    });
    assert.equal(respuesta.status, 200);
    const cuerpo = (await respuesta.json()) as { reserva: { estado: string; asistidaEn: string } };
    assert.equal(cuerpo.reserva.estado, "asistida");
    assert.equal(Date.parse(cuerpo.reserva.asistidaEn), AHORA.getTime());
    assert.deepEqual(store.listarReservas("evt_asistencia")[0], {
      id: "ins_confirmada",
      eventoId: "evt_asistencia",
      usuarioId: "usr_deportista",
      estado: "asistida",
      creadaEn: "2028-11-01T10:00:00+01:00",
      asistidaEn: cuerpo.reserva.asistidaEn,
    });
  });
});

test("el pase de lista solo se consulta por el organizador y muestra plazas confirmadas", async () => {
  const store = almacen();
  store.guardarReserva({
    id: "ins_confirmada",
    eventoId: "evt_asistencia",
    usuarioId: "usr_deportista",
    estado: "confirmada",
    creadaEn: "2028-11-01T10:00:00+01:00",
  });
  store.guardarReserva({
    id: "ins_espera",
    eventoId: "evt_asistencia",
    usuarioId: "usr_espera",
    estado: "en_espera",
    creadaEn: "2028-11-02T10:00:00+01:00",
  });

  await conServidor(store, async (base) => {
    const denegada = await fetch(`${base}/api/v1/events/evt_asistencia/attendance`, {
      headers: { "X-User-Id": "usr_ajeno" },
    });
    assert.equal(denegada.status, 403);

    const respuesta = await fetch(`${base}/api/v1/events/evt_asistencia/attendance`, {
      headers: { "X-User-Id": "usr_organizador" },
    });
    assert.equal(respuesta.status, 200);
    assert.deepEqual(await respuesta.json(), {
      eventoId: "evt_asistencia",
      participantes: [{
        reservaId: "ins_confirmada",
        usuarioId: "usr_deportista",
        estado: "confirmada",
        asistidaEn: null,
      }],
    });
  });
});

test("no permite marcar la asistencia fuera del horario del evento", async () => {
  const store = almacen();
  store.guardarReserva({
    id: "ins_confirmada",
    eventoId: "evt_asistencia",
    usuarioId: "usr_deportista",
    estado: "confirmada",
    creadaEn: "2028-11-01T10:00:00+01:00",
  });

  await conServidor(store, async (base) => {
    const respuesta = await fetch(`${base}/api/v1/events/evt_asistencia/reservations/ins_confirmada/attendance`, {
      method: "PATCH",
      headers: { "X-User-Id": "usr_organizador" },
    });
    assert.equal(respuesta.status, 409);
    assert.equal(store.listarReservas("evt_asistencia")[0].estado, "confirmada");
  }, new Date("2028-11-20T18:30:00Z"));
});
