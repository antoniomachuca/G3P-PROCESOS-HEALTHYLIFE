// HU-15 / G3P-26 (G3P-119, G3P-120 y G3P-122): promoción automática desde lista de espera,
// orden de la cola, todas las rutas de cancelación con fecha límite y cancelaciones simultáneas.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setTimeout as esperar } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import type { Evento } from "../domain/modelo.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { manejarReservas } from "./reservas.ts";

const EVENTO = "evt_promocion";

function eventoDePrueba(cambios: Partial<Evento> = {}): Evento {
  return {
    id: EVENTO,
    titulo: "Pádel con promoción automática",
    deporte: "padel",
    nivel: "intermedio",
    descripcion: "Actividad para probar la promoción automática desde lista de espera",
    inicio: "2029-05-15T18:00:00+02:00",
    fin: "2029-05-15T19:30:00+02:00",
    lugar: {
      nombre: "Pistas de pádel",
      puntoEncuentro: "Entrada del pabellón",
      municipio: "Alcorcón",
      direccion: "Campus de Alcorcón",
      lat: 40.34,
      lng: -3.82,
    },
    aforoMaximo: 1,
    plazasDisponibles: 1,
    material: ["Pala"],
    estado: "abierta",
    organizadorId: "usr_org_001",
    communityGroupId: null,
    routineId: null,
    ...cambios,
  };
}

function crearAlmacen(cambiosEvento: Partial<Evento> = {}): { db: DatabaseSync; store: SqliteEventStore } {
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  store.guardarEvento(eventoDePrueba(cambiosEvento));
  return { db, store };
}

function plazasLibres(db: DatabaseSync, eventoId = EVENTO): number {
  const fila = db.prepare("SELECT plazas_libres FROM eventos WHERE id = ?").get(eventoId) as { plazas_libres: number };
  return fila.plazas_libres;
}

function confirmados(db: DatabaseSync, eventoId = EVENTO): string[] {
  const filas = db
    .prepare("SELECT usuario_id FROM reservas WHERE evento_id = ? AND estado = 'confirmada' ORDER BY rowid ASC")
    .all(eventoId) as unknown as { usuario_id: string }[];
  return filas.map((fila) => fila.usuario_id);
}

function cola(store: SqliteEventStore, eventoId = EVENTO): string[] {
  const lista = store.listarListaEspera(eventoId);
  lista.forEach((reserva, indice) => {
    assert.equal(reserva.turno, indice + 1);
    assert.equal(store.obtenerTurnoListaEspera(eventoId, reserva.usuarioId), indice + 1);
  });
  return lista.map((reserva) => reserva.usuarioId);
}

async function servir(t: TestContext, store: SqliteEventStore, obtenerAhora?: () => Date) {
  const servidor = createServer((req, res) => {
    manejarReservas(store, req, res, obtenerAhora ? obtenerAhora() : undefined);
  });
  await new Promise<void>((resolve) => {
    servidor.listen(0, "127.0.0.1", () => resolve());
  });
  t.after(() => {
    servidor.close();
  });
  const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;

  return async (metodo: string, ruta: string, usuarioId?: string, body?: unknown) => {
    const headers: Record<string, string> = {};
    if (usuarioId !== undefined) headers["X-User-Id"] = usuarioId;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const respuesta = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: respuesta.status, cuerpo: (await respuesta.json()) as Record<string, unknown> };
  };
}

// --- G3P-119: Orden de cola y promoción atómica sin liberar plaza ---

