import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { leerEventoIcs, leerLineasIcs } from "../test/lector-ics.ts";
import {
  escaparTextoIcs,
  fechaIcsUtc,
  generarIcs,
  nombreArchivoIcs,
  plegarLineaIcs,
} from "./calendario-ics.ts";
import type { Evento } from "./modelo.ts";

function evento(cambios: Partial<Evento> = {}): Evento {
  return {
    id: "evt_cal_001",
    titulo: "Running por Casa de Campo",
    deporte: "running",
    nivel: "intermedio",
    descripcion: "Salida grupal a ritmo suave.",
    inicio: "2026-12-01T10:00:00+01:00",
    fin: "2026-12-01T11:30:00+01:00",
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

/** Lector mínimo: despliega las continuaciones y devuelve NOMBRE → valor (sin desescapar). */
function propiedades(ics: string): Map<string, string> {
  const desplegado = ics.replace(/\r\n /g, "");
  const mapa = new Map<string, string>();
  for (const linea of desplegado.split("\r\n")) {
    if (!linea) continue;
    const separador = linea.indexOf(":");
    const nombre = linea.slice(0, separador);
    if (!mapa.has(nombre)) mapa.set(nombre, linea.slice(separador + 1));
  }
  return mapa;
}

const AHORA = new Date("2026-11-30T12:00:00+01:00");

test("HU-19: el .ics lleva título, ubicación y horario exactos del evento en UTC", () => {
  const ics = generarIcs(evento(), AHORA);
  const p = propiedades(ics);

  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
  assert.ok(ics.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n"));
  assert.equal(p.get("SUMMARY"), "Running por Casa de Campo");
  assert.equal(p.get("LOCATION"), "Casa de Campo\\, Paseo de la Puerta del Ángel\\, Madrid");
  assert.equal(p.get("GEO"), "40.41;-3.73");
  // 10:00 y 11:30 en Madrid (+01:00) son 09:00 y 10:30 UTC.
  assert.equal(p.get("DTSTART"), "20261201T090000Z");
  assert.equal(p.get("DTEND"), "20261201T103000Z");
  assert.equal(p.get("DTSTAMP"), "20261130T110000Z");
  assert.equal(p.get("UID"), "evt_cal_001@healthy-life");
  assert.equal(
    p.get("DESCRIPTION"),
    "Punto de encuentro: Puerta del Ángel\\nMaterial: zapatillas\\, agua\\n\\nSalida grupal a ritmo suave.",
  );
});

test("HU-19: sin material, la descripción dice «No hace falta material específico»", () => {
  const p = propiedades(generarIcs(evento({ material: [], descripcion: "" }), AHORA));
  assert.equal(p.get("DESCRIPTION"), "Punto de encuentro: Puerta del Ángel\\nNo hace falta material específico");
});

test("HU-19: escapa los caracteres especiales de TEXT y pliega a 75 octetos sin partir UTF-8", () => {
  assert.equal(escaparTextoIcs("a\\b;c,d\ne"), "a\\\\b\\;c\\,d\\ne");

  const larga = `SUMMARY:${"Pádel ñandú ".repeat(12)}`;
  const plegada = plegarLineaIcs(larga);
  for (const linea of plegada.split("\r\n")) {
    assert.ok(Buffer.byteLength(linea, "utf8") <= 75, `línea de ${Buffer.byteLength(linea, "utf8")} octetos`);
  }
  assert.equal(plegada.replace(/\r\n /g, ""), larga);
});

test("HU-19: fechas no válidas lanzan error y el nombre del archivo es seguro", () => {
  assert.throws(() => fechaIcsUtc("mañana"));
  assert.equal(nombreArchivoIcs({ titulo: "Pádel: iniciación (campus)" }), "healthy-life-padel-iniciacion-campus.ics");
  assert.equal(nombreArchivoIcs({ titulo: "¿¡!?" }), "healthy-life-evento.ics");
});

// --- G3P-126: pruebas de la exportación a calendario ---------------------------------

test("ST3: el archivo es iCalendar válido: CRLF, VCALENDAR/VEVENT completos y cabeceras obligatorias", () => {
  const lineas = leerLineasIcs(generarIcs(evento(), AHORA));
  const nombres = lineas.map((l) => `${l.nombre}:${l.valor}`);
  assert.deepEqual(nombres.slice(0, 6), [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Healthy Life//Equipo 3//ES",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
  ]);
  assert.deepEqual(nombres.slice(-2), ["END:VEVENT", "END:VCALENDAR"]);
  const p = leerEventoIcs(generarIcs(evento(), AHORA));
  for (const obligatoria of ["UID", "DTSTAMP", "DTSTART", "DTEND", "SUMMARY", "LOCATION"]) {
    assert.ok(p.has(obligatoria), `falta ${obligatoria}`);
  }
  assert.equal(p.get("STATUS"), "CONFIRMED");
});

test("ST3: el horario es exacto en UTC en invierno (+01:00), en verano (+02:00) y con inicio en Z", () => {
  const casos: Array<[Partial<Evento>, string, string]> = [
    [{ inicio: "2026-12-01T10:00:00+01:00", fin: "2026-12-01T11:30:00+01:00" }, "20261201T090000Z", "20261201T103000Z"],
    [{ inicio: "2027-07-15T09:30:00+02:00", fin: "2027-07-15T10:45:00+02:00" }, "20270715T073000Z", "20270715T084500Z"],
    // Cambio de hora (último domingo de marzo de 2027): 01:30 +01:00 y 03:30 +02:00 son 1 h de diferencia.
    [{ inicio: "2027-03-28T01:30:00+01:00", fin: "2027-03-28T03:30:00+02:00" }, "20270328T003000Z", "20270328T013000Z"],
    [{ inicio: "2026-12-31T23:30:00Z", fin: "2027-01-01T00:15:00Z" }, "20261231T233000Z", "20270101T001500Z"],
  ];
  for (const [cambios, dtstart, dtend] of casos) {
    const p = leerEventoIcs(generarIcs(evento(cambios), AHORA));
    assert.equal(p.get("DTSTART"), dtstart, cambios.inicio);
    assert.equal(p.get("DTEND"), dtend, cambios.fin);
  }
});

test("ST3: el .ics es idéntico con cualquier zona horaria del proceso (el contenedor corre en UTC)", () => {
  const modulo = new URL("./calendario-ics.ts", import.meta.url).href;
  const codigo = `
    const { generarIcs } = await import(${JSON.stringify(modulo)});
    const evento = ${JSON.stringify(evento())};
    process.stdout.write(generarIcs(evento, new Date("2026-11-30T12:00:00+01:00")));
  `;
  const salidas = ["UTC", "Europe/Madrid", "America/New_York", "Asia/Tokyo"].map((tz) => {
    const resultado = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", codigo], {
      env: { ...process.env, TZ: tz },
      encoding: "utf8",
    });
    assert.equal(resultado.status, 0, resultado.stderr);
    return resultado.stdout;
  });
  assert.equal(salidas[0], generarIcs(evento(), AHORA));
  for (const salida of salidas.slice(1)) {
    assert.equal(salida, salidas[0]);
  }
});

test("ST3: comas, punto y coma, barras, saltos de línea, tildes y emoji se recuperan intactos", () => {
  const titulo = "Pádel, tenis; y \\ más\nmixto 🎾🏃‍♀️ — ñandú";
  const raro = evento({
    titulo,
    descripcion: "Línea 1\nLínea 2\r\nLínea 3",
    material: ["Pala, con funda", "Agua; mucha"],
    lugar: { ...evento().lugar, nombre: "Pista 1; cubierta", direccion: "C/ Tulipán, s/n" },
  });
  const ics = generarIcs(raro, AHORA);
  const p = leerEventoIcs(ics);
  assert.equal(p.get("SUMMARY"), titulo);
  assert.equal(p.get("LOCATION"), "Pista 1; cubierta, C/ Tulipán, s/n, Madrid");
  assert.equal(
    p.get("DESCRIPTION"),
    "Punto de encuentro: Puerta del Ángel\nMaterial: Pala, con funda, Agua; mucha\n\nLínea 1\nLínea 2\nLínea 3",
  );
  // Ningún carácter UTF-8 queda partido entre dos líneas físicas.
  for (const linea of ics.split("\r\n")) {
    assert.ok(Buffer.byteLength(linea, "utf8") <= 75, `línea de ${Buffer.byteLength(linea, "utf8")} octetos`);
    assert.ok(!linea.includes("\uFFFD"));
    assert.equal(Buffer.from(linea, "utf8").toString("utf8"), linea);
  }
});

test("ST3: el plegado corta justo en 75 octetos y respeta caracteres de 2 y 4 bytes", () => {
  assert.equal(plegarLineaIcs("x".repeat(75)), "x".repeat(75));
  assert.equal(plegarLineaIcs("x".repeat(76)), `${"x".repeat(75)}\r\n x`);
  // 74 «x» + «ñ» (2 bytes) = 76 octetos: la «ñ» pasa entera a la siguiente línea.
  assert.equal(plegarLineaIcs(`${"x".repeat(74)}ñ`), `${"x".repeat(74)}\r\n ñ`);
  // Un emoji (4 bytes) tampoco se parte.
  const conEmoji = plegarLineaIcs(`${"x".repeat(73)}🎾fin`);
  assert.equal(conEmoji, `${"x".repeat(73)}\r\n 🎾fin`);
});

test("ST3: el UID es estable entre exportaciones y DTSTAMP sale del reloj inyectado", () => {
  const primera = leerEventoIcs(generarIcs(evento(), new Date("2026-11-01T08:00:00Z")));
  const segunda = leerEventoIcs(generarIcs(evento({ titulo: "Título cambiado" }), new Date("2026-11-02T09:15:30Z")));
  assert.equal(primera.get("UID"), segunda.get("UID"));
  assert.equal(primera.get("DTSTAMP"), "20261101T080000Z");
  assert.equal(segunda.get("DTSTAMP"), "20261102T091530Z");
  assert.notEqual(leerEventoIcs(generarIcs(evento({ id: "evt_otro" }), AHORA)).get("UID"), primera.get("UID"));
});

test("ST3: sin coordenadas válidas no se escribe GEO, y un inicio ilegible no genera archivo", () => {
  const sinGeo = leerEventoIcs(generarIcs(evento({ lugar: { ...evento().lugar, lat: Number.NaN } }), AHORA));
  assert.equal(sinGeo.has("GEO"), false);
  assert.throws(() => generarIcs(evento({ inicio: "no es una fecha" }), AHORA), /Fecha no válida/);
});
