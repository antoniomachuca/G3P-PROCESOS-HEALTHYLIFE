import assert from "node:assert/strict";
import { test } from "node:test";
import { migrate, openDatabase } from "../db/migrate.ts";
import { SqliteEventStore } from "../db/sqlite-event-store.ts";
import type { Evento } from "./modelo.ts";
import {
  MENSAJE_SOLAPAMIENTO,
  buscarSolapamientoConfirmado,
  seSolapanHorarios,
} from "./solapamiento.ts";

// HU-16 / G3P-27 (G3P-105 / HU16-ST1): detección de solapamiento horario con reservas confirmadas.

function crearAlmacen(): SqliteEventStore {
  const db = openDatabase(":memory:");
  migrate(db);
  return new SqliteEventStore(db);
}

function crearEvento(
  id: string,
  inicio: string,
  fin: string,
  cambios: Partial<Evento> = {},
): Evento {
  return {
    id,
    titulo: `Actividad ${id}`,
    deporte: "padel",
    nivel: "intermedio",
    descripcion: "Sesión de prueba para solapamiento horario",
    inicio,
    fin,
    lugar: {
      nombre: "Pistas centrales",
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

test("G3P-105: detecta el caso del criterio de aceptación (viernes 18:00-19:30 frente a viernes 18:30-20:00)", () => {
  const confirmado = { inicio: "2026-12-11T18:00:00+01:00", fin: "2026-12-11T19:30:00+01:00" };
  const nuevo = { inicio: "2026-12-11T18:30:00+01:00", fin: "2026-12-11T20:00:00+01:00" };

  assert.equal(seSolapanHorarios(confirmado, nuevo), true);
  assert.equal(MENSAJE_SOLAPAMIENTO, "Ya tienes una actividad reservada en este intervalo");
});

test("G3P-105: detecta solapamiento parcial al inicio, contención interna, envoltura y tramo idéntico", () => {
  const base = { inicio: "2026-12-11T18:00:00+01:00", fin: "2026-12-11T19:30:00+01:00" };

  // Solapa por la izquierda (17:00 - 18:30)
  assert.equal(
    seSolapanHorarios(base, { inicio: "2026-12-11T17:00:00+01:00", fin: "2026-12-11T18:30:00+01:00" }),
    true,
  );
  // Contenido dentro del tramo (18:15 - 19:00)
  assert.equal(
    seSolapanHorarios(base, { inicio: "2026-12-11T18:15:00+01:00", fin: "2026-12-11T19:00:00+01:00" }),
    true,
  );
  // Envuelve completamente el tramo (17:00 - 20:00)
  assert.equal(
    seSolapanHorarios(base, { inicio: "2026-12-11T17:00:00+01:00", fin: "2026-12-11T20:00:00+01:00" }),
    true,
  );
  // Exactamente el mismo intervalo
  assert.equal(seSolapanHorarios(base, { ...base }), true);
});

test("G3P-105: actividades consecutivas (19:30 justo al acabar) o en distinto día NO se solapan", () => {
  const base = { inicio: "2026-12-11T18:00:00+01:00", fin: "2026-12-11T19:30:00+01:00" };

  // Empieza justo cuando termina la anterior
  assert.equal(
    seSolapanHorarios(base, { inicio: "2026-12-11T19:30:00+01:00", fin: "2026-12-11T21:00:00+01:00" }),
    false,
  );
  // Termina justo cuando empieza la anterior
  assert.equal(
    seSolapanHorarios(base, { inicio: "2026-12-11T16:30:00+01:00", fin: "2026-12-11T18:00:00+01:00" }),
    false,
  );
  // Mismo tramo horario pero otro día
  assert.equal(
    seSolapanHorarios(base, { inicio: "2026-12-12T18:30:00+01:00", fin: "2026-12-12T20:00:00+01:00" }),
    false,
  );
});

test("G3P-105: compara correctamente intervalos con distinta zona horaria (+01:00 frente a UTC)", () => {
  // 18:00-19:30+01:00 equivale a 17:00-18:30Z
  const madrid = { inicio: "2026-12-11T18:00:00+01:00", fin: "2026-12-11T19:30:00+01:00" };
  const utcSolapa = { inicio: "2026-12-11T17:30:00Z", fin: "2026-12-11T19:00:00Z" };
  const utcConsecutivo = { inicio: "2026-12-11T18:30:00Z", fin: "2026-12-11T19:30:00Z" };

  assert.equal(seSolapanHorarios(madrid, utcSolapa), true);
  assert.equal(seSolapanHorarios(madrid, utcConsecutivo), false);
});

test("G3P-105: buscarSolapamientoConfirmado ignora el mismo evento y eventos cancelados o finalizados", () => {
  const objetivo = crearEvento("evt_nuevo", "2026-12-11T18:30:00+01:00", "2026-12-11T20:00:00+01:00");
  const mismoId = crearEvento("evt_nuevo", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  const cancelado = crearEvento("evt_cancel", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00", {
    estado: "cancelada",
  });
  const finalizado = crearEvento("evt_fin", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00", {
    estado: "finalizada",
  });

  assert.equal(buscarSolapamientoConfirmado(objetivo, [mismoId, cancelado, finalizado]), undefined);

  const activo = crearEvento("evt_activo", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  assert.equal(buscarSolapamientoConfirmado(objetivo, [cancelado, activo])?.id, "evt_activo");
});

test("G3P-105: SqliteEventStore detecta solapamiento solo con reservas confirmadas del propio usuario", () => {
  const store = crearAlmacen();
  const ahora = new Date("2026-12-01T10:00:00+01:00");

  const padelViernes = crearEvento("evt_viernes_padel", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  const futbolSolapa = crearEvento("evt_viernes_futbol", "2026-12-11T18:30:00+01:00", "2026-12-11T20:00:00+01:00");
  const yogaConsecutivo = crearEvento("evt_viernes_yoga", "2026-12-11T19:30:00+01:00", "2026-12-11T20:30:00+01:00");
  const eventoLleno = crearEvento("evt_lleno_espera", "2026-12-11T18:15:00+01:00", "2026-12-11T19:15:00+01:00", {
    aforoMaximo: 1,
    plazasDisponibles: 0,
  });

  store.guardarEvento(padelViernes);
  store.guardarEvento(futbolSolapa);
  store.guardarEvento(yogaConsecutivo);
  store.guardarEvento(eventoLleno);

  // usr_1 tiene plaza confirmada en pádel (18:00-19:30)
  assert.equal(store.reservar(padelViernes.id, "usr_1", ahora).reserva.estado, "confirmada");

  // Detecta el conflicto al comprobar fútbol (18:30-20:00)
  const conflicto = store.buscarSolapamientoConfirmado(futbolSolapa.id, "usr_1");
  assert.equal(conflicto?.id, padelViernes.id);

  // No hay conflicto con yoga consecutivo (19:30-20:30) ni para otro usuario sin reservas
  assert.equal(store.buscarSolapamientoConfirmado(yogaConsecutivo.id, "usr_1"), undefined);
  assert.equal(store.buscarSolapamientoConfirmado(futbolSolapa.id, "usr_otro"), undefined);

  // Una reserva solo en lista de espera (no confirmada) NO cuenta como solapamiento confirmado
  assert.equal(store.reservar(eventoLleno.id, "usr_espera", ahora).reserva.estado, "en_espera");
  assert.equal(store.buscarSolapamientoConfirmado(futbolSolapa.id, "usr_espera"), undefined);

  // Si usr_1 cancela su reserva de pádel, deja de haber solapamiento con fútbol
  assert.equal(store.cancelarReserva(padelViernes.id, "usr_1", ahora).reserva.estado, "cancelada");
  assert.equal(store.buscarSolapamientoConfirmado(futbolSolapa.id, "usr_1"), undefined);
});

// HU-16 / G3P-27 (G3P-107 / HU16-ST3): casos límite, simetría, medianoche y estados de evento.

test("G3P-107: fronteras al segundo, medianoche, simetría e intervalos inválidos en seSolapanHorarios", () => {
  const base = { inicio: "2026-12-11T18:00:00+01:00", fin: "2026-12-11T19:30:00+01:00" };

  // Solapamiento de 1 segundo al final y al principio
  const solapaUnSegundoAlFinal = { inicio: "2026-12-11T19:29:59+01:00", fin: "2026-12-11T20:30:00+01:00" };
  const solapaUnSegundoAlInicio = { inicio: "2026-12-11T17:00:00+01:00", fin: "2026-12-11T18:00:01+01:00" };
  assert.equal(seSolapanHorarios(base, solapaUnSegundoAlFinal), true);
  assert.equal(seSolapanHorarios(solapaUnSegundoAlFinal, base), true);
  assert.equal(seSolapanHorarios(base, solapaUnSegundoAlInicio), true);
  assert.equal(seSolapanHorarios(solapaUnSegundoAlInicio, base), true);

  // Actividad que cruza la medianoche (23:00 del viernes a 01:00 del sábado)
  const nocturna = { inicio: "2026-12-11T23:00:00+01:00", fin: "2026-12-12T01:00:00+01:00" };
  const madrugadaSolapa = { inicio: "2026-12-12T00:30:00+01:00", fin: "2026-12-12T02:00:00+01:00" };
  const madrugadaConsecutiva = { inicio: "2026-12-12T01:00:00+01:00", fin: "2026-12-12T02:00:00+01:00" };
  assert.equal(seSolapanHorarios(nocturna, madrugadaSolapa), true);
  assert.equal(seSolapanHorarios(madrugadaSolapa, nocturna), true);
  assert.equal(seSolapanHorarios(nocturna, madrugadaConsecutiva), false);
  assert.equal(seSolapanHorarios(madrugadaConsecutiva, nocturna), false);

  // Intervalos degenerados o fechas no parseables devuelven false sin lanzar error
  assert.equal(
    seSolapanHorarios(base, { inicio: "2026-12-11T18:30:00+01:00", fin: "2026-12-11T18:30:00+01:00" }),
    false,
  );
  assert.equal(
    seSolapanHorarios(base, { inicio: "2026-12-11T19:00:00+01:00", fin: "2026-12-11T18:30:00+01:00" }),
    false,
  );
  assert.equal(
    seSolapanHorarios(base, { inicio: "fecha-invalida", fin: "2026-12-11T20:00:00+01:00" }),
    false,
  );
});

test("G3P-107: buscarSolapamientoConfirmado devuelve undefined con usuario vacío o evento inexistente", () => {
  const store = crearAlmacen();
  const evento = crearEvento("evt_unico", "2026-12-11T18:00:00+01:00", "2026-12-11T19:30:00+01:00");
  store.guardarEvento(evento);

  assert.equal(store.buscarSolapamientoConfirmado(evento.id, "   "), undefined);
  assert.equal(store.buscarSolapamientoConfirmado("evt_no_existe", "usr_1"), undefined);
});
