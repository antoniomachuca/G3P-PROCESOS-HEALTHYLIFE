import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CatalogoEventos } from "./modelo.ts";
import { MUNICIPIOS, normalizarTexto, resolverUbicacion } from "./ubicaciones.ts";

test("resuelve un municipio ignorando mayúsculas, tildes y espacios sobrantes", () => {
  for (const texto of ["Alcorcón", "alcorcon", "  ALCORCÓN  "]) {
    const ubicacion = resolverUbicacion(texto);
    assert.equal(ubicacion?.tipo, "municipio");
    assert.equal(ubicacion?.municipio, "Alcorcón");
    assert.equal(ubicacion?.lat, 40.3406);
    assert.equal(ubicacion?.lng, -3.8264);
  }
});

test("acepta los nombres con guion o espacios indistintamente", () => {
  assert.equal(resolverUbicacion("Rivas Vaciamadrid")?.municipio, "Rivas-Vaciamadrid");
  assert.equal(resolverUbicacion("rivas-vaciamadrid")?.municipio, "Rivas-Vaciamadrid");
});

test("resuelve un código postal al municipio al que pertenece", () => {
  const ubicacion = resolverUbicacion("28922");
  assert.equal(ubicacion?.tipo, "codigoPostal");
  assert.equal(ubicacion?.municipio, "Alcorcón");
  assert.equal(resolverUbicacion("28032")?.municipio, "Vicálvaro");
  assert.equal(resolverUbicacion("28045")?.municipio, "Madrid");
});

test("municipio, código postal desconocido o texto vacío devuelven null", () => {
  assert.equal(resolverUbicacion("Narnia"), null);
  assert.equal(resolverUbicacion("Alcor"), null);
  assert.equal(resolverUbicacion("99999"), null);
  assert.equal(resolverUbicacion("2892"), null);
  assert.equal(resolverUbicacion("   "), null);
  assert.equal(resolverUbicacion(""), null);
});

test("los datos son coherentes: nombres y códigos postales únicos, y coordenadas en la Comunidad de Madrid", () => {
  const nombres = MUNICIPIOS.map((m) => normalizarTexto(m.nombre));
  assert.equal(new Set(nombres).size, nombres.length, "hay municipios duplicados");

  const codigos = MUNICIPIOS.flatMap((m) => m.codigosPostales);
  assert.equal(new Set(codigos).size, codigos.length, "un código postal aparece en dos municipios");

  for (const municipio of MUNICIPIOS) {
    assert.ok(municipio.codigosPostales.length > 0, `${municipio.nombre} no tiene códigos postales`);
    for (const codigo of municipio.codigosPostales) {
      assert.match(codigo, /^\d{5}$/, `${municipio.nombre}: código postal mal formado ${codigo}`);
    }
    assert.ok(municipio.lat > 39.9 && municipio.lat < 41.2, `${municipio.nombre}: latitud fuera de la Comunidad de Madrid`);
    assert.ok(municipio.lng > -4.6 && municipio.lng < -3.0, `${municipio.nombre}: longitud fuera de la Comunidad de Madrid`);
  }
});

test("todos los municipios de la semilla data/eventos.json se pueden buscar y coinciden en coordenadas", () => {
  const ruta = new URL("../../../../data/eventos.json", import.meta.url);
  const catalogo = JSON.parse(readFileSync(ruta, "utf8")) as CatalogoEventos;

  for (const evento of catalogo.eventos) {
    const ubicacion = resolverUbicacion(evento.lugar.municipio);
    assert.ok(ubicacion, `${evento.id}: el municipio "${evento.lugar.municipio}" no está en ubicaciones.ts`);
    assert.equal(ubicacion.lat, evento.lugar.lat, `${evento.id}: la latitud no coincide con la semilla`);
    assert.equal(ubicacion.lng, evento.lugar.lng, `${evento.id}: la longitud no coincide con la semilla`);
  }
});
