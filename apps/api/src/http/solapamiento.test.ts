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

// HU-16 / G3P-27 (G3P-107 / HU16-ST3): batería completa de escenarios HTTP y concurrencia.

test("G3P-107: rechaza con 409 todas las geometrías de solapamiento (idéntico, inicio previo, contenido, envoltura y UTC)", async () => {
  const store = crearAlmacen();
  const ahora = new Date("2026-12-05T10:00:00+01:00");

  // Reserva base: viernes 18:00 a 19:30 (+01:00 = 17:00Z a 18:30Z)
  const base = crearEvento("evt_base", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  const candidatosSolapados = [
    crearEvento("evt_identico", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00"),
    crearEvento("evt_previo", "2026-12-11T17:00:00+01:00", "2026-12-11T18:30:00+01:00"),
    crearEvento("evt_contenido", "2026-12-11T18:15:00+01:00", "2026-12-11T19:00:00+01:00"),
    crearEvento("evt_envuelve", "2026-12-11T17:00:00+01:00", "2026-12-11T20:00:00+01:00"),
    crearEvento("evt_utc", "2026-12-11T17:30:00Z", "2026-12-11T19:00:00Z"),
  ];
  const permitidos = [
    crearEvento("evt_anterior_justo", "2026-12-11T16:30:00+01:00", "2026-12-11T18:00:00+01:00"),
    crearEvento("evt_otro_dia", "2026-12-12T18:00:00+01:00", "2026-12-12T19:30:00+01:00"),
  ];

  store.guardarEvento(base);
  for (const evt of [...candidatosSolapados, ...permitidos]) {
    store.guardarEvento(evt);
  }

  await conServidor(store, ahora, async (baseUrl) => {
    const resBase = await fetch(`${baseUrl}/api/v1/events/${base.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_geom" },
    });
    assert.equal(resBase.status, 201);

    for (const evt of candidatosSolapados) {
      const res = await fetch(`${baseUrl}/api/v1/events/${evt.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_geom" },
      });
      assert.equal(res.status, 409, `${evt.id} debería rechazarse con 409`);
      assert.deepEqual(await res.json(), {
        codigo: "solapamiento_horario",
        mensaje: MENSAJE_SOLAPAMIENTO,
      });
      assert.equal(store.obtenerEvento(evt.id)?.plazasDisponibles, 4);
      assert.equal(store.listarReservas(evt.id).length, 0);
    }

    for (const evt of permitidos) {
      const res = await fetch(`${baseUrl}/api/v1/events/${evt.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_geom" },
      });
      assert.equal(res.status, 201, `${evt.id} no solapa y debería confirmarse`);
    }
  });
});

test("G3P-107: el bloqueo por solapamiento es por usuario y no impide reservar a otro deportista", async () => {
  const store = crearAlmacen();
  const ahora = new Date("2026-12-05T10:00:00+01:00");

  const padel = crearEvento("evt_u_padel", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  const running = crearEvento("evt_u_running", "2026-12-11T18:30:00+01:00", "2026-12-11T20:00:00+01:00");
  store.guardarEvento(padel);
  store.guardarEvento(running);

  await conServidor(store, ahora, async (baseUrl) => {
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/events/${padel.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_ana" },
      })).status,
      201,
    );

    // Ana sí se bloquea en running
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/events/${running.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_ana" },
      })).status,
      409,
    );

    // Bruno no tiene reserva en ese horario y puede reservar running con normalidad
    const resBruno = await fetch(`${baseUrl}/api/v1/events/${running.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_bruno" },
    });
    assert.equal(resBruno.status, 201);
    assert.equal(store.obtenerEvento(running.id)?.plazasDisponibles, 3);
  });
});

test("G3P-107: estar solo en lista de espera no bloquea confirmar otra actividad en ese tramo", async () => {
  const store = crearAlmacen();
  const ahora = new Date("2026-12-05T10:00:00+01:00");

  const eventoLleno = crearEvento("evt_espera_lleno", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00", {
    aforoMaximo: 2,
    plazasDisponibles: 0,
  });
  const eventoLibre = crearEvento("evt_libre_mismo_tramo", "2026-12-11T18:30:00+01:00", "2026-12-11T20:00:00+01:00");
  store.guardarEvento(eventoLleno);
  store.guardarEvento(eventoLibre);

  await conServidor(store, ahora, async (baseUrl) => {
    const resEspera = await fetch(`${baseUrl}/api/v1/events/${eventoLleno.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_espera" },
    });
    assert.equal(resEspera.status, 201);
    assert.equal((await resEspera.json()).estado, "en_espera");

    // Como no tiene plaza confirmada en ese intervalo, puede reservar el evento con plazas libres
    const resConfirmada = await fetch(`${baseUrl}/api/v1/events/${eventoLibre.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_espera" },
    });
    assert.equal(resConfirmada.status, 201);
    assert.equal((await resConfirmada.json()).estado, "confirmada");
  });
});

test("G3P-107: si el organizador cancela la actividad confirmada, el tramo queda libre para reservar otra", async () => {
  const store = crearAlmacen();
  const ahora = new Date("2026-12-05T10:00:00+01:00");

  const eventoCancelable = crearEvento("evt_org_cancel", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00", {
    organizadorId: "usr_org_001",
  });
  const eventoAlternativo = crearEvento("evt_alternativo", "2026-12-11T18:30:00+01:00", "2026-12-11T20:00:00+01:00");
  store.guardarEvento(eventoCancelable);
  store.guardarEvento(eventoAlternativo);

  await conServidor(store, ahora, async (baseUrl) => {
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/events/${eventoCancelable.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_deportista" },
      })).status,
      201,
    );

    // Mientras sigue abierto, bloquea la alternativa
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/events/${eventoAlternativo.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_deportista" },
      })).status,
      409,
    );

    // El organizador cancela la primera actividad
    const resCancelEvento = await fetch(`${baseUrl}/api/v1/events/${eventoCancelable.id}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Id": "usr_org_001",
      },
      body: JSON.stringify({ motivo: "Lluvia intensa en las pistas exteriores" }),
    });
    assert.equal(resCancelEvento.status, 200);

    // Ahora el deportista puede reservar la actividad alternativa
    const resAlternativa = await fetch(`${baseUrl}/api/v1/events/${eventoAlternativo.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_deportista" },
    });
    assert.equal(resAlternativa.status, 201);
  });
});

