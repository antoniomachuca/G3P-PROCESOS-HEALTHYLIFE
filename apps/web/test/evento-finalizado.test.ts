import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { ApiError, cancelarEvento } from "../src/api";
import {
  ESPERA_MAXIMA_TEMPORIZADOR,
  MENSAJE_EVENTO_FINALIZADO,
  estadoOpcionCancelacion,
  eventoFinalizado,
  msHastaFinalizar,
} from "../src/cancelacion-evento";
import { BotonCancelarEvento, type BotonCancelarEventoProps } from "../src/components/BotonCancelarEvento";
import type { Evento } from "../src/tipos";

// HU-09 / G3P-82: una actividad finalizada no se puede cancelar (criterio 2 de HU-09).

const FIN = "2026-12-05T10:30:00+01:00";
const FIN_MS = Date.parse(FIN);

const EVENTO: Evento = {
  id: "evt_hu09_082",
  titulo: "Yoga al aire libre",
  deporte: "yoga",
  nivel: "iniciacion",
  descripcion: "Sesión de una hora",
  inicio: "2026-12-05T09:30:00+01:00",
  fin: FIN,
  lugar: { nombre: "Jardín", puntoEncuentro: "Fuente", municipio: "Fuenlabrada", direccion: "Camino del Molino 5", lat: 40.28, lng: -3.82 },
  aforoMaximo: 10,
  plazasDisponibles: 4,
  material: ["Esterilla"],
  estado: "abierta",
  organizadorId: "usr_mock_010",
  communityGroupId: null,
  routineId: null,
};

describe("G3P-82: límite exacto del fin", () => {
  it("un milisegundo antes del fin aún se puede cancelar; en el fin ya no (igual que la API)", () => {
    assert.deepEqual(estadoOpcionCancelacion(EVENTO, FIN_MS - 1), { habilitada: true });
    assert.equal(eventoFinalizado(EVENTO, FIN_MS), true);
    assert.deepEqual(estadoOpcionCancelacion(EVENTO, FIN_MS), { habilitada: false, razon: MENSAJE_EVENTO_FINALIZADO });
  });

  it("una actividad en curso (empezada y sin terminar) sigue siendo cancelable", () => {
    assert.deepEqual(estadoOpcionCancelacion(EVENTO, Date.parse(EVENTO.inicio) + 1), { habilitada: true });
  });
});

describe("G3P-82: msHastaFinalizar", () => {
  it("devuelve lo que falta hasta el fin", () => {
    assert.equal(msHastaFinalizar(EVENTO, FIN_MS - 5_000), 5_000);
  });

  it("devuelve null si ya está finalizada", () => {
    assert.equal(msHastaFinalizar(EVENTO, FIN_MS), null);
    assert.equal(msHastaFinalizar({ ...EVENTO, estado: "finalizada" }, FIN_MS - 5_000), null);
    assert.equal(msHastaFinalizar({ ...EVENTO, fin: "no-es-fecha" }, 0), null);
  });

  it("no supera el máximo de setTimeout aunque el fin quede muy lejos", () => {
    assert.equal(msHastaFinalizar(EVENTO, FIN_MS - 60 * 24 * 3600 * 1000), ESPERA_MAXIMA_TEMPORIZADOR);
  });
});

/** Arnés de hooks para BotonCancelarEvento: guarda el estado, ejecuta los efectos y sus limpiezas. */
function arnesBoton(props: BotonCancelarEventoProps) {
  const estado: unknown[] = [];
  let limpieza: void | (() => void);
  let depsPrevias: unknown[] | undefined;
  let indice = 0;
  let efecto: { fn: () => void | (() => void); deps: unknown[] } | undefined;
  const dispatcher = {
    useState<T>(inicial: T) {
      const i = indice++;
      if (i >= estado.length) estado.push(inicial);
      const set = (v: T | ((previo: T) => T)) => {
        estado[i] = typeof v === "function" ? (v as (previo: T) => T)(estado[i] as T) : v;
      };
      return [estado[i] as T, set] as const;
    },
    useEffect(fn: () => void | (() => void), deps: unknown[]) {
      efecto = { fn, deps };
    },
  };
  const render = () => {
    indice = 0;
    (React as any).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher.current = dispatcher;
    const vdom = BotonCancelarEvento(props) as React.ReactElement;
    const cambiado = !depsPrevias || efecto!.deps.some((d, i) => !Object.is(d, depsPrevias![i]));
    if (cambiado) {
      if (typeof limpieza === "function") limpieza();
      limpieza = efecto!.fn();
      depsPrevias = efecto!.deps;
    }
    return vdom;
  };
  return { render, estado };
}

