import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import type { CatalogoEventos, Evento, Reserva } from "./modelo.ts";
import { estaEnVentanaDeRecordatorio, seleccionarReservasPendientes } from "./recordatorios.ts";

const semilla = JSON.parse(
  readFileSync(new URL("../../../../data/eventos.json", import.meta.url), "utf8"),
) as CatalogoEventos;

// El evento de prueba empieza el 1/12 a las 10:00 de Madrid.
const INICIO = "2026-12-01T10:00:00+01:00";
const FIN = "2026-12-01T11:00:00+01:00";

function evento(id: string, cambios: Partial<Evento> = {}): Evento {
  // Sin la fecha límite de la semilla (HU-11): si no, el almacén cerraría las reservas del test.
  const { fechaLimiteInscripcion: _sinLimite, ...base } = semilla.eventos[0];
  return { ...base, id, inicio: INICIO, fin: FIN, estado: "abierta", ...cambios };
}

function reserva(id: string, eventoId: string, estado: Reserva["estado"] = "confirmada"): Reserva {
  return { id, eventoId, usuarioId: `usr_${id}`, estado, creadaEn: "2026-11-20T09:00:00+01:00" };
}

function pares(resultado: { evento: Evento; reserva: Reserva }[]): [string, string][] {
  return resultado.map(({ evento, reserva }) => [evento.id, reserva.id]);
}

test("HU-18: un evento abierta que empieza dentro de 24 h o menos está en la ventana", () => {
  const e = evento("evt_v");
  assert.equal(estaEnVentanaDeRecordatorio(e, new Date("2026-11-30T10:00:00+01:00")), true);
  assert.equal(estaEnVentanaDeRecordatorio(e, new Date("2026-12-01T09:59:59+01:00")), true);
});

test("HU-18: con más de 24 h, o con el evento ya empezado, no está en la ventana", () => {
  const e = evento("evt_v");
  assert.equal(estaEnVentanaDeRecordatorio(e, new Date("2026-11-30T09:59:59+01:00")), false);
  assert.equal(estaEnVentanaDeRecordatorio(e, new Date("2026-12-01T10:00:00+01:00")), false);
  assert.equal(estaEnVentanaDeRecordatorio(e, new Date("2026-12-01T10:30:00+01:00")), false);
});

test("HU-18: un evento cancelada o finalizada, o con inicio ilegible, no está en la ventana", () => {
  const ahora = new Date("2026-11-30T12:00:00+01:00");
  assert.equal(estaEnVentanaDeRecordatorio(evento("evt_c", { estado: "cancelada" }), ahora), false);
  assert.equal(estaEnVentanaDeRecordatorio(evento("evt_f", { estado: "finalizada" }), ahora), false);
  assert.equal(estaEnVentanaDeRecordatorio(evento("evt_x", { inicio: "mañana" }), ahora), false);
});

test("HU-18: devuelve un par evento/reserva por cada reserva confirmada de eventos en la ventana", () => {
  const ahora = new Date("2026-11-30T12:00:00+01:00");
  const enVentana = evento("evt_manana");
  const lejano = evento("evt_lejano", { inicio: "2026-12-05T10:00:00+01:00", fin: "2026-12-05T11:00:00+01:00" });
  const empezado = evento("evt_empezado", { inicio: "2026-11-30T11:00:00+01:00", fin: "2026-11-30T13:00:00+01:00" });
  const cancelado = evento("evt_cancelado", { estado: "cancelada" });
  const finalizado = evento("evt_finalizado", { estado: "finalizada" });

  const reservas: Record<string, Reserva[]> = {
    evt_manana: [
      reserva("ins_ok_1", "evt_manana"),
      reserva("ins_espera", "evt_manana", "en_espera"),
      reserva("ins_cancelada", "evt_manana", "cancelada"),
      reserva("ins_asistida", "evt_manana", "asistida"),
      reserva("ins_no_presentado", "evt_manana", "no_presentado"),
      reserva("ins_ok_2", "evt_manana"),
    ],
    evt_lejano: [reserva("ins_lejano", "evt_lejano")],
    evt_empezado: [reserva("ins_empezado", "evt_empezado")],
    evt_cancelado: [reserva("ins_ev_cancelado", "evt_cancelado")],
    evt_finalizado: [reserva("ins_ev_finalizado", "evt_finalizado")],
  };

  const resultado = seleccionarReservasPendientes(
    [enVentana, lejano, empezado, cancelado, finalizado],
    (eventoId) => reservas[eventoId] ?? [],
    ahora,
  );

  assert.deepEqual(pares(resultado), [
    ["evt_manana", "ins_ok_1"],
    ["evt_manana", "ins_ok_2"],
  ]);
  assert.equal(resultado[0].evento, enVentana);
  assert.equal(resultado[0].reserva.usuarioId, "usr_ins_ok_1");
});

test("HU-18: salta las reservas que ya tienen su recordatorio", () => {
  const ahora = new Date("2026-11-30T12:00:00+01:00");
  const e = evento("evt_manana");
  const lista = [reserva("ins_a", e.id), reserva("ins_b", e.id)];
  const resultado = seleccionarReservasPendientes([e], () => lista, ahora, new Set(["ins_a"]));
  assert.deepEqual(pares(resultado), [["evt_manana", "ins_b"]]);
});

test("HU-18: sin eventos en la ventana devuelve una lista vacía", () => {
  const ahora = new Date("2026-11-20T12:00:00+01:00");
  assert.deepEqual(seleccionarReservasPendientes([evento("evt_manana")], () => [reserva("ins_a", "evt_manana")], ahora), []);
});

test("HU-18: con SQLite real, las reservas confirmadas del almacén salen como pendientes", (t) => {
  // reservar() compara con el reloj del proceso: se fija para que el test no caduque.
  const ahora = new Date("2026-11-30T18:00:00+01:00");
  t.mock.timers.enable({ apis: ["Date"], now: ahora });
  const db = openDatabase(":memory:");
  migrate(db);
  const store = new SqliteEventStore(db);
  const manana = evento("evt_sqlite_manana", { aforoMaximo: 5, plazasDisponibles: 5 });
  const lejano = evento("evt_sqlite_lejano", {
    inicio: "2026-12-10T10:00:00+01:00",
    fin: "2026-12-10T11:00:00+01:00",
    aforoMaximo: 5,
    plazasDisponibles: 5,
  });
  store.guardarEvento(manana);
  store.guardarEvento(lejano);

  const ana = store.reservar(manana.id, "usr_mock_ana").reserva;
  const luis = store.reservar(manana.id, "usr_mock_luis").reserva;
  store.reservar(lejano.id, "usr_mock_ana");
  store.cancelarReserva(manana.id, "usr_mock_luis");
  const eva = store.reservar(manana.id, "usr_mock_eva").reserva;

  const resultado = seleccionarReservasPendientes(
    store.listarEventos(),
    (eventoId) => store.listarReservas(eventoId),
    ahora,
  );

  assert.deepEqual(
    resultado.map(({ evento, reserva }) => [evento.id, reserva.id, reserva.usuarioId]).sort(),
    [
      [manana.id, ana.id, "usr_mock_ana"],
      [manana.id, eva.id, "usr_mock_eva"],
    ].sort(),
  );
  assert.ok(!resultado.some(({ reserva }) => reserva.id === luis.id));
  db.close();
});
