import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { inscripcionCerrada } from "../src/cancelacion";
import { BotonCancelarInscripcion } from "../src/components/BotonCancelarInscripcion";
import { TarjetaEvento } from "../src/components/TarjetaEvento";
import type { Evento } from "../src/tipos";

// HU-11 / G3P-99 (HU11-ST3): pruebas con reloj simulado en la interfaz web.

const EVENTO_CON_UMBRAL: Evento = {
  id: "evt_reloj_web",
  titulo: "Fútbol sala universitario",
  deporte: "futbol",
  nivel: "intermedio",
  descripcion: "Partido 5 vs 5 con cierre automático por hora límite",
  inicio: "2026-10-20T19:30:00+02:00",
  fin: "2026-10-20T21:00:00+02:00",
  lugar: {
    nombre: "Pabellón cubierto",
    puntoEncuentro: "Puerta lateral",
    municipio: "Vicálvaro",
    direccion: "Campus de Vicálvaro",
    lat: 40.4058,
    lng: -3.6083,
  },
  aforoMaximo: 14,
  plazasDisponibles: 4,
  aforoMinimo: 10,
  fechaLimiteInscripcion: "2026-10-20T18:30:00+02:00",
  material: ["Botas de fútbol sala"],
  estado: "abierta",
  organizadorId: "usr_org_001",
  communityGroupId: null,
  routineId: null,
};

describe("HU-11 / G3P-99: precisión temporal con reloj simulado en la web", () => {
  it("cambia exactamente en el umbral (1 ms antes abierto -> en el límite y 1 ms después cerrado)", () => {
    const unMsAntes = new Date("2026-10-20T18:29:59.999+02:00");
    const exacto = new Date("2026-10-20T18:30:00.000+02:00");
    const unMsDespues = new Date("2026-10-20T18:30:00.001+02:00");

    assert.equal(inscripcionCerrada(EVENTO_CON_UMBRAL.fechaLimiteInscripcion, unMsAntes), false);
    assert.equal(inscripcionCerrada(EVENTO_CON_UMBRAL.fechaLimiteInscripcion, exacto), true);
    assert.equal(inscripcionCerrada(EVENTO_CON_UMBRAL.fechaLimiteInscripcion, unMsDespues), true);

    // 1 ms antes: TarjetaEvento permite reservar y BotonCancelarInscripcion permite cancelar
    const tarjetaAbierta = renderToString(
      React.createElement(TarjetaEvento, {
        evento: EVENTO_CON_UMBRAL,
        tieneReserva: false,
        fechaReferencia: unMsAntes,
      }),
    );
    assert.match(tarjetaAbierta, />Reservar</);
    assert.doesNotMatch(tarjetaAbierta, /Inscripción cerrada/);
    assert.doesNotMatch(tarjetaAbierta, /disabled=""/);

    const cancelarAbierto = renderToString(
      React.createElement(BotonCancelarInscripcion, {
        eventoId: EVENTO_CON_UMBRAL.id,
        inicioIso: EVENTO_CON_UMBRAL.inicio,
        fechaLimiteInscripcion: EVENTO_CON_UMBRAL.fechaLimiteInscripcion,
        tituloEvento: EVENTO_CON_UMBRAL.titulo,
        fechaReferencia: unMsAntes,
      }),
    );
    assert.doesNotMatch(cancelarAbierto, /disabled=""/);
    assert.doesNotMatch(cancelarAbierto, /cancelar-aviso-bloqueo/);

    // En el umbral exacto: ambos quedan bloqueados
    const tarjetaCerrada = renderToString(
      React.createElement(TarjetaEvento, {
        evento: EVENTO_CON_UMBRAL,
        tieneReserva: false,
        fechaReferencia: exacto,
      }),
    );
    assert.match(tarjetaCerrada, /Inscripción cerrada/);
    assert.match(tarjetaCerrada, /disabled=""/);

    const cancelarCerrado = renderToString(
      React.createElement(BotonCancelarInscripcion, {
        eventoId: EVENTO_CON_UMBRAL.id,
        inicioIso: EVENTO_CON_UMBRAL.inicio,
        fechaLimiteInscripcion: EVENTO_CON_UMBRAL.fechaLimiteInscripcion,
        tituloEvento: EVENTO_CON_UMBRAL.titulo,
        fechaReferencia: exacto,
      }),
    );
    assert.match(cancelarCerrado, /disabled=""/);
    assert.match(cancelarCerrado, /Plazo de inscripción cerrado: no se permiten cancelaciones directas/);
  });

  it("al avanzar el reloj hasta el inicio del evento, el aviso de cancelación pasa a actividad ya iniciada", () => {
    const trasInicio = new Date("2026-10-20T19:30:00.000+02:00");
    const html = renderToString(
      React.createElement(BotonCancelarInscripcion, {
        eventoId: EVENTO_CON_UMBRAL.id,
        inicioIso: EVENTO_CON_UMBRAL.inicio,
        fechaLimiteInscripcion: EVENTO_CON_UMBRAL.fechaLimiteInscripcion,
        tituloEvento: EVENTO_CON_UMBRAL.titulo,
        fechaReferencia: trasInicio,
      }),
    );
    assert.match(html, /disabled=""/);
    assert.match(html, /No es posible cancelar una actividad ya iniciada/);
  });

  it("usando mock.timers sobre Date.now (sin prop fechaReferencia) bloquea reserva y cancelación al cruzar el umbral", (t) => {
    const cincoSegAntes = Date.parse("2026-10-20T18:29:55+02:00");
    t.mock.timers.enable({ apis: ["Date"], now: cincoSegAntes });

    assert.equal(inscripcionCerrada(EVENTO_CON_UMBRAL.fechaLimiteInscripcion), false);
    const antesReserva = renderToString(
      React.createElement(TarjetaEvento, { evento: EVENTO_CON_UMBRAL, tieneReserva: false }),
    );
    assert.match(antesReserva, />Reservar</);
    assert.doesNotMatch(antesReserva, /disabled=""/);

    const antesCancelar = renderToString(
      React.createElement(TarjetaEvento, { evento: EVENTO_CON_UMBRAL, tieneReserva: true }),
    );
    assert.doesNotMatch(antesCancelar, /disabled=""/);

    // Avanzamos el reloj del sistema 6 segundos -> 18:30:01+02:00
    t.mock.timers.tick(6_000);

    assert.equal(inscripcionCerrada(EVENTO_CON_UMBRAL.fechaLimiteInscripcion), true);
    const despuesReserva = renderToString(
      React.createElement(TarjetaEvento, { evento: EVENTO_CON_UMBRAL, tieneReserva: false }),
    );
    assert.match(despuesReserva, /Inscripción cerrada/);
    assert.match(despuesReserva, /disabled=""/);

    const despuesCancelar = renderToString(
      React.createElement(TarjetaEvento, { evento: EVENTO_CON_UMBRAL, tieneReserva: true }),
    );
    assert.match(despuesCancelar, /disabled=""/);
    assert.match(despuesCancelar, /Plazo de inscripción cerrado: no se permiten cancelaciones directas/);
  });

  it("maneja correctamente la equivalencia de zonas horarias (+02:00 vs UTC)", () => {
    assert.equal(
      inscripcionCerrada("2026-10-20T18:30:00+02:00", new Date("2026-10-20T16:29:59Z")),
      false,
    );
    assert.equal(
      inscripcionCerrada("2026-10-20T18:30:00+02:00", new Date("2026-10-20T16:30:00Z")),
      true,
    );
  });
});
