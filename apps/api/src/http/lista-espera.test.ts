// HU-14 / G3P-103: suite de la lista de espera (concurrencia, cancelaciones, reingresos y casos límite).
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
import { fechaIsoConOffset } from "../domain/fecha.ts";
import type { Evento, Reserva } from "../domain/modelo.ts";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { manejarReservas } from "./reservas.ts";

const EVENTO = "evt_espera";
const TITULAR = "usr_mock_titular";

function eventoDePrueba(cambios: Partial<Evento> = {}): Evento {
  return {
    id: EVENTO,
    titulo: "Pádel con lista de espera",
    deporte: "padel",
    nivel: "intermedio",
    descripcion: "Una sola plaza",
    inicio: "2029-03-10T10:00:00+01:00",
    fin: "2029-03-10T11:30:00+01:00",
    lugar: {
      nombre: "Pistas",
      puntoEncuentro: "Entrada",
      municipio: "Alcorcón",
      direccion: "Campus",
      lat: 40.34,
      lng: -3.82,
    },
    aforoMaximo: 1,
    plazasDisponibles: 1,
    material: [],
    estado: "abierta",
    organizadorId: "usr_mock_001",
    communityGroupId: null,
    routineId: null,
    ...cambios,
  };
}

/** Evento de una plaza ya ocupada por TITULAR a través de reservar(), para que el aforo sea coherente. */
function llenar(store: SqliteEventStore, cambios: Partial<Evento> = {}): void {
  const evento = eventoDePrueba(cambios);
  store.guardarEvento(evento);
  assert.equal(store.reservar(evento.id, TITULAR).reserva.estado, "confirmada");
}

function almacenCompleto(): { db: DatabaseSync; store: SqliteEventStore } {
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  llenar(store);
  return { db, store };
}

function baseCompletaEnDisco(t: TestContext): string {
  const directorio = mkdtempSync(join(tmpdir(), "g3p-103-"));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const databasePath = join(directorio, "lista-espera.sqlite");
  const db = openDatabase(databasePath);
  migrate(db);
  llenar(new SqliteEventStore(db));
  db.close();
  return databasePath;
}

/** Cola tal y como la ve el servidor: usuarios en orden de turno, comprobando que no hay huecos. */
function cola(store: SqliteEventStore, eventoId = EVENTO): string[] {
  const lista = store.listarListaEspera(eventoId);
  lista.forEach((reserva, indice) => {
    assert.equal(reserva.turno, indice + 1);
    assert.equal(store.obtenerTurnoListaEspera(eventoId, reserva.usuarioId), indice + 1);
  });
  return lista.map((reserva) => reserva.usuarioId);
}

/** Filas guardadas de un usuario, leídas por SQL sin pasar por el código que se prueba. */
function estadosPersistidos(db: DatabaseSync, usuarioId: string): string[] {
  const filas = db
    .prepare("SELECT estado FROM reservas WHERE evento_id = ? AND usuario_id = ? ORDER BY rowid")
    .all(EVENTO, usuarioId) as unknown as { estado: string }[];
  return filas.map((fila) => fila.estado);
}

function totalReservas(db: DatabaseSync): number {
  return Number((db.prepare("SELECT COUNT(*) AS total FROM reservas").get() as { total: number }).total);
}

function plazasLibres(db: DatabaseSync): number {
  const fila = db.prepare("SELECT plazas_libres FROM eventos WHERE id = ?").get(EVENTO) as { plazas_libres: number };
  return fila.plazas_libres;
}

async function servir(t: TestContext, store: SqliteEventStore) {
  const servidor = createServer((req, res) => {
    manejarReservas(store, req, res);
  });
  await new Promise<void>((resolve) => {
    servidor.listen(0, "127.0.0.1", () => resolve());
  });
  t.after(() => {
    servidor.close();
  });
  const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;

  return async (metodo: string, ruta: string, usuarioId?: string) => {
    const respuesta = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: usuarioId === undefined ? {} : { "X-User-Id": usuarioId },
    });
    return { status: respuesta.status, cuerpo: (await respuesta.json()) as Record<string, unknown> };
  };
}

type ReservaPropia = { eventoId: string; estado: string; turno: number | null };

const RUTA_INSCRIPCION = `/api/v1/events/${EVENTO}/reservations`;

