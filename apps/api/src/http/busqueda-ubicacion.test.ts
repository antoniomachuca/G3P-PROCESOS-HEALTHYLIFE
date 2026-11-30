import assert from "node:assert/strict";
import { test } from "node:test";
import { distanciaKm, eventosEnRadio } from "./catalogo.ts";
import type { Evento } from "./modelo.ts";

const ALCORCON = { lat: 40.3406, lng: -3.8264 };

function eventoEn(id: string, lat: number, lng: number): Evento {
  return {
    id, titulo: id, deporte: "padel", nivel: "iniciacion", descripcion: "",
    inicio: "2028-10-18T10:00:00+02:00", fin: "2028-10-18T11:00:00+02:00",
    lugar: { nombre: "Pistas", puntoEncuentro: "Entrada", municipio: "X", direccion: "X", lat, lng },
    aforoMaximo: 8, plazasDisponibles: 3, material: [], estado: "abierta",
    organizadorId: "usr_mock_001", communityGroupId: null, routineId: null,
  };
}

test("la distancia entre un punto y sí mismo es 0", () => {
  assert.equal(distanciaKm(ALCORCON, ALCORCON), 0);
});

test("la distancia es simétrica y razonable: Alcorcón–Móstoles ronda los 4 km", () => {
  const mostoles = { lat: 40.3347, lng: -3.8754 };
  const ida = distanciaKm(ALCORCON, mostoles);
  assert.equal(ida, distanciaKm(mostoles, ALCORCON));
  assert.ok(ida > 4.1 && ida < 4.3, `distancia inesperada: ${ida}`);
});

test("un grado de latitud son unos 111 km", () => {
  const km = distanciaKm({ lat: 40, lng: -3.8 }, { lat: 41, lng: -3.8 });
  assert.ok(km > 111 && km < 111.4, `distancia inesperada: ${km}`);
});

test("eventosEnRadio deja los de dentro, descarta los de fuera y conserva el orden", () => {
  const eventos = [
    eventoEn("evt_fuenlabrada", 40.2823, -3.8214), // 6,5 km
    eventoEn("evt_alcorcon", 40.3406, -3.8264), // 0 km
    eventoEn("evt_mostoles", 40.3347, -3.8754), // 4,2 km
  ];
  const dentro = eventosEnRadio(eventos, ALCORCON, 5);
  assert.deepEqual(dentro.map((e) => e.id), ["evt_alcorcon", "evt_mostoles"]);
  assert.deepEqual(dentro.map((e) => e.distanciaKm), [0, 4.2]);
});

test("el radio es inclusivo: un evento justo en el borde entra", () => {
  const evento = eventoEn("evt_borde", 40.3347, -3.8754);
  const exacto = distanciaKm(ALCORCON, evento.lugar);
  assert.equal(eventosEnRadio([evento], ALCORCON, exacto).length, 1);
  assert.equal(eventosEnRadio([evento], ALCORCON, exacto - 0.001).length, 0);
});

test("no modifica los eventos de entrada", () => {
  const evento = eventoEn("evt_a", 40.3406, -3.8264);
  eventosEnRadio([evento], ALCORCON, 5);
  assert.equal("distanciaKm" in evento, false);
});
