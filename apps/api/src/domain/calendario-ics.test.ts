import assert from "node:assert/strict";
import { test } from "node:test";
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