test("G3P-119: al cancelar el titular, el turno #1 pasa a confirmada, el resto avanza y la plaza nunca queda libre", async (t) => {
  const { db, store } = crearAlmacen({ aforoMaximo: 1, plazasDisponibles: 1 });
  const pedir = await servir(t, store);

  assert.equal((await pedir("POST", `/api/v1/events/${EVENTO}/reservations`, "usr_titular")).cuerpo.estado, "confirmada");
  assert.equal((await pedir("POST", `/api/v1/events/${EVENTO}/reservations`, "usr_cola_1")).cuerpo.turno, 1);
  assert.equal((await pedir("POST", `/api/v1/events/${EVENTO}/reservations`, "usr_cola_2")).cuerpo.turno, 2);
  assert.equal((await pedir("POST", `/api/v1/events/${EVENTO}/reservations`, "usr_cola_3")).cuerpo.turno, 3);

  const baja = await pedir("DELETE", `/api/v1/events/${EVENTO}/reservations`, "usr_titular");
  assert.equal(baja.status, 200);
  assert.equal(baja.cuerpo.estado, "cancelada");
  assert.equal(baja.cuerpo.plazasDisponibles, 0);
  assert.equal(baja.cuerpo.plazaPromovida, true);

  assert.equal(plazasLibres(db), 0);
  assert.deepEqual(confirmados(db), ["usr_cola_1"]);
  assert.deepEqual(cola(store), ["usr_cola_2", "usr_cola_3"]);

  // El usuario promovido ya figura en Mis Actividades y en /me/reservations como confirmada sin turno
  const misEventos = await pedir("GET", "/api/v1/me/events", "usr_cola_1");
  assert.equal(misEventos.status, 200);
  assert.deepEqual((misEventos.cuerpo.eventos as Evento[]).map((e) => e.id), [EVENTO]);

  const misReservasPromovido = await pedir("GET", "/api/v1/me/reservations", "usr_cola_1");
  assert.deepEqual(
    (misReservasPromovido.cuerpo.reservas as Array<{ eventoId: string; estado: string; turno: number | null }>).map(
      ({ eventoId, estado, turno }) => ({ eventoId, estado, turno }),
    ),
    [{ eventoId: EVENTO, estado: "confirmada", turno: null }],
  );

  // Un externo no puede arrebatar la plaza: entra al final de la cola (turno #3)
  const externo = await pedir("POST", `/api/v1/events/${EVENTO}/reservations`, "usr_externo");
  assert.equal(externo.status, 201);
  assert.equal(externo.cuerpo.estado, "en_espera");
  assert.equal(externo.cuerpo.turno, 3);
  assert.equal(plazasLibres(db), 0);
});

test("G3P-119 / G3P-122: respeta el orden real de llegada en el mismo segundo y en cambio de hora de octubre", (t) => {
  const zonaPrevia = process.env.TZ;
  process.env.TZ = "Europe/Madrid";
  t.after(() => {
    if (zonaPrevia === undefined) delete process.env.TZ;
    else process.env.TZ = zonaPrevia;
  });

  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2028-10-29T00:30:00Z") });
  const { db, store } = crearAlmacen({ aforoMaximo: 1, plazasDisponibles: 1 });
  store.reservar(EVENTO, "usr_titular");

  // Llega primero a las 02:30+02:00 (00:30Z)
  store.reservar(EVENTO, "usr_primero_real");
  // 40 minutos después cambia el horario de invierno: 02:10+01:00 (01:10Z)
  t.mock.timers.setTime(Date.parse("2028-10-29T01:10:00Z"));
  store.reservar(EVENTO, "usr_segundo_real");
  // En el mismo segundo entra un tercero con nombre alfabéticamente menor
  store.reservar(EVENTO, "usr_aaa_tercero");

  const baja1 = store.cancelarReserva(EVENTO, "usr_titular");
  assert.equal(baja1.promovida?.usuarioId, "usr_primero_real");
  assert.equal(plazasLibres(db), 0);
  assert.deepEqual(cola(store), ["usr_segundo_real", "usr_aaa_tercero"]);

  const baja2 = store.cancelarReserva(EVENTO, "usr_primero_real");
  assert.equal(baja2.promovida?.usuarioId, "usr_segundo_real");
  assert.equal(plazasLibres(db), 0);
  assert.deepEqual(cola(store), ["usr_aaa_tercero"]);
});

test("G3P-119: cancelar una reserva en lista de espera no promueve a nadie ni libera plazas", () => {
  const { db, store } = crearAlmacen({ aforoMaximo: 1, plazasDisponibles: 1 });
  store.reservar(EVENTO, "usr_titular");
  store.reservar(EVENTO, "usr_w1");
  store.reservar(EVENTO, "usr_w2");

  const bajaEspera = store.cancelarReserva(EVENTO, "usr_w1");
  assert.equal(bajaEspera.reserva.estado, "cancelada");
  assert.equal(bajaEspera.promovida, null);
  assert.equal(bajaEspera.plazasDisponibles, 0);
  assert.deepEqual(confirmados(db), ["usr_titular"]);
  assert.deepEqual(cola(store), ["usr_w2"]);
  assert.equal(plazasLibres(db), 0);
});

// --- G3P-120: Todas las rutas de cancelación y respeto de la fecha límite ---

