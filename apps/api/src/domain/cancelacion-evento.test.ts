import assert from "node:assert/strict";
import { test } from "node:test";
import {
  asegurarCancelable,
  ErrorDeCancelacion,
  LONGITUD_MAXIMA_MOTIVO,
  validarMotivoCancelacion,
  type CodigoErrorCancelacion,
} from "./cancelacion-evento.ts";

// HU-09 / G3P-82: un evento finalizado no se puede cancelar (reglas de dominio).

const ORGANIZADOR = "usr_mock_001";
const AHORA = new Date("2026-12-02T12:00:00+01:00");
const FUTURO = { organizadorId: ORGANIZADOR, estado: "abierta" as const, fin: "2026-12-02T13:00:00+01:00" };

function codigoDe(accion: () => unknown): CodigoErrorCancelacion | undefined {
  try {
    accion();
    return undefined;
  } catch (error) {
    assert.ok(error instanceof ErrorDeCancelacion);
    return error.codigo;
  }
}

test("deja cancelar un evento abierto que aún no ha terminado", () => {
  assert.equal(codigoDe(() => asegurarCancelable(FUTURO, ORGANIZADOR, AHORA)), undefined);
  // Un milisegundo antes del fin todavía se puede.
  assert.equal(codigoDe(() => asegurarCancelable({ ...FUTURO, fin: "2026-12-02T12:00:00.001+01:00" }, ORGANIZADOR, AHORA)), undefined);
});

test("un evento en curso (ya empezado pero sin terminar) sigue siendo cancelable", () => {
  assert.equal(codigoDe(() => asegurarCancelable({ ...FUTURO, fin: "2026-12-02T12:30:00+01:00" }, ORGANIZADOR, AHORA)), undefined);
});

test("en el instante exacto del fin el evento ya cuenta como finalizado", () => {
  assert.equal(codigoDe(() => asegurarCancelable({ ...FUTURO, fin: "2026-12-02T12:00:00+01:00" }, ORGANIZADOR, AHORA)), "finalizada");
});

test("el mismo instante con otro offset también cuenta como finalizado", () => {
  assert.equal(codigoDe(() => asegurarCancelable({ ...FUTURO, fin: "2026-12-02T11:00:00Z" }, ORGANIZADOR, AHORA)), "finalizada");
});

test("rechaza un evento cuyo fin ya pasó aunque su estado diga «abierta»", () => {
  assert.equal(codigoDe(() => asegurarCancelable({ ...FUTURO, fin: "2026-12-01T10:00:00+01:00" }, ORGANIZADOR, AHORA)), "finalizada");
});

test("rechaza un evento con estado «finalizada» aunque su fin sea futuro", () => {
  assert.equal(codigoDe(() => asegurarCancelable({ ...FUTURO, estado: "finalizada" }, ORGANIZADOR, AHORA)), "finalizada");
});

test("una fecha de fin ilegible cuenta como finalizada", () => {
  assert.equal(codigoDe(() => asegurarCancelable({ ...FUTURO, fin: "no-es-fecha" }, ORGANIZADOR, AHORA)), "finalizada");
});

test("un evento cancelado y pasado informa de que ya estaba cancelado", () => {
  assert.equal(
    codigoDe(() => asegurarCancelable({ ...FUTURO, estado: "cancelada", fin: "2026-12-01T10:00:00+01:00" }, ORGANIZADOR, AHORA)),
    "ya_cancelada",
  );
});

test("la autoría se comprueba antes que la fecha: un tercero no averigua si el evento terminó", () => {
  assert.equal(codigoDe(() => asegurarCancelable({ ...FUTURO, estado: "finalizada" }, "usr_mock_999", AHORA)), "no_organizador");
  assert.equal(codigoDe(() => asegurarCancelable(FUTURO, "   ", AHORA)), "sin_usuario");
  assert.equal(codigoDe(() => asegurarCancelable(FUTURO, `  ${ORGANIZADOR} `, AHORA)), undefined);
});

test("valida y limpia el motivo", () => {
  assert.equal(validarMotivoCancelacion({ motivo: "  Lluvia  " }), "Lluvia");
  assert.equal(validarMotivoCancelacion({ motivo: "x".repeat(LONGITUD_MAXIMA_MOTIVO) }).length, LONGITUD_MAXIMA_MOTIVO);
  for (const cuerpo of [null, [], "Lluvia", {}, { motivo: "" }, { motivo: 7 }, { motivo: "x".repeat(LONGITUD_MAXIMA_MOTIVO + 1) }]) {
    assert.equal(codigoDe(() => validarMotivoCancelacion(cuerpo)), "motivo_invalido", JSON.stringify(cuerpo));
  }
});