function buscar(nodo: any, cumple: (n: any) => boolean): any[] {
  if (nodo == null || typeof nodo !== "object") return [];
  if (Array.isArray(nodo)) return nodo.flatMap((n) => buscar(n, cumple));
  return [...(cumple(nodo) ? [nodo] : []), ...buscar(nodo.props?.children, cumple)];
}

const botonCancelar = (vdom: any) => buscar(vdom, (n) => n.type === "button")[0];
const modal = (vdom: any) => buscar(vdom, (n) => typeof n.type === "function" && n.type.name === "ModalCancelacionEvento")[0];

describe("G3P-82: la ficha abierta se bloquea sola al llegar el fin", () => {
  afterEach(() => mock.timers.reset());

  it("el botón pasa a desactivado y el modal abierto se cierra cuando la actividad termina", () => {
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: FIN_MS - 60_000 });
    const { render } = arnesBoton({ evento: EVENTO, onCancelar: async () => {} });

    let vdom = render();
    assert.equal(botonCancelar(vdom).props.disabled, false);
    botonCancelar(vdom).props.onClick();
    vdom = render();
    assert.equal(modal(vdom).props.abierto, true);

    mock.timers.tick(59_999);
    vdom = render();
    assert.equal(botonCancelar(vdom).props.disabled, false, "un instante antes del fin sigue activo");

    mock.timers.tick(1);
    vdom = render();
    assert.equal(botonCancelar(vdom).props.disabled, true);
    assert.equal(botonCancelar(vdom).props.title, MENSAJE_EVENTO_FINALIZADO);
    assert.equal(modal(vdom).props.abierto, false, "el modal no deja confirmar una actividad ya terminada");
  });

  it("si el fin queda más lejos que el tope de setTimeout, el temporizador se reprograma", () => {
    const lejos = FIN_MS - ESPERA_MAXIMA_TEMPORIZADOR - 1_000;
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: lejos });
    const { render } = arnesBoton({ evento: EVENTO, onCancelar: async () => {} });

    render();
    mock.timers.tick(ESPERA_MAXIMA_TEMPORIZADOR);
    assert.equal(botonCancelar(render()).props.disabled, false, "aún falta un segundo");

    mock.timers.tick(1_000);
    assert.equal(botonCancelar(render()).props.disabled, true);
  });

  it("con una fecha de referencia fija no programa temporizadores", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    let programados = 0;
    const original = globalThis.setTimeout;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => { programados++; return original(...args); }) as typeof setTimeout;
    try {
      arnesBoton({ evento: EVENTO, onCancelar: async () => {}, fechaReferencia: FIN_MS - 60_000 }).render();
    } finally {
      globalThis.setTimeout = original;
    }
    assert.equal(programados, 0);
  });
});

describe("G3P-82: respuesta 409 de la API", () => {
  const fetchOriginal = globalThis.fetch;
  afterEach(() => { globalThis.fetch = fetchOriginal; });

  function responderCon(status: number, cuerpo: unknown) {
    globalThis.fetch = (async () => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  }

  it("si la actividad terminó mientras el modal estaba abierto, muestra el mensaje de la API", async () => {
    responderCon(409, { mensaje: "La actividad ya ha finalizado y no se puede cancelar" });
    await assert.rejects(cancelarEvento(EVENTO.id, "Lluvia", "usr_mock_010"), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.equal(error.message, "La actividad ya ha finalizado y no se puede cancelar");
      return true;
    });
  });

  it("un 409 sin mensaje usa un texto por defecto comprensible", async () => {
    responderCon(409, {});
    await assert.rejects(cancelarEvento(EVENTO.id, "Lluvia", "usr_mock_010"), {
      message: "La actividad ya ha finalizado o ya estaba cancelada.",
    });
  });
});