test("G3P-120: promueve al turno #1 en todas las rutas de cancelación (DELETE/PATCH por evento y por reservaId)", async (t) => {
  const rutas: Array<{
    nombre: string;
    metodo: "DELETE" | "PATCH";
    construirRuta: (eventoId: string, reservaId: string) => string;
    body?: unknown;
  }> = [
    {
      nombre: "DELETE /api/v1/events/:id/reservations",
      metodo: "DELETE",
      construirRuta: (e) => `/api/v1/events/${e}/reservations`,
    },
    {
      nombre: "PATCH /api/v1/events/:id/reservations",
      metodo: "PATCH",
      construirRuta: (e) => `/api/v1/events/${e}/reservations`,
      body: { estado: "cancelada" },
    },
    {
      nombre: "DELETE /api/v1/events/:id/reservations/:reservaId",
      metodo: "DELETE",
      construirRuta: (e, r) => `/api/v1/events/${e}/reservations/${r}`,
    },
    {
      nombre: "PATCH /api/v1/events/:id/reservations/:reservaId",
      metodo: "PATCH",
      construirRuta: (e, r) => `/api/v1/events/${e}/reservations/${r}`,
      body: { estado: "cancelada" },
    },
    {
      nombre: "DELETE /api/v1/reservations/:reservaId",
      metodo: "DELETE",
      construirRuta: (_e, r) => `/api/v1/reservations/${r}`,
    },
    {
      nombre: "PATCH /api/v1/reservations/:reservaId",
      metodo: "PATCH",
      construirRuta: (_e, r) => `/api/v1/reservations/${r}`,
      body: { estado: "cancelada" },
    },
  ];

  for (const caso of rutas) {
    const eventoId = `evt_ruta_${rutas.indexOf(caso)}`;
    const { db, store } = crearAlmacen({ id: eventoId, aforoMaximo: 1, plazasDisponibles: 1 });
    const pedir = await servir(t, store);

    const titular = store.reservar(eventoId, "usr_titular");
    store.reservar(eventoId, "usr_turno_1");
    store.reservar(eventoId, "usr_turno_2");

    const res = await pedir(
      caso.metodo,
      caso.construirRuta(eventoId, titular.reserva.id),
      "usr_titular",
      caso.body,
    );

    assert.equal(res.status, 200, caso.nombre);
    assert.equal(res.cuerpo.estado, "cancelada", caso.nombre);
    assert.equal(res.cuerpo.plazasDisponibles, 0, caso.nombre);
    assert.equal(res.cuerpo.plazaPromovida, true, caso.nombre);
    assert.deepEqual(confirmados(db, eventoId), ["usr_turno_1"], caso.nombre);
    assert.deepEqual(cola(store, eventoId), ["usr_turno_2"], caso.nombre);
    assert.equal(plazasLibres(db, eventoId), 0, caso.nombre);
  }
});

test("G3P-120: rechaza cancelar por /events/:otroEvento/reservations/:reservaId si la reserva pertenece a otro evento", async (t) => {
  const { db, store } = crearAlmacen({ id: "evt_a", aforoMaximo: 1, plazasDisponibles: 1 });
  store.guardarEvento(eventoDePrueba({ id: "evt_b", aforoMaximo: 1, plazasDisponibles: 1 }));
  const titular = store.reservar("evt_a", "usr_titular");
  store.reservar("evt_a", "usr_turno_1");

  const pedir = await servir(t, store);
  const res = await pedir("DELETE", `/api/v1/events/evt_b/reservations/${titular.reserva.id}`, "usr_titular");

  assert.equal(res.status, 404);
  assert.deepEqual(confirmados(db, "evt_a"), ["usr_titular"]);
  assert.deepEqual(cola(store, "evt_a"), ["usr_turno_1"]);
});

