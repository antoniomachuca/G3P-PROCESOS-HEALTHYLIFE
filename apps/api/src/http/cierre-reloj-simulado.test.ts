import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Evento } from "../domain/modelo.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { manejarReservas } from "./reservas.ts";

// HU-11 / G3P-99 (HU11-ST3): batería de pruebas con reloj simulado sobre el cierre automático
// al alcanzarse o superarse la hora límite de inscripción (sin reservas ni cancelaciones directas).

function crearAlmacen(): SqliteEventStore {
  const db = openDatabase(":memory:");
  migrate(db);
  return new SqliteEventStore(db);
}

function eventoFutbolSala(cambios: Partial<Evento> = {}): Evento {
  return {
    id: "evt_futbol_reloj",
    titulo: "Fútbol sala con hora límite",
    deporte: "futbol",
    nivel: "intermedio",
    descripcion: "Partido 5 vs 5 con cierre previo de inscripciones",
    inicio: "2026-10-20T19:30:00+02:00",
    fin: "2026-10-20T21:00:00+02:00",
    lugar: {
      nombre: "Pabellón cubierto",
      puntoEncuentro: "Puerta lateral",
      municipio: "Vicálvaro",
      direccion: "Campus de Vicálvaro",
      lat: 40.4058,
      lng: -3.6083,
    },
    aforoMaximo: 14,
    plazasDisponibles: 14,
    aforoMinimo: 10,
    fechaLimiteInscripcion: "2026-10-20T18:30:00+02:00",
    material: ["Botas de fútbol sala"],
    estado: "abierta",
    organizadorId: "usr_org_001",
    communityGroupId: null,
    routineId: null,
    ...cambios,
  };
}

async function conServidorConReloj(
  store: SqliteEventStore,
  obtenerAhora: () => Date,
  prueba: (base: string) => Promise<void>,
): Promise<void> {
  const servidor: Server = createServer((req, res) => manejarReservas(store, req, res, obtenerAhora()));
  await new Promise<void>((resolver) => servidor.listen(0, "127.0.0.1", resolver));
  const { port } = servidor.address() as AddressInfo;
  try {
    await prueba(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolver) => servidor.close(() => resolver()));
  }
}

async function conServidorRelojSistema(
  store: SqliteEventStore,
  prueba: (base: string) => Promise<void>,
): Promise<void> {
  // Sin cuarto argumento: usa el reloj real del sistema (Date / Date.now), que el test simula con mock.timers.
  const servidor: Server = createServer((req, res) => manejarReservas(store, req, res));
  await new Promise<void>((resolver) => servidor.listen(0, "127.0.0.1", resolver));
  const { port } = servidor.address() as AddressInfo;
  try {
    await prueba(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolver) => servidor.close(() => resolver()));
  }
}

