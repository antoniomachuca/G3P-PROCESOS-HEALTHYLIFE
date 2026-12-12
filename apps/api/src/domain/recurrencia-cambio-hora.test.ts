import assert from "node:assert/strict";
import { test } from "node:test";
import type { Evento } from "./modelo.ts";
import {
  construirSesionesRecurrentes,
  generarSesionesSemanales,
  type EventoBaseRecurrente,
} from "./recurrencia.ts";

// HU-10 / G3P-21 (G3P-117 / HU10-ST4): eventos recurrentes a través del cambio de hora de Madrid.
// 2027: la hora de verano empieza el domingo 28 de marzo (02:00 → 03:00)
//       y acaba el domingo 31 de octubre (03:00 → 02:00).

const HORA = 3_600_000;

function horaDeMadrid(iso: string): string {
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

function eventoBase(cambios: Partial<EventoBaseRecurrente> = {}): EventoBaseRecurrente {
  return {
    titulo: "Entrenamiento de running",
    deporte: "running",
    nivel: "intermedio",
    descripcion: "Series en pista",
    inicio: "2026-10-19T19:00:00+02:00",
    fin: "2026-10-19T20:00:00+02:00",
    lugar: {
      nombre: "Pista de atletismo",
      puntoEncuentro: "Gradas",
      municipio: "Fuenlabrada",
      direccion: "Campus de Fuenlabrada",
      lat: 40.2849,
      lng: -3.8188,
    },
    aforoMaximo: 12,
    aforoMinimo: null,
    fechaLimiteInscripcion: null,
    estado: "abierta",
    plazasDisponibles: 12,
    material: [],
    organizadorId: "usr_mock_010",
    communityGroupId: null,
    routineId: null,
    ...cambios,
  } as EventoBaseRecurrente;
}

function construir(base: EventoBaseRecurrente, dias: string[], semanas: number): Evento[] {
  let n = 0;
  return construirSesionesRecurrentes(base, { dias, semanas }, () => `evt_${++n}`);
}

test("G3P-117: durante un año entero todas las sesiones empiezan a las 19:00 de Madrid y duran 1 hora", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2027-01-05T19:00:00+01:00", fin: "2027-01-05T20:00:00+01:00" },
    { dias: ["martes", "domingo"], semanas: 52 },
  );

  assert.equal(sesiones.length, 104);
  for (const sesion of sesiones) {
    assert.equal(horaDeMadrid(sesion.inicio), "19:00", sesion.inicio);
    assert.equal(Date.parse(sesion.fin) - Date.parse(sesion.inicio), HORA, sesion.inicio);
  }
  // Las dos sesiones que rodean cada cambio llevan el offset de su fecha.
  const offsets = (desde: string, hasta: string) =>
    sesiones.filter((s) => s.inicio >= desde && s.inicio < hasta).map((s) => s.inicio.slice(-6));
  assert.deepEqual(offsets("2027-03-23", "2027-03-29"), ["+01:00", "+02:00"]);
  assert.deepEqual(offsets("2027-10-26", "2027-11-01"), ["+02:00", "+01:00"]);
  // Cronológicas y sin repetidos.
  const instantes = sesiones.map((s) => Date.parse(s.inicio));
  assert.deepEqual(instantes, [...instantes].sort((a, b) => a - b));
  assert.equal(new Set(instantes).size, instantes.length);
});

test("G3P-117: si la hora de inicio no existe (02:30 del 28 de marzo), la sesión empieza a las 03:30 y dura lo mismo", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2027-03-21T02:30:00+01:00", fin: "2027-03-21T03:30:00+01:00" },
    { dias: ["domingo"], semanas: 3 },
  );

  assert.deepEqual(sesiones, [
    { inicio: "2027-03-21T02:30:00+01:00", fin: "2027-03-21T03:30:00+01:00" },
    { inicio: "2027-03-28T03:30:00+02:00", fin: "2027-03-28T04:30:00+02:00" },
    { inicio: "2027-04-04T02:30:00+02:00", fin: "2027-04-04T03:30:00+02:00" },
  ]);
});

test("G3P-117: si solo el fin cae en la hora que no existe, el fin pasa a las 03:30 y el inicio no cambia", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2027-03-21T01:30:00+01:00", fin: "2027-03-21T02:30:00+01:00" },
    { dias: ["domingo"], semanas: 2 },
  );

  assert.deepEqual(sesiones[1], { inicio: "2027-03-28T01:30:00+01:00", fin: "2027-03-28T03:30:00+02:00" });
  // Sigue durando 1 hora real.
  assert.equal(Date.parse(sesiones[1].fin) - Date.parse(sesiones[1].inicio), HORA);
});