test("G3P-120: superada la fecha límite de inscripción, ninguna ruta cancela ni promueve a la lista de espera", async (t) => {
  const { db, store } = crearAlmacen({
    id: EVENTO,
    inicio: "2029-05-15T18:00:00+02:00",
    fin: "2029-05-15T19:30:00+02:00",
    fechaLimiteInscripcion: "2029-05-15T16:00:00+02:00",
    aforoMaximo: 1,
    plazasDisponibles: 1,
  });

  let reloj = new Date("2029-05-15T15:30:00+02:00");
  const titular = store.reservar(EVENTO, "usr_titular", reloj);
  store.reservar(EVENTO, "usr_turno_1", reloj);

  // Alcanzamos exactamente la fecha límite
  reloj = new Date("2029-05-15T16:00:00+02:00");
  const pedir = await servir(t, store, () => reloj);

  const intentos = [
    await pedir("DELETE", `/api/v1/events/${EVENTO}/reservations`, "usr_titular"),
    await pedir("PATCH", `/api/v1/events/${EVENTO}/reservations`, "usr_titular", { estado: "cancelada" }),
    await pedir("DELETE", `/api/v1/events/${EVENTO}/reservations/${titular.reserva.id}`, "usr_titular"),
    await pedir("DELETE", `/api/v1/reservations/${titular.reserva.id}`, "usr_titular"),
    await pedir("PATCH", `/api/v1/reservations/${titular.reserva.id}`, "usr_titular", { estado: "cancelada" }),
  ];

  for (const res of intentos) {
    assert.equal(res.status, 400);
    assert.match(String(res.cuerpo.mensaje), /plazo límite/i);
  }

  // Ni se canceló al titular ni se promovió al turno #1
  assert.deepEqual(confirmados(db), ["usr_titular"]);
  assert.deepEqual(cola(store), ["usr_turno_1"]);
  assert.equal(plazasLibres(db), 0);
});

test("G3P-120: si el organizador cancela el evento completo (HU-09), no se promueve a nadie de la lista de espera", async (t) => {
  const { db, store } = crearAlmacen({ aforoMaximo: 1, plazasDisponibles: 1 });
  store.reservar(EVENTO, "usr_titular");
  store.reservar(EVENTO, "usr_turno_1");
  const pedir = await servir(t, store);

  const res = await pedir("POST", `/api/v1/events/${EVENTO}/cancel`, "usr_org_001", {
    motivo: "Lluvia intensa en las pistas",
  });
  assert.equal(res.status, 200);
  assert.deepEqual(confirmados(db), []);
  assert.deepEqual(cola(store), []);
});

// --- G3P-122: Concurrencia real en SQLite (cancelaciones simultáneas y carrera con reservas) ---

type ResultadoCancelacionHilo = {
  ok: boolean;
  estado?: string;
  plazasDisponibles?: number;
  promovidaUsuarioId?: string | null;
  mensaje?: string;
};

type ResultadoReservaHilo = {
  ok: boolean;
  estado?: string;
  plazasDisponibles?: number;
  turno?: number | null;
  mensaje?: string;
};

function baseEnDisco(
  t: TestContext,
  aforoMaximo: number,
  titulares: string[],
  enEspera: string[],
): string {
  const directorio = mkdtempSync(join(tmpdir(), "g3p-122-"));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const databasePath = join(directorio, "promocion.sqlite");
  const db = openDatabase(databasePath);
  migrate(db);
  const store = new SqliteEventStore(db);
  store.guardarEvento(eventoDePrueba({ aforoMaximo, plazasDisponibles: aforoMaximo }));
  for (const u of titulares) {
    assert.equal(store.reservar(EVENTO, u).reserva.estado, "confirmada");
  }
  for (const u of enEspera) {
    assert.equal(store.reservar(EVENTO, u).reserva.estado, "en_espera");
  }
  db.close();
  return databasePath;
}

function lanzarWorker<T>(archivo: string, workerData: Record<string, unknown>) {
  const worker = new Worker(new URL(archivo, import.meta.url), { workerData });
  let terminado = false;
  let avisarListo: () => void;
  let entregar: (resultado: T) => void;
  const listo = new Promise<void>((resolve) => {
    avisarListo = resolve;
  });
  const resultado = new Promise<T>((resolve, reject) => {
    entregar = resolve;
    worker.once("error", reject);
  });
  worker.on("message", (mensaje: T | { listo: true }) => {
    if (typeof mensaje === "object" && mensaje !== null && "listo" in mensaje) {
      avisarListo();
      return;
    }
    terminado = true;
    entregar(mensaje as T);
  });
  return { listo, resultado, haTerminado: () => terminado };
}

