import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Evento } from "../domain/modelo.ts";
import { MENSAJE_SOLAPAMIENTO } from "../domain/solapamiento.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { manejarReservas } from "./reservas.ts";

// HU-16 / G3P-27 (G3P-106 / HU16-ST2): rechazo HTTP 409 de reservas solapadas con mensaje oficial.

function crearAlmacen(): SqliteEventStore {
  const db = openDatabase(":memory:");
  migrate(db);
  return new SqliteEventStore(db);
}

function crearEvento(id: string, inicio: string, fin: string, cambios: Partial<Evento> = {}): Evento {
  return {
    id,
    titulo: `Actividad ${id}`,
    deporte: "padel",
    nivel: "intermedio",
    descripcion: "Sesión de prueba para prevención de solapamiento",
    inicio,
    fin,
    lugar: {
      nombre: "Pistas de pádel",
      puntoEncuentro: "Entrada principal",
      municipio: "Alcorcón",
      direccion: "Campus de Alcorcón, URJC",
      lat: 40.3406,
      lng: -3.8264,
    },
    aforoMaximo: 8,
    plazasDisponibles: 4,
    material: ["Pala"],
    estado: "abierta",
    organizadorId: "usr_org_001",
    communityGroupId: null,
    routineId: null,
    ...cambios,
  };
}

async function conServidor(
  store: SqliteEventStore,
  ahora: Date,
  prueba: (base: string) => Promise<void>,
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

test("G3P-106: POST /api/v1/events/{id}/reservations rechaza con 409 una actividad solapada sin tocar plazas ni crear reserva", async () => {
  const store = crearAlmacen();
  const ahora = new Date("2026-12-05T10:00:00+01:00");

  const viernesPadel = crearEvento("evt_vie_padel", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  const viernesFutbol = crearEvento("evt_vie_futbol", "2026-12-11T18:30:00+01:00", "2026-12-11T19:30:00+01:00");
  const viernesYoga = crearEvento("evt_vie_yoga", "2026-12-11T19:30:00+01:00", "2026-12-11T21:00:00+01:00");
  const viernesLleno = crearEvento("evt_vie_lleno", "2026-12-11T18:45:00+01:00", "2026-12-11T19:45:00+01:00", {
    aforoMaximo: 2,
    plazasDisponibles: 0,
  });

  store.guardarEvento(viernesPadel);
  store.guardarEvento(viernesFutbol);
  store.guardarEvento(viernesYoga);
  store.guardarEvento(viernesLleno);

  await conServidor(store, ahora, async (base) => {
    // 1. Confirma plaza el viernes de 18:00 a 19:30
    const resConfirmada = await fetch(`${base}/api/v1/events/${viernesPadel.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_deportista" },
    });
    assert.equal(resConfirmada.status, 201);

    // 2. Intenta reservar otra actividad el mismo viernes a las 18:30 -> 409 con mensaje exacto
    const resSolapada = await fetch(`${base}/api/v1/events/${viernesFutbol.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_deportista" },
    });
    assert.equal(resSolapada.status, 409);
    assert.deepEqual(await resSolapada.json(), {
      codigo: "solapamiento_horario",
      mensaje: MENSAJE_SOLAPAMIENTO,
    });
    assert.equal(store.obtenerEvento(viernesFutbol.id)?.plazasDisponibles, 4);
    assert.equal(store.listarReservas(viernesFutbol.id).length, 0);

    // 3. Tampoco permite colarse en lista de espera de un evento lleno en el mismo tramo
    const resSolapadaLlena = await fetch(`${base}/api/v1/events/${viernesLleno.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_deportista" },
    });
    assert.equal(resSolapadaLlena.status, 409);
    assert.deepEqual(await resSolapadaLlena.json(), {
      codigo: "solapamiento_horario",
      mensaje: MENSAJE_SOLAPAMIENTO,
    });
    assert.equal(store.listarReservas(viernesLleno.id).length, 0);

    // 4. Una actividad consecutiva (19:30 a 21:00) sí se puede reservar
    const resConsecutiva = await fetch(`${base}/api/v1/events/${viernesYoga.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_deportista" },
    });
    assert.equal(resConsecutiva.status, 201);

    // 5. Tras cancelar la primera reserva, ya permite reservar la que antes solapaba
    const resCancel = await fetch(`${base}/api/v1/events/${viernesPadel.id}/reservations`, {
      method: "DELETE",
      headers: { "X-User-Id": "usr_deportista" },
    });
    assert.equal(resCancel.status, 200);

    const resReintento = await fetch(`${base}/api/v1/events/${viernesFutbol.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_deportista" },
    });
    assert.equal(resReintento.status, 201);
  });
});
