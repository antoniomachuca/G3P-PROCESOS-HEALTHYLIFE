import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  FormularioEvento,
  alternarDiaRecurrencia,
  construirPayloadCreacion,
  construirRecurrencia,
  contarSesionesRecurrentes,
  type DatosFormularioCreacion,
} from "../src/FormularioEvento";
import { crearEvento } from "../src/api";
import type { Evento } from "../src/tipos";

// HU-10 / G3P-116: casilla «Evento recurrente» con días y número de semanas en el alta.

const DATOS_BASE: DatosFormularioCreacion = {
  titulo: "Entrenamiento de running",
  descripcion: "Series en pista",
  deporte: "running",
  nivel: "intermedio",
  fecha: "2027-01-12",
  hora: "19:00",
  duracion: "1",
  lugarNombre: "Pista de atletismo",
  lugarPuntoEncuentro: "Gradas",
  lugarMunicipio: "Fuenlabrada",
  lugarDireccion: "Campus de Fuenlabrada",
  aforoMaximo: "12",
  aforoMinimo: "",
  fechaLimite: "",
  horaLimite: "",
  material: "",
  organizadorId: "usr_mock_010",
};

describe("HU-10 / G3P-116: formulario de alta con recurrencia", () => {
  it("muestra la casilla «Evento recurrente» desmarcada y sin los días hasta marcarla", () => {
    const html = renderToString(
      React.createElement(FormularioEvento, { onCreado: () => {}, onCancelar: () => {} }),
    );
    const casilla = html.match(/<input[^>]*name="recurrente"[^>]*>/);
    assert.ok(casilla, "falta la casilla recurrente");
    assert.match(casilla[0], /type="checkbox"/);
    assert.doesNotMatch(casilla[0], /checked/);
    assert.match(html, /Evento recurrente/);
    assert.doesNotMatch(html, /name="semanasRecurrencia"/);
    assert.match(html, /Publicar evento/);
  });

  it("«Martes por 4 semanas» manda la recurrencia en el payload con los datos base", () => {
    const payload = construirPayloadCreacion({
      ...DATOS_BASE,
      recurrente: true,
      diasRecurrencia: ["martes"],
      semanasRecurrencia: "4",
    });
    assert.deepEqual(payload.recurrencia, { dias: ["martes"], semanas: 4 });
    assert.equal(payload.aforoMaximo, 12);
    assert.equal(payload.inicio, "2027-01-12T19:00:00+01:00");
  });

  it("G3P-117: la primera sesión lleva el offset de su fecha a ambos lados del cambio de hora", () => {
    const recurrente = { recurrente: true, diasRecurrencia: ["martes"] as const, semanasRecurrencia: "4" };
    const invierno = construirPayloadCreacion({ ...DATOS_BASE, ...recurrente, fecha: "2027-03-23", hora: "19:00" });
    const verano = construirPayloadCreacion({ ...DATOS_BASE, ...recurrente, fecha: "2027-03-30", hora: "19:00" });
    assert.equal(invierno.inicio, "2027-03-23T19:00:00+01:00");
    assert.equal(verano.inicio, "2027-03-30T19:00:00+02:00");
    // La duración se suma en horas reales: el fin queda una hora después del inicio.
    assert.equal(Date.parse(verano.fin) - Date.parse(verano.inicio), 3_600_000);
  });

  it("sin la casilla marcada no envía recurrencia aunque haya días elegidos", () => {
    const payload = construirPayloadCreacion({
      ...DATOS_BASE,
      recurrente: false,
      diasRecurrencia: ["martes"],
      semanasRecurrencia: "4",
    });
    assert.equal(payload.recurrencia, null);
  });

  it("ordena los días de lunes a domingo y quita repetidos", () => {
    assert.deepEqual(construirRecurrencia(["jueves", "martes", "jueves"], "2").dias, ["martes", "jueves"]);
  });

  it("exige al menos un día", () => {
    assert.throws(
      () => construirPayloadCreacion({ ...DATOS_BASE, recurrente: true, diasRecurrencia: [], semanasRecurrencia: "4" }),
      /al menos un día/,
    );
  });

  for (const semanas of ["", "0", "53", "2.5", "abc", "-1"]) {
    it(`rechaza ${JSON.stringify(semanas)} como número de semanas`, () => {
      assert.throws(() => construirRecurrencia(["martes"], semanas), /entre 1 y 52/);
    });
  }

  it("cuenta las sesiones que se crearán: días × semanas", () => {
    assert.equal(contarSesionesRecurrentes(["martes"], "4"), 4);
    assert.equal(contarSesionesRecurrentes(["martes", "jueves"], "4"), 8);
    assert.equal(contarSesionesRecurrentes([], "4"), null);
    assert.equal(contarSesionesRecurrentes(["martes"], "0"), null);
  });

  it("alterna los días elegidos manteniendo el orden de la semana", () => {
    let dias = alternarDiaRecurrencia([], "jueves");
    dias = alternarDiaRecurrencia(dias, "lunes");
    assert.deepEqual(dias, ["lunes", "jueves"]);
    assert.deepEqual(alternarDiaRecurrencia(dias, "lunes"), ["jueves"]);
  });
});

describe("HU-10 / G3P-116: crearEvento con recurrencia", () => {
  const fetchOriginal = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = fetchOriginal;
  });

  function responderCon(status: number, cuerpo: unknown) {
    const peticiones: unknown[] = [];
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      peticiones.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    return peticiones;
  }

  const sesion = (id: string, inicio: string) => ({ id, titulo: "Entrenamiento de running", inicio }) as unknown as Evento;

  it("devuelve todas las sesiones de la respuesta { eventos }", async () => {
    const sesiones = [1, 2, 3, 4].map((n) => sesion(`evt_${n}`, `2027-01-${String(5 + n * 7).padStart(2, "0")}T19:00:00+01:00`));
    const peticiones = responderCon(201, { eventos: sesiones });
    const payload = construirPayloadCreacion({ ...DATOS_BASE, recurrente: true, diasRecurrencia: ["martes"], semanasRecurrencia: "4" });

    const creados = await crearEvento(payload);

    assert.equal(creados.length, 4);
    assert.deepEqual((peticiones[0] as { recurrencia: unknown }).recurrencia, { dias: ["martes"], semanas: 4 });
  });

  it("sin recurrencia devuelve una lista con el único evento creado", async () => {
    responderCon(201, sesion("evt_unico", "2027-01-12T19:00:00+01:00"));
    const creados = await crearEvento(construirPayloadCreacion(DATOS_BASE));
    assert.deepEqual(creados.map((e) => e.id), ["evt_unico"]);
  });

  it("propaga el mensaje de error de la API", async () => {
    responderCon(400, { mensaje: "Día de la semana no válido" });
    await assert.rejects(crearEvento(construirPayloadCreacion(DATOS_BASE)), /Día de la semana no válido/);
  });
});
