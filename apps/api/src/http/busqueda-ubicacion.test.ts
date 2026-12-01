import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Evento } from "../domain/modelo.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { manejarCatalogo, type LectorEventos } from "./catalogo.ts";
import { manejarReservas } from "./reservas.ts";

const AHORA = new Date("2026-10-08T12:00:00+02:00");

function evento(id: string, municipio: string, lat: number, lng: number, cambios: Partial<Evento> = {}): Evento {
  return {
    id, titulo: id, deporte: "padel", nivel: "iniciacion", descripcion: "",
    inicio: "2028-10-18T10:00:00+02:00", fin: "2028-10-18T11:00:00+02:00",
    lugar: { nombre: "Pistas", puntoEncuentro: "Entrada", municipio, direccion: "Campus", lat, lng },
    aforoMaximo: 8, plazasDisponibles: 3, material: [], estado: "abierta",
    organizadorId: "usr_mock_001", communityGroupId: null, routineId: null,
    ...cambios,
  };
}

const EVENTOS = [
  evento("evt_fuenlabrada", "Fuenlabrada", 40.2823, -3.8214), // 6,5 km de Alcorcón
  evento("evt_alcorcon", "Alcorcón", 40.3406, -3.8264),
  evento("evt_mostoles", "Móstoles", 40.3347, -3.8754), // 4,2 km
  evento("evt_aranjuez", "Aranjuez", 40.0307, -3.6039), // 39,3 km
  evento("evt_cancelado", "Alcorcón", 40.3406, -3.8264, { estado: "cancelada" }),
];

type Cuerpo = { eventos?: Array<Evento & { distanciaKm?: number }>; busqueda?: { ubicacion: { municipio: string; tipo: string }; radioKm: number }; codigo?: string; mensaje?: string };

async function conServidor(manejador: Parameters<typeof createServer>[1], prueba: (base: string) => Promise<void>): Promise<void> {
  const servidor: Server = createServer(manejador);
  await new Promise<void>((resolver) => servidor.listen(0, "127.0.0.1", resolver));
  const { port } = servidor.address() as AddressInfo;
  try {
    await prueba(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolver) => servidor.close(() => resolver()));
  }
}

/** Ejecuta la misma prueba contra los dos manejadores de GET /api/v1/events: el de catálogo y el que arranca server.ts. */
function paraAmbosManejadores(nombre: string, prueba: (base: string) => Promise<void>): void {
  test(`${nombre} (manejarCatalogo)`, async () => {
    const lector: LectorEventos = { listarEventos: () => EVENTOS };
    await conServidor((req, res) => manejarCatalogo(lector, req, res, AHORA), prueba);
  });
  test(`${nombre} (manejarReservas)`, async () => {
    const db = openDatabase(":memory:");
    migrate(db);
    const store = new SqliteEventStore(db);
    for (const e of EVENTOS) store.guardarEvento(e);
    await conServidor((req, res) => manejarReservas(store, req, res), prueba);
  });
}

async function pedir(base: string, consulta: string): Promise<{ estado: number; cuerpo: Cuerpo }> {
  const respuesta = await fetch(`${base}/api/v1/events?${consulta}`);
  return { estado: respuesta.status, cuerpo: (await respuesta.json()) as Cuerpo };
}

paraAmbosManejadores("Alcorcón a 5 km devuelve Alcorcón y Móstoles, con su distancia", async (base) => {
  const { estado, cuerpo } = await pedir(base, "ubicacion=Alcorc%C3%B3n&radioKm=5");
  assert.equal(estado, 200);
  assert.deepEqual(cuerpo.eventos?.map((e) => [e.id, e.distanciaKm]).sort(), [["evt_alcorcon", 0], ["evt_mostoles", 4.2]]);
  assert.equal(cuerpo.busqueda?.ubicacion.municipio, "Alcorcón");
  assert.equal(cuerpo.busqueda?.radioKm, 5);
});

paraAmbosManejadores("ampliar el radio a 10 km suma Fuenlabrada y sigue sin Aranjuez", async (base) => {
  const { cuerpo } = await pedir(base, "ubicacion=alcorcon&radioKm=10");
  assert.deepEqual(cuerpo.eventos?.map((e) => e.id).sort(), ["evt_alcorcon", "evt_fuenlabrada", "evt_mostoles"]);
});

paraAmbosManejadores("un código postal busca desde su municipio y el radio admite coma decimal", async (base) => {
  const { estado, cuerpo } = await pedir(base, "ubicacion=28922&radioKm=4,5");
  assert.equal(estado, 200);
  assert.equal(cuerpo.busqueda?.ubicacion.tipo, "codigoPostal");
  assert.deepEqual(cuerpo.eventos?.map((e) => e.id).sort(), ["evt_alcorcon", "evt_mostoles"]);
});

paraAmbosManejadores("sin eventos dentro del radio responde 200 con lista vacía", async (base) => {
  const { estado, cuerpo } = await pedir(base, "ubicacion=Aranjuez&radioKm=1&deporte=yoga");
  assert.equal(estado, 200);
  assert.deepEqual(cuerpo.eventos, []);
});

paraAmbosManejadores("la búsqueda por ubicación se combina con los otros filtros", async (base) => {
  const { cuerpo } = await pedir(base, "ubicacion=Alcorc%C3%B3n&radioKm=10&campus=M%C3%B3stoles");
  assert.deepEqual(cuerpo.eventos?.map((e) => e.id), ["evt_mostoles"]);
});

paraAmbosManejadores("sin parámetros de ubicación el catálogo no cambia ni trae distancia", async (base) => {
  const { estado, cuerpo } = await pedir(base, "");
  assert.equal(estado, 200);
  assert.equal(cuerpo.eventos?.length, 4);
  assert.equal(cuerpo.busqueda, undefined);
  assert.ok(cuerpo.eventos?.every((e) => !("distanciaKm" in e)));
});

paraAmbosManejadores("municipio desconocido responde 400 con código ubicacion_desconocida", async (base) => {
  const { estado, cuerpo } = await pedir(base, "ubicacion=Narnia&radioKm=5");
  assert.equal(estado, 400);
  assert.equal(cuerpo.codigo, "ubicacion_desconocida");
  assert.match(cuerpo.mensaje ?? "", /Narnia/);
});

paraAmbosManejadores("radio 0, negativo, no numérico, vacío o excesivo responde 400 con código radio_invalido", async (base) => {
  for (const radio of ["0", "-3", "abc", "5km", "", "101"]) {
    const { estado, cuerpo } = await pedir(base, `ubicacion=Alcorc%C3%B3n&radioKm=${encodeURIComponent(radio)}`);
    assert.equal(estado, 400, `radio "${radio}"`);
    assert.equal(cuerpo.codigo, "radio_invalido", `radio "${radio}"`);
  }
});

paraAmbosManejadores("radio sin ubicación responde 400 con código ubicacion_requerida", async (base) => {
  const { estado, cuerpo } = await pedir(base, "radioKm=5");
  assert.equal(estado, 400);
  assert.equal(cuerpo.codigo, "ubicacion_requerida");
});