test("G3P-122: tres cancelaciones simultáneas promueven exactamente a los turnos #1, #2 y #3 en orden sin liberar plazas", async (t) => {
  const titulares = ["usr_t1", "usr_t2", "usr_t3"];
  const espera = ["usr_w1", "usr_w2", "usr_w3", "usr_w4", "usr_w5"];
  const databasePath = baseEnDisco(t, 3, titulares, espera);

  const portero = openDatabase(databasePath);
  portero.exec("BEGIN IMMEDIATE");
  const hilos = titulares.map((usuarioId) =>
    lanzarWorker<ResultadoCancelacionHilo>("./cancelar-worker.ts", {
      databasePath,
      eventoId: EVENTO,
      usuarioId,
      avisarAntes: true,
    }),
  );
  await Promise.all(hilos.map((h) => h.listo));
  await esperar(250);
  assert.ok(hilos.every((h) => !h.haTerminado()));
  portero.exec("COMMIT");
  portero.close();

  const resultados = await Promise.all(hilos.map((h) => h.resultado));
  assert.ok(resultados.every((r) => r.ok && r.estado === "cancelada" && r.plazasDisponibles === 0));
  assert.deepEqual(
    resultados.map((r) => r.promovidaUsuarioId).sort(),
    ["usr_w1", "usr_w2", "usr_w3"],
  );

  const db = openDatabase(databasePath);
  const store = new SqliteEventStore(db);
  assert.deepEqual(confirmados(db), ["usr_w1", "usr_w2", "usr_w3"]);
  assert.deepEqual(cola(store), ["usr_w4", "usr_w5"]);
  assert.equal(plazasLibres(db), 0);
  db.close();
});

test("G3P-122: si cancelan simultáneamente más titulares que personas en espera, promueve a toda la cola y libera solo el sobrante", async (t) => {
  const titulares = ["usr_t1", "usr_t2", "usr_t3"];
  const espera = ["usr_w1", "usr_w2"];
  const databasePath = baseEnDisco(t, 3, titulares, espera);

  const portero = openDatabase(databasePath);
  portero.exec("BEGIN IMMEDIATE");
  const hilos = titulares.map((usuarioId) =>
    lanzarWorker<ResultadoCancelacionHilo>("./cancelar-worker.ts", {
      databasePath,
      eventoId: EVENTO,
      usuarioId,
      avisarAntes: true,
    }),
  );
  await Promise.all(hilos.map((h) => h.listo));
  await esperar(250);
  portero.exec("COMMIT");
  portero.close();

  const resultados = await Promise.all(hilos.map((h) => h.resultado));
  assert.ok(resultados.every((r) => r.ok && r.estado === "cancelada"));

  const promovidos = resultados.map((r) => r.promovidaUsuarioId).filter((u): u is string => u !== null);
  assert.deepEqual(promovidos.sort(), ["usr_w1", "usr_w2"]);

  const db = openDatabase(databasePath);
  const store = new SqliteEventStore(db);
  assert.deepEqual(confirmados(db), ["usr_w1", "usr_w2"]);
  assert.deepEqual(cola(store), []);
  assert.equal(plazasLibres(db), 1);
  db.close();
});

test("G3P-122: carrera entre baja del titular y cuatro reservas externas: el turno #1 siempre obtiene la plaza y ningún externo la roba", async (t) => {
  const databasePath = baseEnDisco(t, 1, ["usr_titular"], ["usr_turno_1"]);
  const externos = ["usr_ext_1", "usr_ext_2", "usr_ext_3", "usr_ext_4"];

  const portero = openDatabase(databasePath);
  portero.exec("BEGIN IMMEDIATE");

  const hiloBaja = lanzarWorker<ResultadoCancelacionHilo>("./cancelar-worker.ts", {
    databasePath,
    eventoId: EVENTO,
    usuarioId: "usr_titular",
    avisarAntes: true,
  });
  const hilosExternos = externos.map((usuarioId) =>
    lanzarWorker<ResultadoReservaHilo>("./reservar-worker.ts", {
      databasePath,
      eventoId: EVENTO,
      usuarioId,
      avisarAntes: true,
    }),
  );

  await Promise.all([hiloBaja.listo, ...hilosExternos.map((h) => h.listo)]);
  await esperar(250);
  portero.exec("COMMIT");
  portero.close();

  const resBaja = await hiloBaja.resultado;
  const resExternos = await Promise.all(hilosExternos.map((h) => h.resultado));

  assert.equal(resBaja.ok, true);
  assert.equal(resBaja.plazasDisponibles, 0);
  assert.equal(resBaja.promovidaUsuarioId, "usr_turno_1");
  assert.ok(resExternos.every((r) => r.ok && r.estado === "en_espera"));

  const db = openDatabase(databasePath);
  const store = new SqliteEventStore(db);
  assert.deepEqual(confirmados(db), ["usr_turno_1"]);
  assert.deepEqual([...cola(store)].sort(), externos);
  assert.equal(plazasLibres(db), 0);
  db.close();
});