test("G3P-103: con 0 plazas libres, apuntarse guarda la reserva 'en_espera' y devuelve el turno (criterio 1)", async (t) => {
  const { db, store } = almacenCompleto();
  const pedir = await servir(t, store);
  await pedir("POST", RUTA_INSCRIPCION, "usr_mock_a");

  const respuesta = await pedir("POST", RUTA_INSCRIPCION, "usr_mock_b");

  assert.equal(respuesta.status, 201);
  assert.equal(respuesta.cuerpo.estado, "en_espera");
  assert.equal(respuesta.cuerpo.turno, 2);
  assert.equal(respuesta.cuerpo.plazasDisponibles, 0);
  assert.deepEqual(estadosPersistidos(db, "usr_mock_b"), ["en_espera"]);
  assert.equal(plazasLibres(db), 0);
});

test("G3P-103: ni el inscrito ni quien ya espera pueden duplicarse, y la cola no cambia (criterio 2)", async (t) => {
  const { db, store } = almacenCompleto();
  const pedir = await servir(t, store);
  await pedir("POST", RUTA_INSCRIPCION, "usr_mock_a");
  await pedir("POST", RUTA_INSCRIPCION, "usr_mock_b");
  const antes = totalReservas(db);

  const inscrito = await pedir("POST", RUTA_INSCRIPCION, TITULAR);
  const enCola = await pedir("POST", RUTA_INSCRIPCION, "usr_mock_a");

  assert.equal(inscrito.status, 409);
  assert.equal(inscrito.cuerpo.mensaje, "Ya tienes una reserva confirmada en este evento");
  assert.equal(enCola.status, 409);
  assert.equal(enCola.cuerpo.mensaje, "Ya estás en la lista de espera de este evento");
  assert.throws(() => store.reservar(EVENTO, "  usr_mock_a  "), /Ya estás en la lista de espera/);
  assert.equal(totalReservas(db), antes);
  assert.deepEqual(cola(store), ["usr_mock_a", "usr_mock_b"]);
});

test("G3P-103: el índice único rechaza dos reservas activas aunque tengan estados distintos y admite el historial cancelado", () => {
  const { db, store } = almacenCompleto();
  store.reservar(EVENTO, "usr_mock_a");
  const insertar = (id: string, usuarioId: string, estado: Reserva["estado"]) =>
    store.guardarReserva({ id, eventoId: EVENTO, usuarioId, estado, creadaEn: fechaIsoConOffset() });

  assert.throws(() => insertar("ins_cruce_1", "usr_mock_a", "confirmada"), /UNIQUE constraint failed/);
  assert.throws(() => insertar("ins_cruce_2", TITULAR, "en_espera"), /UNIQUE constraint failed/);
  insertar("ins_historial_1", "usr_mock_a", "cancelada");
  insertar("ins_historial_2", "usr_mock_a", "cancelada");

  assert.deepEqual(estadosPersistidos(db, "usr_mock_a"), ["en_espera", "cancelada", "cancelada"]);
  assert.deepEqual(cola(store), ["usr_mock_a"]);
});

test("G3P-103: las bajas intermedias, en cabeza y al final recalculan los turnos sin huecos ni cambios de orden", () => {
  const { db, store } = almacenCompleto();
  for (const usuario of ["usr_mock_a", "usr_mock_b", "usr_mock_c", "usr_mock_d", "usr_mock_e"]) {
    store.reservar(EVENTO, usuario);
  }

  store.cancelarReserva(EVENTO, "usr_mock_c");
  assert.deepEqual(cola(store), ["usr_mock_a", "usr_mock_b", "usr_mock_d", "usr_mock_e"]);

  store.cancelarReserva(EVENTO, "usr_mock_a");
  assert.deepEqual(cola(store), ["usr_mock_b", "usr_mock_d", "usr_mock_e"]);

  store.cancelarReserva(EVENTO, "usr_mock_e");
  assert.deepEqual(cola(store), ["usr_mock_b", "usr_mock_d"]);

  assert.equal(store.obtenerTurnoListaEspera(EVENTO, "usr_mock_c"), null);
  assert.deepEqual(estadosPersistidos(db, "usr_mock_c"), ["cancelada"]);
  assert.equal(plazasLibres(db), 0, "salir de la cola no libera ninguna plaza");
});

test("G3P-103 / HU-15: la baja de quien tenía plaza promueve al turno #1 y mantiene el orden del resto de la cola", () => {
  const { db, store } = almacenCompleto();
  store.reservar(EVENTO, "usr_mock_a");
  store.reservar(EVENTO, "usr_mock_b");

  const baja = store.cancelarReserva(EVENTO, TITULAR);

  assert.equal(baja.plazasDisponibles, 0);
  assert.equal(baja.promovida?.usuarioId, "usr_mock_a");
  assert.deepEqual(estadosPersistidos(db, "usr_mock_a"), ["confirmada"]);
  assert.deepEqual(cola(store), ["usr_mock_b"]);
  assert.equal(plazasLibres(db), 0);
});

