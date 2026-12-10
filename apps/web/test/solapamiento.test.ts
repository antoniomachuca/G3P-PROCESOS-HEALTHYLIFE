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
    assert.equal(renderToString(React.createElement(AvisoSolapamiento, { mensaje: undefined })), "");
    assert.equal(renderToString(React.createElement(AvisoSolapamiento, { mensaje: "" })), "");
    const html = renderToString(
      React.createElement(AvisoSolapamiento, { mensaje: MENSAJE_SOLAPAMIENTO }),
    );
    assert.match(html, /class="aviso-solapamiento"/);
    assert.match(html, /role="alert"/);
    assert.match(html, /Ya tienes una actividad reservada en este intervalo/);
  });
});

describe("HU-16 / G3P-107: cobertura adicional de clasificación de errores y flujo de reserva", () => {
  it("reconoce solapamiento por código o por 409 con el mensaje oficial y descarta otros estados HTTP", () => {
    assert.equal(esErrorDeSolapamiento(new ApiError(409, "", "solapamiento_horario")), true);
    assert.equal(esErrorDeSolapamiento(new ApiError(409, MENSAJE_SOLAPAMIENTO)), true);
    assert.equal(esErrorDeSolapamiento(new ApiError(400, MENSAJE_SOLAPAMIENTO)), false);
    assert.equal(esErrorDeSolapamiento(new ApiError(500, MENSAJE_SOLAPAMIENTO)), false);
    assert.equal(esErrorDeSolapamiento("solapamiento_horario"), false);
    assert.equal(esErrorDeSolapamiento(null), false);
  });

  it("mensajeErrorReserva aplica el texto oficial si llega vacío en un error de solapamiento y fallback genérico en otros ApiError", () => {
    assert.equal(
      mensajeErrorReserva(new ApiError(409, "", "solapamiento_horario")),
      "Ya tienes una actividad reservada en este intervalo",
    );
    assert.equal(
      mensajeErrorReserva(new ApiError(409, "No quedan plazas disponibles")),
      "No quedan plazas disponibles",
    );
    assert.equal(
      mensajeErrorReserva(new ApiError(500, "")),
      "No se ha podido completar la reserva.",
    );
  });

  it("reservarPlaza envía POST con X-User-Id y devuelve la reserva cuando no hay solapamiento", async () => {
    const original = globalThis.fetch;
    let urlLlamada = "";
    let metodoLlamado = "";
    let usuarioHeader = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      urlLlamada = String(input);
      metodoLlamado = init?.method ?? "GET";
      usuarioHeader = (init?.headers as Record<string, string>)?.["X-User-Id"] ?? "";
      return new Response(
        JSON.stringify({
          id: "ins_ok_01",
          eventoId: "evt_vie_yoga",
          usuarioId: "usr_mock_010",
          estado: "confirmada",
          creadaEn: "2026-12-05T11:00:00+01:00",
          plazasDisponibles: 3,
          turno: null,
        }),
        { status: 201 },
      );
    }) as typeof fetch;

    try {
      const resultado = await reservarPlaza("evt_vie_yoga", "usr_mock_010");
      assert.equal(metodoLlamado, "POST");
      assert.equal(urlLlamada, "/api/v1/events/evt_vie_yoga/reservations");
      assert.equal(usuarioHeader, "usr_mock_010");
      assert.equal(resultado.estado, "confirmada");
      assert.equal(resultado.plazasDisponibles, 3);
    } finally {
      globalThis.fetch = original;
    }
  });
});
