import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { ApiError, reservarPlaza } from "../src/api";
import { AvisoSolapamiento } from "../src/components/AvisoSolapamiento";
import { MENSAJE_SOLAPAMIENTO, esErrorDeSolapamiento, mensajeErrorReserva } from "../src/solapamiento";

// HU-16 / G3P-27 (G3P-106 / HU16-ST2): aviso visual y propagación del rechazo por solapamiento horario.

async function conFetch<T>(
  respuesta: { status: number; cuerpo: unknown },
  prueba: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(respuesta.cuerpo), { status: respuesta.status })) as typeof fetch;
  try {
    return await prueba();
  } finally {
    globalThis.fetch = original;
  }
}

describe("HU-16 / G3P-106: solapamiento horario en cliente API y aviso visual", () => {
  it("reservarPlaza propaga status 409, código solapamiento_horario y el mensaje exacto", async () => {
    await conFetch(
      { status: 409, cuerpo: { codigo: "solapamiento_horario", mensaje: MENSAJE_SOLAPAMIENTO } },
      async () => {
        await assert.rejects(reservarPlaza("evt_vie_futbol", "usr_mock_010"), (error: unknown) => {
          assert.ok(error instanceof ApiError);
          assert.equal(error.status, 409);
          assert.equal(error.codigo, "solapamiento_horario");
          assert.equal(error.message, "Ya tienes una actividad reservada en este intervalo");
          assert.equal(esErrorDeSolapamiento(error), true);
          assert.equal(mensajeErrorReserva(error), "Ya tienes una actividad reservada en este intervalo");
          return true;
        });
      },
    );
  });

  it("distingue el error de solapamiento de otros rechazos 409 o fallos de red", () => {
    assert.equal(esErrorDeSolapamiento(new ApiError(409, "Ya tienes una reserva confirmada en este evento")), false);
    assert.equal(esErrorDeSolapamiento(new TypeError("Failed to fetch")), false);
    assert.equal(
      mensajeErrorReserva(new TypeError("Failed to fetch")),
      "No se ha podido contactar con el servicio de reservas.",
    );
  });

  it("AvisoSolapamiento pinta role='alert' con el texto oficial cuando hay conflicto y nada si no lo hay", () => {
    assert.equal(renderToString(React.createElement(AvisoSolapamiento, { mensaje: null })), "");
    const html = renderToString(
      React.createElement(AvisoSolapamiento, { mensaje: MENSAJE_SOLAPAMIENTO }),
    );
    assert.match(html, /class="aviso-solapamiento"/);
    assert.match(html, /role="alert"/);
    assert.match(html, /Ya tienes una actividad reservada en este intervalo/);
  });
});
