import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import { SqliteNotificacionStore } from "../db/sqlite-notificacion-store.ts";
import { fechaIsoConOffset } from "../domain/fecha.ts";
import type { Evento, Reserva } from "../domain/modelo.ts";
import { construirRecordatorio } from "../domain/recordatorios.ts";
import { crearCicloRecordatorios } from "../jobs/programador-recordatorios.ts";
import { manejarReservas } from "./reservas.ts";

type Entorno = {
  db: DatabaseSync;
  eventos: SqliteEventStore;
  notificaciones: SqliteNotificacionStore;
  ciclo: (ahora: Date) => void;
};

function entorno(): Entorno {
  const db = openDatabase(":memory:");
  migrate(db);
  const eventos = new SqliteEventStore(db);
  const notificaciones = new SqliteNotificacionStore(db);
  return { db, eventos, notificaciones, ciclo: crearCicloRecordatorios(eventos, notificaciones) };
}

function evento(id: string, cambios: Partial<Evento> = {}): Evento {
  return {
    id,
    titulo: "Running por Casa de Campo",
    deporte: "running",
    nivel: "intermedio",
    descripcion: "Salida grupal",
    inicio: "2026-12-01T10:00:00+01:00",
    fin: "2026-12-01T11:00:00+01:00",
    lugar: {
      nombre: "Casa de Campo",
      puntoEncuentro: "Puerta del Ángel",
      municipio: "Madrid",
      direccion: "Paseo de la Puerta del Ángel",
      lat: 40.41,
      lng: -3.73,
    },
    aforoMaximo: 10,
    plazasDisponibles: 10,
    material: ["zapatillas", "agua"],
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

type FilaNotificacion = {
  id: string;
  tipo: string;
  usuario_id: string;
  evento_id: string;
  reserva_id: string;
  titulo: string;
  mensaje: string;
  inicio: string;
  punto_encuentro: string;
  lugar: string;
  material: string;
};

function filas(db: DatabaseSync): FilaNotificacion[] {
  return db
    .prepare(
      `SELECT id, tipo, usuario_id, evento_id, reserva_id, titulo, mensaje, inicio, punto_encuentro, lugar, material
       FROM notificaciones ORDER BY reserva_id`,
    )
    .all() as unknown as FilaNotificacion[];
}

// 30/11 a las 12:00 de Madrid: el evento del 1/12 a las 10:00 está a menos de 24 h.
const AHORA = new Date("2026-11-30T12:00:00+01:00");

test("HU-18: el ciclo guarda un recordatorio_24h por reserva confirmada con hora de Madrid, punto de encuentro, lugar y material", () => {
  const { db, eventos, ciclo } = entorno();
  eventos.guardarEvento(evento("evt_manana"));
  eventos.guardarReserva(reserva("ins_a", "evt_manana", "usr_mock_010"));
  eventos.guardarReserva(reserva("ins_b", "evt_manana", "usr_mock_011"));
  eventos.guardarReserva(reserva("ins_espera", "evt_manana", "usr_mock_012", "en_espera"));
  eventos.guardarReserva(reserva("ins_cancelada", "evt_manana", "usr_mock_013", "cancelada"));

  ciclo(AHORA);

  const guardadas = filas(db);
  assert.deepEqual(
    guardadas.map((f) => [f.reserva_id, f.usuario_id]),
    [
      ["ins_a", "usr_mock_010"],
      ["ins_b", "usr_mock_011"],
    ],
  );
  const fila = guardadas[0];
  assert.match(fila.id, /^ntf_[0-9a-f]{16}$/);
  assert.equal(fila.tipo, "recordatorio_24h");
  assert.equal(fila.evento_id, "evt_manana");
  assert.equal(fila.titulo, "Recordatorio: Running por Casa de Campo");
  assert.equal(fila.inicio, "2026-12-01T10:00:00+01:00");
  assert.equal(fila.punto_encuentro, "Puerta del Ángel");
  assert.equal(fila.lugar, "Casa de Campo");
  assert.deepEqual(JSON.parse(fila.material), ["zapatillas", "agua"]);
  assert.equal(
    fila.mensaje,
    "«Running por Casa de Campo» empieza el 01/12 a las 10:00. Punto de encuentro: Puerta del Ángel (Casa de Campo). Material: zapatillas, agua.",
  );
});

test("HU-18: sin material, el texto dice «No hace falta material específico»", () => {
  const { db, eventos, ciclo } = entorno();
  eventos.guardarEvento(evento("evt_sin_material", { material: [] }));
  eventos.guardarReserva(reserva("ins_a", "evt_sin_material", "usr_mock_010"));

  ciclo(AHORA);

  const [fila] = filas(db);
  assert.deepEqual(JSON.parse(fila.material), []);
  assert.equal(
    fila.mensaje,
    "«Running por Casa de Campo» empieza el 01/12 a las 10:00. Punto de encuentro: Puerta del Ángel (Casa de Campo). No hace falta material específico.",
  );
});

test("HU-18: la hora del aviso es la de Madrid aunque el inicio venga con otro offset", () => {
  // 09:30 UTC del 15/07 son las 11:30 en Madrid (horario de verano).
  const aviso = construirRecordatorio(
    evento("evt_verano", { inicio: "2027-07-15T09:30:00Z" }),
    reserva("ins_v", "evt_verano", "usr_mock_010"),
    AHORA,
  );
  assert.match(aviso.mensaje, /empieza el 15\/07 a las 11:30\./);
});

test("HU-18: dos ciclos seguidos no crean un segundo recordatorio, y un aviso repetido no se inserta", () => {
  const { db, eventos, notificaciones, ciclo } = entorno();
  const e = evento("evt_manana");
  eventos.guardarEvento(e);
  const r = reserva("ins_a", "evt_manana", "usr_mock_010");
  eventos.guardarReserva(r);

  ciclo(AHORA);
  ciclo(new Date(AHORA.getTime() + 60_000));
  assert.equal(filas(db).length, 1);

  // Aunque otro proceso no vea el aviso ya creado y lo intente de nuevo, la tabla lo impide.
  const insertadas = notificaciones.registrar([construirRecordatorio(e, r, AHORA)]);
  assert.equal(insertadas, 0);
  assert.equal(filas(db).length, 1);

  // Una reserva nueva en el mismo evento sí recibe su aviso en el ciclo siguiente.
  eventos.guardarReserva(reserva("ins_b", "evt_manana", "usr_mock_011"));
  ciclo(new Date(AHORA.getTime() + 120_000));
  assert.deepEqual(
    filas(db).map((f) => f.reserva_id),
    ["ins_a", "ins_b"],
  );
});

test("HU-18: si un aviso del lote es inválido, la transacción no guarda ninguno", () => {
  const { db, eventos, notificaciones } = entorno();
  const e = evento("evt_manana");
  eventos.guardarEvento(e);
  const valido = construirRecordatorio(e, reserva("ins_a", "evt_manana", "usr_mock_010"), AHORA);
  eventos.guardarReserva(reserva("ins_a", "evt_manana", "usr_mock_010"));
  // La reserva no existe: la clave foránea rompe la segunda inserción.
  const huerfano = construirRecordatorio(e, reserva("ins_fantasma", "evt_manana", "usr_mock_011"), AHORA);

  assert.throws(() => notificaciones.registrar([valido, huerfano]), /FOREIGN KEY constraint failed/);
  assert.equal(filas(db).length, 0);
});

async function conServidor(
  { eventos, notificaciones }: Entorno,
  fn: (base: string) => Promise<void>,
): Promise<void> {
  const server: Server = createServer((req, res) => {
    manejarReservas(eventos, req, res, undefined, notificaciones);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("HU-18: GET /api/v1/me/notifications devuelve los avisos del usuario de eventos no empezados, por inicio", async () => {
  const ent = entorno();
  const { eventos, ciclo } = ent;
  const ahora = new Date();
  const enHoras = (horas: number) => fechaIsoConOffset(new Date(ahora.getTime() + horas * 3_600_000));

  // Evento ya pasado: su aviso se generó en su día y ya no debe salir.
  eventos.guardarEvento(evento("evt_pasado", { inicio: "2026-01-10T10:00:00+01:00", fin: "2026-01-10T11:00:00+01:00" }));
  eventos.guardarReserva(reserva("ins_pasado", "evt_pasado", "usr_mock_010"));
  ciclo(new Date("2026-01-09T12:00:00+01:00"));

  eventos.guardarEvento(evento("evt_tarde", { titulo: "Yoga de tarde", inicio: enHoras(8), fin: enHoras(9) }));
  eventos.guardarEvento(evento("evt_pronto", { titulo: "Pádel temprano", inicio: enHoras(2), fin: enHoras(3) }));
  // Las reservas se hacen por el camino público, que confirma si queda plaza.
  assert.equal(eventos.reservar("evt_tarde", "usr_mock_010").reserva.estado, "confirmada");
  assert.equal(eventos.reservar("evt_pronto", "usr_mock_010").reserva.estado, "confirmada");
  assert.equal(eventos.reservar("evt_pronto", "usr_mock_011").reserva.estado, "confirmada");
  ciclo(ahora);
  assert.equal(filas(ent.db).length, 4);

  await conServidor(ent, async (base) => {
    const res = await fetch(`${base}/api/v1/me/notifications`, { headers: { "X-User-Id": "usr_mock_010" } });
    assert.equal(res.status, 200);
    const cuerpo = (await res.json()) as { notificaciones: Record<string, unknown>[] };
    assert.deepEqual(
      cuerpo.notificaciones.map((n) => [n.eventoId, n.usuarioId, n.titulo]),
      [
        ["evt_pronto", "usr_mock_010", "Recordatorio: Pádel temprano"],
        ["evt_tarde", "usr_mock_010", "Recordatorio: Yoga de tarde"],
      ],
    );
    const primera = cuerpo.notificaciones[0];
    assert.equal(primera.tipo, "recordatorio_24h");
    assert.match(String(primera.id), /^ntf_/);
    assert.match(String(primera.reservaId), /^ins_/);
    assert.equal(primera.puntoEncuentro, "Puerta del Ángel");
    assert.equal(primera.lugar, "Casa de Campo");
    assert.deepEqual(primera.material, ["zapatillas", "agua"]);
    assert.equal(primera.inicio, enHoras(2));
    assert.match(String(primera.mensaje), /^«Pádel temprano» empieza el \d{2}\/\d{2} a las \d{2}:\d{2}\. /);
    assert.equal(typeof primera.creadaEn, "string");

    const directa = await fetch(`${base}/me/notifications`, { headers: { "X-User-Id": "usr_mock_011" } });
    assert.equal(directa.status, 200);
    const otro = (await directa.json()) as { notificaciones: { eventoId: string }[] };
    assert.deepEqual(
      otro.notificaciones.map((n) => n.eventoId),
      ["evt_pronto"],
    );

    const sinAvisos = await fetch(`${base}/api/v1/me/notifications`, { headers: { "X-User-Id": "usr_sin_avisos" } });
    assert.equal(sinAvisos.status, 200);
    assert.deepEqual(await sinAvisos.json(), { notificaciones: [] });
  });
});

test("HU-18: GET /api/v1/me/notifications sin X-User-Id responde 400 con mensaje, como /me/events", async () => {
  const ent = entorno();
  await conServidor(ent, async (base) => {
    const res = await fetch(`${base}/api/v1/me/notifications`);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { mensaje: "Falta la cabecera X-User-Id" });

    const eventosUsuario = await fetch(`${base}/api/v1/me/events`);
    assert.equal(eventosUsuario.status, 400);

    const vacia = await fetch(`${base}/api/v1/me/notifications`, { headers: { "X-User-Id": "   " } });
    assert.equal(vacia.status, 400);
  });
});

test("HU-18: GET /api/v1/me/notifications aplica CORS a los orígenes locales y rechaza otros métodos", async () => {
  const ent = entorno();
  await conServidor(ent, async (base) => {
    const preflight = await fetch(`${base}/api/v1/me/notifications`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "http://localhost:5173");
    assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /X-User-Id/);

    const post = await fetch(`${base}/api/v1/me/notifications`, {
      method: "POST",
      headers: { "X-User-Id": "usr_mock_010" },
    });
    assert.equal(post.status, 405);
  });
});