test("G3P-117: si la hora se repite (02:30 del 31 de octubre), se toma la segunda y la sesión dura 1 hora", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2027-10-24T02:30:00+02:00", fin: "2027-10-24T03:30:00+02:00" },
    { dias: ["domingo"], semanas: 2 },
  );

  assert.deepEqual(sesiones[1], { inicio: "2027-10-31T02:30:00+01:00", fin: "2027-10-31T03:30:00+01:00" });
  assert.equal(Date.parse(sesiones[1].fin) - Date.parse(sesiones[1].inicio), HORA);
});

test("G3P-117: ninguna sesión acaba antes de empezar en las semanas de cambio de hora, a cualquier hora del día", () => {
  for (let minutos = 0; minutos < 24 * 60; minutos += 15) {
    const hh = String(Math.floor(minutos / 60)).padStart(2, "0");
    const mm = String(minutos % 60).padStart(2, "0");
    for (const [dia, offset] of [["2027-03-21", "+01:00"], ["2027-10-24", "+02:00"]]) {
      const inicioMs = Date.parse(`${dia}T${hh}:${mm}:00${offset}`);
      const sesiones = generarSesionesSemanales(
        { inicio: `${dia}T${hh}:${mm}:00${offset}`, fin: new Date(inicioMs + 45 * 60_000).toISOString() },
        { dias: ["domingo"], semanas: 2 },
      );
      for (const sesion of sesiones) {
        assert.ok(Date.parse(sesion.fin) > Date.parse(sesion.inicio), `${sesion.inicio} → ${sesion.fin}`);
      }
    }
  }
});

test("G3P-117: un límite «2 días antes a las 19:00» sigue a las 19:00 tras el cambio de hora de octubre", () => {
  // 2026: la hora de verano acaba el domingo 25 de octubre.
  const sesiones = construir(
    eventoBase({ fechaLimiteInscripcion: "2026-10-17T19:00:00+02:00" }),
    ["lunes"],
    2,
  );

  assert.deepEqual(
    sesiones.map((s) => [s.inicio, s.fechaLimiteInscripcion]),
    [
      ["2026-10-19T19:00:00+02:00", "2026-10-17T19:00:00+02:00"],
      ["2026-10-26T19:00:00+01:00", "2026-10-24T19:00:00+02:00"],
    ],
  );
});

test("G3P-117: un límite «2 horas antes» sigue a las 17:00 tras el cambio de hora de marzo", () => {
  const sesiones = construir(
    eventoBase({
      inicio: "2027-03-23T19:00:00+01:00",
      fin: "2027-03-23T20:00:00+01:00",
      fechaLimiteInscripcion: "2027-03-23T17:00:00+01:00",
    }),
    ["martes"],
    2,
  );

  assert.deepEqual(
    sesiones.map((s) => s.fechaLimiteInscripcion),
    ["2027-03-23T17:00:00+01:00", "2027-03-30T17:00:00+02:00"],
  );
});

test("G3P-117: el límite queda siempre antes del inicio aunque caiga en la hora que no existe", () => {
  // Inicio 03:00 (existe) y límite 02:30 (no existe el 28 de marzo): el límite conserva la media hora de antelación.
  const sesiones = construir(
    eventoBase({
      inicio: "2027-03-21T03:00:00+01:00",
      fin: "2027-03-21T04:00:00+01:00",
      fechaLimiteInscripcion: "2027-03-21T02:30:00+01:00",
    }),
    ["domingo"],
    2,
  );

  assert.equal(sesiones[1].inicio, "2027-03-28T03:00:00+02:00");
  assert.equal(sesiones[1].fechaLimiteInscripcion, "2027-03-28T01:30:00+01:00");
  for (const sesion of sesiones) {
    assert.ok(Date.parse(sesion.fechaLimiteInscripcion!) < Date.parse(sesion.inicio), sesion.inicio);
  }
});

test("G3P-117: las sesiones y sus límites no dependen de la zona horaria del servidor", () => {
  const zonaOriginal = process.env.TZ;
  const base = eventoBase({ fechaLimiteInscripcion: "2026-10-17T19:00:00+02:00" });
  try {
    const salidas = ["UTC", "Europe/Madrid", "America/New_York", "Australia/Sydney"].map((zona) => {
      process.env.TZ = zona;
      return construir(base, ["lunes", "jueves"], 3).map((s) => [s.inicio, s.fin, s.fechaLimiteInscripcion]);
    });
    for (const salida of salidas.slice(1)) {
      assert.deepEqual(salida, salidas[0]);
    }
  } finally {
    if (zonaOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = zonaOriginal;
  }
});

test("G3P-117: cada sesión copia los datos base con su propio id y todas sus plazas libres", () => {
  const sesiones = construir(eventoBase({ material: ["Zapatillas"] }), ["lunes"], 2);
  assert.deepEqual(
    sesiones.map((s) => s.id),
    ["evt_1", "evt_2"],
  );
  for (const sesion of sesiones) {
    assert.equal(sesion.aforoMaximo, 12);
    assert.equal(sesion.plazasDisponibles, 12);
    assert.deepEqual(sesion.material, ["Zapatillas"]);
  }
});