test("G3P-107: dos reservas simultáneas del mismo usuario a eventos solapados confirman solo una y rechazan la otra con 409", async () => {
  const store = crearAlmacen();
  const ahora = new Date("2026-12-05T10:00:00+01:00");

  const evtA = crearEvento("evt_conc_a", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  const evtB = crearEvento("evt_conc_b", "2026-12-11T18:30:00+01:00", "2026-12-11T20:00:00+01:00");
  store.guardarEvento(evtA);
  store.guardarEvento(evtB);

  await conServidor(store, ahora, async (baseUrl) => {
    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/v1/events/${evtA.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_carrera" },
      }),
      fetch(`${baseUrl}/api/v1/events/${evtB.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_carrera" },
      }),
    ]);

    const estados = [resA.status, resB.status].sort((x, y) => x - y);
    assert.deepEqual(estados, [201, 409]);

    const rechazada = resA.status === 409 ? resA : resB;
    assert.deepEqual(await rechazada.json(), {
      codigo: "solapamiento_horario",
      mensaje: MENSAJE_SOLAPAMIENTO,
    });

    const confirmadas = store
      .listarReservasPorUsuario("usr_carrera")
      .filter((r) => r.estado === "confirmada");
    assert.equal(confirmadas.length, 1);
  });
});

test("G3P-107: reservar dos veces el mismo evento mantiene el error de duplicado y no el de solapamiento", async () => {
  const store = crearAlmacen();
  const ahora = new Date("2026-12-05T10:00:00+01:00");

  const padel = crearEvento("evt_dup", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  store.guardarEvento(padel);

  await conServidor(store, ahora, async (baseUrl) => {
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/events/${padel.id}/reservations`, {
        method: "POST",
        headers: { "X-User-Id": "usr_dup" },
      })).status,
      201,
    );

    const resDup = await fetch(`${baseUrl}/api/v1/events/${padel.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_dup" },
    });
    assert.equal(resDup.status, 409);
    const cuerpo = await resDup.json();
    assert.equal(cuerpo.codigo, undefined);
    assert.equal(cuerpo.mensaje, "Ya tienes una reserva confirmada en este evento");
  });
});
