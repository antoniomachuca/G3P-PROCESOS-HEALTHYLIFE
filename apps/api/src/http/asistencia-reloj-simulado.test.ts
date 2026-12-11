import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import type { Evento, Reserva } from "../domain/modelo.ts";
import {
  crearCicloAsistencias,
  iniciarProgramadorAsistencias,
  INTERVALO_ASISTENCIAS_MS,
} from "../jobs/programador-asistencias.ts";
import { manejarReservas } from "./reservas.ts";

const INICIO = new Date("2028-11-20T10:00:00.000Z");

function eventoDePrueba(): Evento {
  return {
    id: "evt_reloj",
    titulo: "Running con reloj simulado",
    deporte: "running",
    nivel: "intermedio",
    descripcion: "Prueba de asistencia y cierre temporal",
    inicio: "2028-11-20T10:00:00.000Z",
    fin: "2028-11-20T10:01:00.000Z",
    lugar: {
      nombre: "Campus",
      puntoEncuentro: "Entrada",
      municipio: "Madrid",
      direccion: "Campus URJC",
      lat: 40.41,
      lng: -3.73,
    },
    aforoMaximo: 3,
    plazasDisponibles: 1,
    material: [],
    estado: "abierta",
    organizadorId: "usr_organizador",
    communityGroupId: null,
    routineId: null,
  };
}

function reserva(id: string, usuarioId: string): Reserva {
  return {
    id,
    eventoId: "evt_reloj",
    usuarioId,
    estado: "confirmada",
    creadaEn: "2028-11-01T10:00:00.000Z",
  };
}

function vaciarMicrotareas(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test("HU-20 / ST4: el reloj simulado registra asistencia durante el evento y marca el resto al finalizar", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: INICIO });
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  store.guardarEvento(eventoDePrueba());
  store.guardarReserva(reserva("ins_asiste", "usr_asiste"));
  store.guardarReserva(reserva("ins_ausente", "usr_ausente"));

  const servidor: Server = createServer((req, res) => manejarReservas(store, req, res));
  await new Promise<void>((resolver) => servidor.listen(0, "127.0.0.1", resolver));
  const { port } = servidor.address() as AddressInfo;
  const errorProgramador = t.mock.method(console, "error", () => {});
  t.mock.method(console, "log", () => {});
  const detener = iniciarProgramadorAsistencias({ ejecutarCiclo: crearCicloAsistencias(store) });
  t.after(async () => {
    detener();
    await new Promise<void>((resolver) => servidor.close(() => resolver()));
    db.close();
  });

  await vaciarMicrotareas();
  assert.equal(store.listarReservas("evt_reloj")[1].estado, "confirmada");

  const respuesta = await fetch(
    `http://127.0.0.1:${port}/api/v1/events/evt_reloj/reservations/ins_asiste/attendance`,
    {
      method: "PATCH",
      headers: { "X-User-Id": "usr_organizador" },
    },
  );
  assert.equal(respuesta.status, 200);
  const cuerpo = (await respuesta.json()) as { reserva: Reserva };
  assert.equal(cuerpo.reserva.estado, "asistida");
  assert.equal(Date.parse(cuerpo.reserva.asistidaEn ?? ""), INICIO.getTime());

  t.mock.timers.tick(INTERVALO_ASISTENCIAS_MS);
  await vaciarMicrotareas();
  const reservasFinales = store.listarReservas("evt_reloj");
  assert.equal(reservasFinales[0].estado, "asistida");
  assert.equal(reservasFinales[1].estado, "no_presentado");
  assert.equal(errorProgramador.mock.callCount(), 0);

  t.mock.timers.tick(INTERVALO_ASISTENCIAS_MS);
  await vaciarMicrotareas();
  assert.equal(store.listarReservas("evt_reloj")[1].estado, "no_presentado");
});
