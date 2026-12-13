import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SEMANAS_RECURRENCIA, generarSesionesSemanales } from "./recurrencia.ts";

// HU-10 / G3P-21 (G3P-114 / HU10-ST1): fechas de las sesiones de un evento recurrente semanal.

test("G3P-114: «martes por 4 semanas» genera 4 sesiones, una cada martes, con la misma hora", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2026-12-15T19:00:00+01:00", fin: "2026-12-15T20:30:00+01:00" },
    { dias: ["martes"], semanas: 4 },
  );

  assert.deepEqual(sesiones, [
    { inicio: "2026-12-15T19:00:00+01:00", fin: "2026-12-15T20:30:00+01:00" },
    { inicio: "2026-12-22T19:00:00+01:00", fin: "2026-12-22T20:30:00+01:00" },
    { inicio: "2026-12-29T19:00:00+01:00", fin: "2026-12-29T20:30:00+01:00" },
    { inicio: "2027-01-05T19:00:00+01:00", fin: "2027-01-05T20:30:00+01:00" },
  ]);
});

test("G3P-114: «martes y jueves a las 19:00 durante un mes» genera 8 sesiones en orden cronológico", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2026-12-15T19:00:00+01:00", fin: "2026-12-15T20:00:00+01:00" },
    { dias: ["jueves", "martes"], semanas: 4 },
  );

  assert.deepEqual(
    sesiones.map((sesion) => sesion.inicio),
    [
      "2026-12-15T19:00:00+01:00",
      "2026-12-17T19:00:00+01:00",
      "2026-12-22T19:00:00+01:00",
      "2026-12-24T19:00:00+01:00",
      "2026-12-29T19:00:00+01:00",
      "2026-12-31T19:00:00+01:00",
      "2027-01-05T19:00:00+01:00",
      "2027-01-07T19:00:00+01:00",
    ],
  );
});

test("G3P-114: si la fecha base no cae en un día elegido, la primera sesión es el siguiente día elegido", () => {
  // 2026-12-16 es miércoles.
  const sesiones = generarSesionesSemanales(
    { inicio: "2026-12-16T10:00:00+01:00", fin: "2026-12-16T11:00:00+01:00" },
    { dias: ["martes", "lunes"], semanas: 2 },
  );

  assert.deepEqual(
    sesiones.map((sesion) => sesion.inicio),
    [
      "2026-12-21T10:00:00+01:00",
      "2026-12-22T10:00:00+01:00",
      "2026-12-28T10:00:00+01:00",
      "2026-12-29T10:00:00+01:00",
    ],
  );
});

test("G3P-114: en el cambio de hora de octubre la sesión sigue a las 19:00 y pasa a +01:00", () => {
  // En 2026 la hora de verano acaba el domingo 25 de octubre.
  const sesiones = generarSesionesSemanales(
    { inicio: "2026-10-20T19:00:00+02:00", fin: "2026-10-20T20:00:00+02:00" },
    { dias: ["martes"], semanas: 3 },
  );

  assert.deepEqual(sesiones, [
    { inicio: "2026-10-20T19:00:00+02:00", fin: "2026-10-20T20:00:00+02:00" },
    { inicio: "2026-10-27T19:00:00+01:00", fin: "2026-10-27T20:00:00+01:00" },
    { inicio: "2026-11-03T19:00:00+01:00", fin: "2026-11-03T20:00:00+01:00" },
  ]);
  // Entre la primera y la segunda sesión pasan 7 días y 1 hora reales, no 7 × 24 h.
  const separacionHoras = (Date.parse(sesiones[1].inicio) - Date.parse(sesiones[0].inicio)) / 3_600_000;
  assert.equal(separacionHoras, 7 * 24 + 1);
});

