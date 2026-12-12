import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { cancelarInscripcion, consultarInscripcionesUsuario } from "../src/api";
import {
  BotonReserva,
  IndicadorPromocionConfirmada,
  resolverVistaBotonReserva,
} from "../src/components/BotonReserva";
import {
  combinarReservasConPromocion,
  detectarPromocionesDesdeEspera,
  formatearAvisoPromocion,
} from "../src/promocion";
import type { Evento, ReservaUsuario } from "../src/tipos";

const EVENTO_COMPLETO: Evento = {
  id: "evt_promo_001",
  titulo: "Pádel en Alcorcón",
  deporte: "padel",
  nivel: "intermedio",
  descripcion: "Partido con lista de espera",
  inicio: "2029-05-15T18:00:00+02:00",
  fin: "2029-05-15T19:30:00+02:00",
  lugar: {
    nombre: "Pistas de pádel",
    puntoEncuentro: "Entrada pabellón",
    municipio: "Alcorcón",
    direccion: "Campus de Alcorcón",
    lat: 40.34,
    lng: -3.82,
  },
  aforoMaximo: 4,
  plazasDisponibles: 0,
  material: ["Pala"],
  estado: "abierta",
  organizadorId: "usr_org_001",
  communityGroupId: null,
  routineId: null,
};

describe("HU-15 / G3P-121: detección y formato de promociones desde lista de espera", () => {
  it("detecta exclusivamente los eventos que pasan de en_espera a confirmada", () => {
    const anteriores: Record<string, ReservaUsuario> = {
      evt_1: { estado: "en_espera", turno: 1 },
      evt_2: { estado: "en_espera", turno: 2 },
      evt_3: { estado: "confirmada", turno: null },
    };
    const actuales: Record<string, ReservaUsuario> = {
      evt_1: { estado: "confirmada", turno: null },
      evt_2: { estado: "en_espera", turno: 1 },
      evt_3: { estado: "confirmada", turno: null },
      evt_4: { estado: "confirmada", turno: null },
    };

    assert.deepEqual(detectarPromocionesDesdeEspera(anteriores, actuales), ["evt_1"]);
  });

  it("combina las reservas sustituyendo en_espera por confirmada y conservando el distintivo de promoción", () => {
    const paso1 = combinarReservasConPromocion(
      { evt_1: { estado: "en_espera", turno: 1 } },
      { evt_1: { estado: "confirmada", turno: null } },
    );
    assert.deepEqual(paso1.eventosPromovidos, ["evt_1"]);
    assert.deepEqual(paso1.reservas.evt_1, {
      estado: "confirmada",
      turno: null,
      promovida: true,
    });

    // En la siguiente sincronización no dispara el aviso otra vez, pero conserva la insignia
    const paso2 = combinarReservasConPromocion(paso1.reservas, {
      evt_1: { estado: "confirmada", turno: null },
    });
    assert.deepEqual(paso2.eventosPromovidos, []);
    assert.equal(paso2.reservas.evt_1.promovida, true);
  });

  it("formatea el aviso en español para una o varias promociones", () => {
    assert.equal(formatearAvisoPromocion([]), null);
    assert.equal(
      formatearAvisoPromocion([{ id: "evt_1", titulo: "Pádel en Alcorcón" }]),
      "¡Has pasado de la lista de espera a plaza confirmada en «Pádel en Alcorcón»!",
    );
    assert.equal(
      formatearAvisoPromocion([
        { id: "evt_1", titulo: "Pádel" },
        { id: "evt_2", titulo: "Running" },
      ]),
      "¡Has pasado de la lista de espera a plaza confirmada en 2 actividades!",
    );
  });
});

describe("HU-15 / G3P-121: interfaz de BotonReserva tras promoción", () => {
  it("pasa de mostrar En Espera + Turno #1 a Plaza confirmada + indicador de promoción", () => {
    const antesHtml = renderToString(
      React.createElement(BotonReserva, {
        evento: EVENTO_COMPLETO,
        reservando: false,
        reserva: { estado: "en_espera", turno: 1 },
        onReservar: () => {},
      }),
    );
    assert.match(antesHtml, /En Espera/);
    assert.match(antesHtml, /Turno #1/);
    assert.doesNotMatch(antesHtml, /Promovida desde lista de espera/);

    const vistaDespues = resolverVistaBotonReserva({
      plazasDisponibles: 0,
      reservando: false,
      reserva: { estado: "confirmada", turno: null, promovida: true },
    });
    assert.equal(vistaDespues.texto, "Plaza confirmada");
    assert.equal(vistaDespues.bloqueado, true);
    assert.equal(vistaDespues.mostrarIndicadorEspera, false);
    assert.equal(vistaDespues.mostrarIndicadorPromocion, true);

    const despuesHtml = renderToString(
      React.createElement(BotonReserva, {
        evento: EVENTO_COMPLETO,
        reservando: false,
        reserva: { estado: "confirmada", turno: null, promovida: true },
        onReservar: () => {},
      }),
    );
    assert.match(despuesHtml, />Plaza confirmada<\/button>/);
    assert.match(despuesHtml, /Promovida desde lista de espera/);
    assert.doesNotMatch(despuesHtml, /Turno #1/);
  });

  it("no muestra el indicador de promoción en una reserva confirmada directamente", () => {
    const html = renderToString(
      React.createElement(BotonReserva, {
        evento: EVENTO_COMPLETO,
        reservando: false,
        reserva: { estado: "confirmada" },
        onReservar: () => {},
      }),
    );
    assert.match(html, /Plaza confirmada/);
    assert.doesNotMatch(html, /Promovida desde lista de espera/);
  });

  it("renderiza IndicadorPromocionConfirmada con role=status y tokens URJC", () => {
    const html = renderToString(React.createElement(IndicadorPromocionConfirmada, { compacto: true }));
    assert.match(html, /role="status"/);
    assert.match(html, /indicador-promocion--compacto/);
    assert.match(html, /Confirmada/);
    assert.match(html, /Promovida desde lista de espera/);
  });
});

describe("HU-15 / G3P-121: cliente API para cancelación con promoción y sincronización segura", () => {
  it("cancelarInscripcion preserva plazaPromovida y plazasDisponibles en 0", async (t) => {
    const fetchOriginal = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = fetchOriginal;
    });

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          id: "ins_001",
          eventoId: "evt_promo_001",
          usuarioId: "usr_titular",
          estado: "cancelada",
          plazasDisponibles: 0,
          plazaPromovida: true,
          mensaje: "Inscripción cancelada correctamente. La plaza se ha asignado al primer usuario de la lista de espera.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const resultado = await cancelarInscripcion("evt_promo_001", "usr_titular");
    assert.equal(resultado.plazasDisponibles, 0);
    assert.equal(resultado.plazaPromovida, true);
    assert.match(resultado.mensaje, /lista de espera/i);
  });

  it("consultarInscripcionesUsuario devuelve null si la red falla para no borrar el estado local", async (t) => {
    const fetchOriginal = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = fetchOriginal;
    });

    globalThis.fetch = (async () => {
      throw new Error("sin red");
    }) as typeof fetch;

    const mapa = await consultarInscripcionesUsuario("usr_mock_010");
    assert.equal(mapa, null);
  });
});