test("G3P-103: quien se da de baja y vuelve entra al final de la cola, también la segunda vez", () => {
  const { db, store } = almacenCompleto();
  for (const usuario of ["usr_mock_a", "usr_mock_b", "usr_mock_c"]) {
    store.reservar(EVENTO, usuario);
  }

  store.cancelarReserva(EVENTO, "usr_mock_a");
  assert.equal(store.reservar(EVENTO, "usr_mock_a").turno, 3);
  assert.deepEqual(cola(store), ["usr_mock_b", "usr_mock_c", "usr_mock_a"]);

  store.cancelarReserva(EVENTO, "usr_mock_a");
  store.reservar(EVENTO, "usr_mock_d");
  assert.equal(store.reservar(EVENTO, "usr_mock_a").turno, 4);
  assert.deepEqual(cola(store), ["usr_mock_b", "usr_mock_c", "usr_mock_d", "usr_mock_a"]);
  assert.deepEqual(estadosPersistidos(db, "usr_mock_a"), ["cancelada", "cancelada", "en_espera"]);
});

test("G3P-103: las altas del mismo segundo, reingresos incluidos, respetan el orden de llegada", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2028-06-01T10:00:00Z") });
  const { store } = almacenCompleto();
  // Nombres en orden inverso para que no pueda acertar por orden alfabético.
  for (const usuario of ["usr_mock_z", "usr_mock_m", "usr_mock_a"]) {
    store.reservar(EVENTO, usuario);
  }
  store.cancelarReserva(EVENTO, "usr_mock_z");
  store.reservar(EVENTO, "usr_mock_z");

  assert.equal(new Set(store.listarListaEspera(EVENTO).map((reserva) => reserva.creadaEn)).size, 1);
  assert.deepEqual(cola(store), ["usr_mock_m", "usr_mock_a", "usr_mock_z"]);
});

test("G3P-103: en el cambio de hora de octubre la cola sigue el orden real de llegada", (t) => {
  const zonaPrevia = process.env.TZ;
  process.env.TZ = "Europe/Madrid";
  t.after(() => {
    if (zonaPrevia === undefined) delete process.env.TZ;
    else process.env.TZ = zonaPrevia;
  });
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2028-10-29T00:30:00Z") });
  const { store } = almacenCompleto();

  const antes = store.reservar(EVENTO, "usr_mock_antes");
  t.mock.timers.setTime(Date.parse("2028-10-29T01:10:00Z"));
  const despues = store.reservar(EVENTO, "usr_mock_despues");

  // 40 minutos más tarde el reloj local marca una hora "anterior".
  assert.equal(antes.reserva.creadaEn, "2028-10-29T02:30:00+02:00");
  assert.equal(despues.reserva.creadaEn, "2028-10-29T02:10:00+01:00");
  assert.equal(despues.turno, 2);
  assert.deepEqual(cola(store), ["usr_mock_antes", "usr_mock_despues"]);
});