test("G3P-99: transición exacta con reloj simulado (1 ms antes abierto -> en el umbral y después cerrado)", async () => {
  const store = crearAlmacen();
  const evento = eventoFutbolSala();
  store.guardarEvento(evento);

  let reloj = new Date("2026-10-20T18:29:59.999+02:00");

  await conServidorConReloj(store, () => reloj, async (base) => {
    // 1 ms antes del límite: admite altas y cancelaciones directas
    const altaA = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_a" },
    });
    assert.equal(altaA.status, 201);
    const reservaA = (await altaA.json()) as { id: string; estado: string; plazasDisponibles: number };
    assert.equal(reservaA.estado, "confirmada");
    assert.equal(reservaA.plazasDisponibles, 13);

    const altaB = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_b" },
    });
    assert.equal(altaB.status, 201);
    assert.equal(((await altaB.json()) as { plazasDisponibles: number }).plazasDisponibles, 12);

    const bajaB = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "DELETE",
      headers: { "X-User-Id": "usr_b" },
    });
    assert.equal(bajaB.status, 200);
    assert.equal(((await bajaB.json()) as { plazasDisponibles: number }).plazasDisponibles, 13);

    // Avanzamos el reloj exactamente al umbral límite (18:30:00.000+02:00)
    reloj = new Date("2026-10-20T18:30:00.000+02:00");

    const altaEnUmbral = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_c" },
    });
    assert.equal(altaEnUmbral.status, 400);
    assert.deepEqual(await altaEnUmbral.json(), {
      mensaje: "El plazo de inscripción ha finalizado y el evento está cerrado",
    });

    const bajaEnUmbral = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "DELETE",
      headers: { "X-User-Id": "usr_a" },
    });
    assert.equal(bajaEnUmbral.status, 400);
    assert.deepEqual(await bajaEnUmbral.json(), {
      mensaje: "El plazo límite de inscripción ha pasado; no se permiten cancelaciones directas",
    });

    const bajaPorId = await fetch(`${base}/api/v1/reservations/${reservaA.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-User-Id": "usr_a" },
      body: JSON.stringify({ estado: "cancelada" }),
    });
    assert.equal(bajaPorId.status, 400);
    assert.deepEqual(await bajaPorId.json(), {
      mensaje: "El plazo límite de inscripción ha pasado; no se permiten cancelaciones directas",
    });

    // 1 ms después del límite: sigue bloqueado, pero el inscrito conserva el partido en "Mis actividades"
    reloj = new Date("2026-10-20T18:30:00.001+02:00");

    const altaDespues = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_d" },
    });
    assert.equal(altaDespues.status, 400);

    const misActividades = (await (
      await fetch(`${base}/api/v1/me/events`, { headers: { "X-User-Id": "usr_a" } })
    ).json()) as { eventos: Evento[] };
    assert.deepEqual(
      misActividades.eventos.map((e) => e.id),
      [evento.id],
    );

    const historico = (await (
      await fetch(`${base}/api/v1/me/events/history`, { headers: { "X-User-Id": "usr_a" } })
    ).json()) as { eventos: Evento[] };
    assert.deepEqual(historico.eventos, []);
  });

  // Integridad final en SQLite: solo usr_a confirmada, usr_b cancelada, 13 plazas libres
  assert.equal(store.obtenerEvento(evento.id)?.plazasDisponibles, 13);
  const reservas = store.listarReservas(evento.id);
  assert.equal(reservas.length, 2);
  assert.deepEqual(Object.fromEntries(reservas.map((r) => [r.usuarioId, r.estado])), {
    usr_a: "confirmada",
    usr_b: "cancelada",
  });
});

test("G3P-99: con mock.timers del reloj del sistema (ruta por defecto sin parámetro ahora) cierra automáticamente al avanzar el tiempo", async (t) => {
  const store = crearAlmacen();
  const evento = eventoFutbolSala({
    id: "evt_mock_timers",
    inicio: "2026-10-20T19:30:00+02:00",
    fin: "2026-10-20T21:00:00+02:00",
    fechaLimiteInscripcion: "2026-10-20T18:30:00+02:00",
  });
  store.guardarEvento(evento);

  // Congelamos el reloj del sistema 5 segundos antes del límite
  const cincoSegAntes = Date.parse("2026-10-20T18:29:55+02:00");
  t.mock.timers.enable({ apis: ["Date"], now: cincoSegAntes });

  await conServidorRelojSistema(store, async (base) => {
    // 5 s antes: puede reservar
    const alta = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_reloj_1" },
    });
    assert.equal(alta.status, 201);

    // Adelantamos 6 segundos el reloj del sistema -> 18:30:01+02:00 (pasado el límite)
    t.mock.timers.tick(6_000);

    // Nueva reserva rechazada automáticamente por el reloj del sistema
    const altaTarde = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_reloj_2" },
    });
    assert.equal(altaTarde.status, 400);
    assert.deepEqual(await altaTarde.json(), {
      mensaje: "El plazo de inscripción ha finalizado y el evento está cerrado",
    });

    // Cancelación directa también rechazada automáticamente
    const cancelTarde = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "DELETE",
      headers: { "X-User-Id": "usr_reloj_1" },
    });
    assert.equal(cancelTarde.status, 400);
    assert.deepEqual(await cancelTarde.json(), {
      mensaje: "El plazo límite de inscripción ha pasado; no se permiten cancelaciones directas",
    });
  });

  assert.equal(store.obtenerEvento(evento.id)?.plazasDisponibles, 13);
  assert.equal(store.listarReservas(evento.id).length, 1);
  assert.equal(store.listarReservas(evento.id)[0].estado, "confirmada");
});

test("G3P-99: tras la hora límite tampoco permite entrar en lista de espera ni cancelar una reserva en espera", async () => {
  const store = crearAlmacen();
  const evento = eventoFutbolSala({
    id: "evt_lleno_limite",
    aforoMaximo: 1,
    plazasDisponibles: 1,
    aforoMinimo: 1,
  });
  store.guardarEvento(evento);

  let reloj = new Date("2026-10-20T18:20:00+02:00");

  await conServidorConReloj(store, () => reloj, async (base) => {
    // Antes del límite: el primero confirma la última plaza y el segundo entra en lista de espera
    const r1 = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_titular" },
    });
    assert.equal(r1.status, 201);
    assert.equal(((await r1.json()) as { estado: string }).estado, "confirmada");

    const r2 = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_espera" },
    });
    assert.equal(r2.status, 201);
    assert.equal(((await r2.json()) as { estado: string }).estado, "en_espera");

    // Superada la hora límite: ni siquiera deja entrar en lista de espera ni cancelar la espera
    reloj = new Date("2026-10-20T18:31:00+02:00");

    const r3 = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "POST",
      headers: { "X-User-Id": "usr_tarde" },
    });
    assert.equal(r3.status, 400);

    const bajaEspera = await fetch(`${base}/api/v1/events/${evento.id}/reservations`, {
      method: "DELETE",
      headers: { "X-User-Id": "usr_espera" },
    });
    assert.equal(bajaEspera.status, 400);
  });

  assert.equal(store.obtenerEvento(evento.id)?.plazasDisponibles, 0);
  const reservasFinales = store.listarReservas(evento.id);
  assert.equal(reservasFinales.length, 2);
  assert.deepEqual(Object.fromEntries(reservasFinales.map((r) => [r.usuarioId, r.estado])), {
    usr_titular: "confirmada",
    usr_espera: "en_espera",
  });
});

test("G3P-99: compara correctamente el umbral entre zonas horarias distintas (+02:00 frente a UTC)", () => {
  const store = crearAlmacen();
  // 18:30:00+02:00 equivale exactamente a 16:30:00Z
  const evento = eventoFutbolSala({ id: "evt_tz", fechaLimiteInscripcion: "2026-10-20T18:30:00+02:00" });
  store.guardarEvento(evento);

  const antesUtc = new Date("2026-10-20T16:29:59Z");
  const enUmbralUtc = new Date("2026-10-20T16:30:00Z");

  const ok = store.reservar(evento.id, "usr_utc_1", antesUtc);
  assert.equal(ok.reserva.estado, "confirmada");

  assert.throws(
    () => store.reservar(evento.id, "usr_utc_2", enUmbralUtc),
    /plazo de inscripción ha finalizado/,
  );
  assert.throws(
    () => store.cancelarReserva(evento.id, "usr_utc_1", enUmbralUtc),
    /no se permiten cancelaciones directas/,
  );
});

test("G3P-99: un evento sin fecha límite sigue abierto hasta el inicio y solo bloquea cancelaciones al empezar", () => {
  const store = crearAlmacen();
  const evento = eventoFutbolSala({
    id: "evt_sin_limite",
    aforoMinimo: null,
    fechaLimiteInscripcion: null,
  });
  store.guardarEvento(evento);

  const antesDeInicio = new Date("2026-10-20T19:20:00+02:00");
  const trasInicio = new Date("2026-10-20T19:30:00+02:00");

  // A las 19:20 (sin fecha límite previa) permite reservar y cancelar
  assert.equal(store.reservar(evento.id, "usr_libre_1", antesDeInicio).reserva.estado, "confirmada");
  assert.equal(store.cancelarReserva(evento.id, "usr_libre_1", antesDeInicio).reserva.estado, "cancelada");

  // Re-reserva antes del inicio y al llegar a las 19:30 se bloquea por evento iniciado
  assert.equal(store.reservar(evento.id, "usr_libre_2", antesDeInicio).reserva.estado, "confirmada");
  assert.throws(
    () => store.cancelarReserva(evento.id, "usr_libre_2", trasInicio),
    /ya ha comenzado/,
  );
});
