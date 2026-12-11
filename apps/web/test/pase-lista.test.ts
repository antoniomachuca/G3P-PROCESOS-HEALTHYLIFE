import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { test } from "node:test";
import { ApiError, cargarPaseLista, marcarAsistencia } from "../src/api";
import { VistaPanelPaseLista } from "../src/components/PanelPaseLista";
import type { ParticipantePaseLista } from "../src/tipos";

const PARTICIPANTES: ParticipantePaseLista[] = [
  { reservaId: "ins_pendiente", usuarioId: "usr_001", estado: "confirmada", asistidaEn: null },
  { reservaId: "ins_asistida", usuarioId: "usr_002", estado: "asistida", asistidaEn: "2028-11-20T10:15:00+01:00" },
  { reservaId: "ins_ausente", usuarioId: "usr_003", estado: "no_presentado", asistidaEn: null },
];

function renderizar(estado: object, puedeMarcar = false): string {
  return renderToString(
    createElement(VistaPanelPaseLista, {
      estado,
      puedeMarcar,
      marcandoId: "",
      errorMarca: "",
      errorActualizacion: "",
      onMarcar: () => {},
      onReintentar: () => {},
    }),
  );
}

test("HU-20: el pase muestra estados de asistencia y solo habilita la acción durante el evento", () => {
  const estado = { tipo: "listo", participantes: PARTICIPANTES };
  const activo = renderizar(estado, true);
  assert.match(activo, /Pase de lista/);
  assert.match(activo, /Participante .*usr_001/);
  assert.match(activo, /Pendiente de asistencia/);
  assert.match(activo, /Marcar asistencia/);
  assert.match(activo, /Asistió/);
  assert.match(activo, /No presentado/);
  assert.doesNotMatch(activo, /El pase de lista se habilita durante/);

  const fueraDeHorario = renderizar(estado);
  assert.match(fueraDeHorario, /El pase de lista se habilita durante el horario/);
  assert.match(fueraDeHorario, /disabled=""/);
});

test("HU-20: el roster vacío y los errores ofrecen estados visibles", () => {
  const vacio = renderizar({ tipo: "listo", participantes: [] });
  assert.match(vacio, /No hay participantes inscritos/);

  const error = renderizar({ tipo: "error", mensaje: "No autorizado" });
  assert.match(error, /role="alert"/);
  assert.match(error, /No autorizado/);
  assert.match(error, /Reintentar/);
});

test("HU-20: cargar el roster usa el endpoint protegido por X-User-Id", async () => {
  const fetchOriginal = globalThis.fetch;
  let url = "";
  let usuario = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    url = String(input);
    usuario = (init?.headers as Record<string, string>)["X-User-Id"];
    return new Response(JSON.stringify({ participantes: PARTICIPANTES }), { status: 200 });
  }) as typeof fetch;
  try {
    const participantes = await cargarPaseLista("evt/1", "usr_organizador");
    assert.equal(url, "/api/v1/events/evt%2F1/attendance");
    assert.equal(usuario, "usr_organizador");
    assert.deepEqual(participantes, PARTICIPANTES);
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

test("HU-20: marcar asistencia usa PATCH y conserva la marca temporal devuelta por la API", async () => {
  const fetchOriginal = globalThis.fetch;
  let url = "";
  let metodo = "";
  let usuario = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    url = String(input);
    metodo = init?.method ?? "GET";
    usuario = (init?.headers as Record<string, string>)["X-User-Id"];
    return new Response(
      JSON.stringify({
        reserva: {
          id: "ins_001",
          usuarioId: "usr_001",
          estado: "asistida",
          asistidaEn: "2028-11-20T10:15:00+01:00",
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;
  try {
    const participante = await marcarAsistencia("evt_1", "ins_001", "usr_organizador");
    assert.equal(url, "/api/v1/events/evt_1/reservations/ins_001/attendance");
    assert.equal(metodo, "PATCH");
    assert.equal(usuario, "usr_organizador");
    assert.equal(participante.estado, "asistida");
    assert.equal(participante.asistidaEn, "2028-11-20T10:15:00+01:00");
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

test("HU-20: errores HTTP del roster se devuelven al usuario", async () => {
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ mensaje: "Solo el organizador puede pasar lista" }), {
    status: 403,
  })) as typeof fetch;
  try {
    await assert.rejects(cargarPaseLista("evt_1", "usr_ajeno"), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 403);
      assert.match(error.message, /Solo el organizador/);
      return true;
    });
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

test("HU-20: una respuesta exitosa con formato inválido no se presenta como roster vacío", async () => {
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({}), { status: 200 })) as typeof fetch;
  try {
    await assert.rejects(cargarPaseLista("evt_1", "usr_organizador"), /formato válido/);
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});