test("G3P-103: por HTTP la hora de inscripción se fija al guardar, no al llegar la petición", async (t) => {
  const llegada = Date.parse("2028-05-10T10:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: llegada });
  const { store } = almacenCompleto();
  const reservarReal = store.reservar.bind(store);
  // Pasan cinco segundos entre la llegada de la petición y la escritura, como al esperar el bloqueo.
  store.reservar = (...argumentos) => {
    t.mock.timers.setTime(llegada + 5_000);
    return reservarReal(...argumentos);
  };
  const pedir = await servir(t, store);

  const respuesta = await pedir("POST", RUTA_INSCRIPCION, "usr_mock_a");

  assert.equal(respuesta.cuerpo.creadaEn, fechaIsoConOffset(new Date(llegada + 5_000)));
});

test("G3P-103: cada evento tiene su propia cola", () => {
  const { store } = almacenCompleto();
  llenar(store, {
    id: "evt_otro",
    inicio: "2029-03-11T10:00:00+01:00",
    fin: "2029-03-11T11:30:00+01:00",
  });
  store.reservar(EVENTO, "usr_mock_a");
  store.reservar(EVENTO, "usr_mock_b");
  store.reservar("evt_otro", "usr_mock_b");
  store.reservar("evt_otro", "usr_mock_a");

  store.cancelarReserva(EVENTO, "usr_mock_a");

  assert.deepEqual(cola(store), ["usr_mock_b"]);
  assert.deepEqual(cola(store, "evt_otro"), ["usr_mock_b", "usr_mock_a"]);
});

test("G3P-103: GET /api/v1/me/reservations refleja el turno vigente durante bajas y reingreso", async (t) => {
  const { store } = almacenCompleto();
  const pedir = await servir(t, store);
  await pedir("POST", RUTA_INSCRIPCION, "usr_mock_a");
  await pedir("POST", RUTA_INSCRIPCION, "usr_mock_b");
  await pedir("POST", RUTA_INSCRIPCION, "usr_mock_c");
  const misReservas = async (usuarioId: string) => {
    const { status, cuerpo } = await pedir("GET", "/api/v1/me/reservations", usuarioId);
    assert.equal(status, 200);
    return (cuerpo.reservas as ReservaPropia[]).map(({ eventoId, estado, turno }) => ({ eventoId, estado, turno }));
  };
  const enEspera = (turno: number) => [{ eventoId: EVENTO, estado: "en_espera", turno }];

  assert.deepEqual(await misReservas("usr_mock_c"), enEspera(3));

  assert.equal((await pedir("DELETE", RUTA_INSCRIPCION, "usr_mock_a")).status, 200);
  assert.deepEqual(await misReservas("usr_mock_c"), enEspera(2));
  assert.deepEqual(await misReservas("usr_mock_a"), [], "sin reserva activa el botón vuelve a estar disponible");

  assert.equal((await pedir("DELETE", RUTA_INSCRIPCION, "usr_mock_a")).status, 409);
  assert.equal((await pedir("POST", RUTA_INSCRIPCION, "usr_mock_a")).cuerpo.turno, 3);
  assert.deepEqual(await misReservas("usr_mock_a"), enEspera(3));
});

test("G3P-103: GET /api/v1/me/reservations exige usuario y responde vacío a quien no tiene reservas", async (t) => {
  const { store } = almacenCompleto();
  const pedir = await servir(t, store);

  assert.equal((await pedir("GET", "/api/v1/me/reservations")).status, 400);
  assert.equal((await pedir("GET", "/api/v1/me/reservations", "   ")).status, 400);
  assert.deepEqual(await pedir("GET", "/api/v1/me/reservations", "usr_mock_nuevo"), {
    status: 200,
    cuerpo: { reservas: [] },
  });
});

test("G3P-103: un evento cancelado, finalizado, terminado o inexistente no admite lista de espera", async (t) => {
  const { db, store } = almacenCompleto();
  const sinPlazas = { aforoMaximo: 0, plazasDisponibles: 0 };
  store.guardarEvento(eventoDePrueba({ ...sinPlazas, id: "evt_cancelado", estado: "cancelada" }));
  store.guardarEvento(eventoDePrueba({ ...sinPlazas, id: "evt_finalizado", estado: "finalizada" }));
  store.guardarEvento(
    eventoDePrueba({
      ...sinPlazas,
      id: "evt_terminado",
      inicio: "2020-01-01T10:00:00+01:00",
      fin: "2020-01-01T11:00:00+01:00",
    }),
  );
  const pedir = await servir(t, store);
  const antes = totalReservas(db);

  for (const id of ["evt_cancelado", "evt_finalizado", "evt_terminado"]) {
    const respuesta = await pedir("POST", `/api/v1/events/${id}/reservations`, "usr_mock_a");
    assert.equal(respuesta.status, 400, id);
    assert.equal(respuesta.cuerpo.mensaje, "Este evento no admite reservas", id);
  }
  assert.equal((await pedir("POST", "/api/v1/events/evt_ausente/reservations", "usr_mock_a")).status, 404);
  assert.throws(() => store.reservar(EVENTO, "   "), /usuario de la reserva es obligatorio/);
  assert.equal(totalReservas(db), antes);
});

// Concurrencia: cada hilo abre su propia conexión y el veredicto se lee después de la base de datos.

type ResultadoHilo = { ok: boolean; estado?: string; turno?: number | null; mensaje?: string };

function lanzarInscripcion(databasePath: string, usuarioId: string) {
  const worker = new Worker(new URL("./reservar-worker.ts", import.meta.url), {
    workerData: { databasePath, eventoId: EVENTO, usuarioId, avisarAntes: true },
  });
  let terminado = false;
  let avisarListo: () => void;
  let entregar: (resultado: ResultadoHilo) => void;
  const listo = new Promise<void>((resolve) => {
    avisarListo = resolve;
  });
  const resultado = new Promise<ResultadoHilo>((resolve, reject) => {
    entregar = resolve;
    worker.once("error", reject);
  });
  worker.on("message", (mensaje: ResultadoHilo | { listo: true }) => {
    if ("listo" in mensaje) {
      avisarListo();
      return;
    }
    terminado = true;
    entregar(mensaje);
  });
  return { listo, resultado, haTerminado: () => terminado };
}

/** Retiene el bloqueo de escritura hasta que todos los hilos están esperando y los suelta a la vez. */
async function inscribirALaVez(databasePath: string, usuarios: string[]): Promise<ResultadoHilo[]> {
  const portero = openDatabase(databasePath);
  portero.exec("BEGIN IMMEDIATE");
  const hilos = usuarios.map((usuario) => lanzarInscripcion(databasePath, usuario));
  await Promise.all(hilos.map((hilo) => hilo.listo));
  await esperar(300);
  assert.ok(
    hilos.every((hilo) => !hilo.haTerminado()),
    "ningún hilo puede terminar mientras otro tiene el bloqueo",
  );
  portero.exec("COMMIT");
  portero.close();
  return Promise.all(hilos.map((hilo) => hilo.resultado));
}

test("G3P-103: ocho altas simultáneas reciben los turnos 1 a 8 y cada una conserva el que se le comunicó", async (t) => {
  const databasePath = baseCompletaEnDisco(t);
  const usuarios = Array.from({ length: 8 }, (_, indice) => `usr_mock_${indice}`);

  const resultados = await inscribirALaVez(databasePath, usuarios);

  assert.deepEqual(
    resultados.filter((resultado) => !resultado.ok),
    [],
  );
  assert.ok(resultados.every((resultado) => resultado.estado === "en_espera"));
  assert.deepEqual(
    resultados.map((resultado) => resultado.turno).sort(),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  const db = openDatabase(databasePath);
  const store = new SqliteEventStore(db);
  assert.equal(cola(store).length, 8);
  assert.deepEqual(
    usuarios.map((usuario) => store.obtenerTurnoListaEspera(EVENTO, usuario)),
    resultados.map((resultado) => resultado.turno),
  );
  assert.equal(plazasLibres(db), 0);
  db.close();
});

test("G3P-103: seis peticiones simultáneas del mismo usuario ocupan un único puesto", async (t) => {
  const databasePath = baseCompletaEnDisco(t);

  const resultados = await inscribirALaVez(databasePath, Array<string>(6).fill("usr_mock_insistente"));

  assert.equal(resultados.filter((resultado) => resultado.ok).length, 1);
  assert.deepEqual(
    resultados.filter((resultado) => !resultado.ok).map((resultado) => resultado.mensaje),
    Array<string>(5).fill("Ya estás en la lista de espera de este evento"),
  );
  const db = openDatabase(databasePath);
  assert.deepEqual(estadosPersistidos(db, "usr_mock_insistente"), ["en_espera"]);
  assert.deepEqual(cola(new SqliteEventStore(db)), ["usr_mock_insistente"]);
  db.close();
});

test("G3P-103: una petición que esperaba el bloqueo no adelanta a quien ya tiene turno", async (t) => {
  const databasePath = baseCompletaEnDisco(t);
  const portero = openDatabase(databasePath);
  const storePortero = new SqliteEventStore(portero);
  portero.exec("BEGIN IMMEDIATE");
  const rezagada = lanzarInscripcion(databasePath, "usr_mock_rezagado");
  await rezagada.listo;
  await esperar(1100); // creada_en tiene resolución de un segundo.

  // Otra inscripción consigue escribir antes: se guarda y recibe el turno #1.
  storePortero.guardarReserva({
    id: "ins_primero",
    eventoId: EVENTO,
    usuarioId: "usr_mock_primero",
    estado: "en_espera",
    creadaEn: fechaIsoConOffset(),
  });
  assert.equal(storePortero.obtenerTurnoListaEspera(EVENTO, "usr_mock_primero"), 1);
  portero.exec("COMMIT");
  portero.close();
  const resultado = await rezagada.resultado;

  const db = openDatabase(databasePath);
  assert.deepEqual(cola(new SqliteEventStore(db)), ["usr_mock_primero", "usr_mock_rezagado"]);
  assert.equal(resultado.turno, 2);
  db.close();
});