test("G3P-114: en el cambio de hora de marzo la sesión sigue a las 19:00 y pasa a +02:00", () => {
  // En 2027 la hora de verano empieza el domingo 28 de marzo.
  const sesiones = generarSesionesSemanales(
    { inicio: "2027-03-25T19:00:00+01:00", fin: "2027-03-25T20:00:00+01:00" },
    { dias: ["jueves"], semanas: 2 },
  );

  assert.deepEqual(sesiones, [
    { inicio: "2027-03-25T19:00:00+01:00", fin: "2027-03-25T20:00:00+01:00" },
    { inicio: "2027-04-01T19:00:00+02:00", fin: "2027-04-01T20:00:00+02:00" },
  ]);
});

test("G3P-114: una sesión que cruza la medianoche acaba al día siguiente en todas las semanas", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2026-12-18T23:00:00+01:00", fin: "2026-12-19T00:30:00+01:00" },
    { dias: ["viernes"], semanas: 2 },
  );

  assert.deepEqual(sesiones, [
    { inicio: "2026-12-18T23:00:00+01:00", fin: "2026-12-19T00:30:00+01:00" },
    { inicio: "2026-12-25T23:00:00+01:00", fin: "2026-12-26T00:30:00+01:00" },
  ]);
});

test("G3P-114: la hora base escrita en UTC se interpreta en hora de Madrid", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2026-12-15T18:00:00Z", fin: "2026-12-15T19:00:00Z" },
    { dias: ["martes"], semanas: 1 },
  );

  assert.deepEqual(sesiones, [{ inicio: "2026-12-15T19:00:00+01:00", fin: "2026-12-15T20:00:00+01:00" }]);
});

test("G3P-114: los días repetidos no duplican sesiones", () => {
  const sesiones = generarSesionesSemanales(
    { inicio: "2026-12-15T19:00:00+01:00", fin: "2026-12-15T20:00:00+01:00" },
    { dias: ["martes", "martes"], semanas: 3 },
  );

  assert.equal(sesiones.length, 3);
});

test("G3P-114: el resultado no depende de la zona horaria del servidor", () => {
  const zonaOriginal = process.env.TZ;
  const base = { inicio: "2026-10-20T19:00:00+02:00", fin: "2026-10-20T20:00:00+02:00" };
  const patron = { dias: ["martes", "domingo"], semanas: 2 };
  try {
    const salidas = ["UTC", "Europe/Madrid", "America/New_York", "Asia/Tokyo"].map((zona) => {
      process.env.TZ = zona;
      return generarSesionesSemanales(base, patron);
    });
    for (const salida of salidas.slice(1)) {
      assert.deepEqual(salida, salidas[0]);
    }
  } finally {
    if (zonaOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = zonaOriginal;
  }
});

test("G3P-114: rechaza patrones y fechas no válidos con un mensaje en español", () => {
  const base = { inicio: "2026-12-15T19:00:00+01:00", fin: "2026-12-15T20:00:00+01:00" };

  assert.throws(() => generarSesionesSemanales(base, { dias: [], semanas: 4 }), /al menos un día/);
  assert.throws(() => generarSesionesSemanales(base, { dias: ["Martes"], semanas: 4 }), /Día de la semana no válido/);
  assert.throws(() => generarSesionesSemanales(base, { dias: ["festivo"], semanas: 4 }), /Día de la semana no válido/);
  for (const semanas of [0, -1, 1.5, Number.NaN, MAX_SEMANAS_RECURRENCIA + 1]) {
    assert.throws(() => generarSesionesSemanales(base, { dias: ["martes"], semanas }), /número de semanas/);
  }
  assert.equal(generarSesionesSemanales(base, { dias: ["martes"], semanas: MAX_SEMANAS_RECURRENCIA }).length, 52);

  assert.throws(
    () => generarSesionesSemanales({ inicio: "2026-12-15T19:00:00", fin: base.fin }, { dias: ["martes"], semanas: 1 }),
    /inicio debe ser una fecha ISO-8601 con zona horaria/,
  );
  assert.throws(
    () => generarSesionesSemanales({ inicio: base.inicio, fin: base.inicio }, { dias: ["martes"], semanas: 1 }),
    /fin debe ser posterior/,
  );
});
