import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ApiError, descargarCalendario } from "../src/api";
import {
  TEXTO_ERROR_EXPORTAR_CALENDARIO,
  TEXTO_EXPORTANDO_CALENDARIO,
  TEXTO_EXPORTAR_CALENDARIO,
  TEXTO_GOOGLE_CALENDAR,
  exportarCalendario,
  guardarArchivo,
  nombreArchivoIcs,
  puedeExportarCalendario,
  urlGoogleCalendar,
} from "../src/calendario";
import { BotonExportarCalendario, VistaBotonExportarCalendario } from "../src/components/BotonExportarCalendario";
import { PanelAccionesEvento } from "../src/components/PanelAccionesEvento";
import { VistaPanelMisActividades } from "../src/components/PanelMisActividades";
import type { Evento } from "../src/tipos";

function evento(cambios: Partial<Evento> = {}): Evento {
  return {
    id: "evt_yoga",
    titulo: "Yoga al aire libre",
    deporte: "yoga",
    nivel: "iniciacion",
    descripcion: "Sesión suave",
    inicio: "2027-07-15T09:30:00+02:00",
    fin: "2027-07-15T10:45:00+02:00",
    lugar: {
      nombre: "Jardines del campus",
      puntoEncuentro: "Fuente central",
      municipio: "Aranjuez",
      direccion: "Campus de Aranjuez",
      lat: 40.03,
      lng: -3.6,
    },
    aforoMaximo: 10,
    plazasDisponibles: 5,
    material: ["Esterilla"],
    estado: "abierta",
    organizadorId: "usr_mock_001",
    communityGroupId: null,
    routineId: null,
    ...cambios,
  };
}

test("HU-19: el botón solo se ofrece con plaza confirmada en un evento abierto y fuera del histórico", () => {
  assert.equal(puedeExportarCalendario(evento(), { estado: "confirmada" }), true);
  assert.equal(puedeExportarCalendario(evento(), { estado: "en_espera" }), false);
  assert.equal(puedeExportarCalendario(evento(), undefined), false);
  assert.equal(puedeExportarCalendario(evento({ estado: "cancelada" }), { estado: "confirmada" }), false);
  assert.equal(puedeExportarCalendario(evento({ estado: "finalizada" }), { estado: "confirmada" }), false);
  assert.equal(puedeExportarCalendario(evento(), { estado: "confirmada" }, true), false);
});

test("HU-19: la vista del botón muestra los estados inactivo, descargando y error", () => {
  const props = { tituloEvento: "Yoga al aire libre", urlGoogle: urlGoogleCalendar(evento()), onExportar: () => {} };

  const inactivo = renderToString(createElement(VistaBotonExportarCalendario, { ...props, estado: "inactivo" }));
  assert.match(inactivo, new RegExp(TEXTO_EXPORTAR_CALENDARIO));
  assert.match(inactivo, new RegExp(TEXTO_GOOGLE_CALENDAR));
  assert.match(inactivo, /target="_blank"/);
  assert.match(inactivo, /rel="noopener noreferrer"/);
  assert.doesNotMatch(inactivo, /disabled/);
  assert.doesNotMatch(inactivo, /role="alert"/);

  const descargando = renderToString(createElement(VistaBotonExportarCalendario, { ...props, estado: "descargando" }));
  assert.match(descargando, new RegExp(TEXTO_EXPORTANDO_CALENDARIO));
  assert.match(descargando, /disabled=""/);

  const error = renderToString(createElement(VistaBotonExportarCalendario, { ...props, estado: "error" }));
  assert.match(error, /role="alert"/);
  assert.match(error, new RegExp(TEXTO_ERROR_EXPORTAR_CALENDARIO.replace(".", "\\.")));
  assert.doesNotMatch(error, /disabled/);
});

test("HU-19: en Mis actividades cada tarjeta lleva el botón fuera del botón de la tarjeta", () => {
  const html = renderToString(
    createElement(VistaPanelMisActividades, {
      estado: { tipo: "listo", eventos: [evento()] },
      onAbrir: () => {},
      onReintentar: () => {},
      onExplorarCatalogo: () => {},
      usuarioId: "usr_mock_010",
    }),
  );
  assert.match(html, new RegExp(TEXTO_EXPORTAR_CALENDARIO));
  // El botón de exportar es hermano del botón de la tarjeta, no está anidado dentro.
  const tarjeta = html.slice(html.indexOf('class="mi-actividad__boton"'));
  assert.ok(tarjeta.indexOf("</button>") < tarjeta.indexOf("boton--exportar"));

  const sinUsuario = renderToString(
    createElement(VistaPanelMisActividades, {
      estado: { tipo: "listo", eventos: [evento()] },
      onAbrir: () => {},
      onReintentar: () => {},
      onExplorarCatalogo: () => {},
    }),
  );
  assert.doesNotMatch(sinUsuario, new RegExp(TEXTO_EXPORTAR_CALENDARIO));
});

test("HU-19: descargarCalendario envía X-User-Id y devuelve el .ics; si falla, propaga el mensaje de la API", async () => {
  const ics = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";
  const fetchOk = mock.method(globalThis, "fetch", async () =>
    new Response(ics, { status: 200, headers: { "Content-Type": "text/calendar; charset=utf-8" } }),
  );
  try {
    const blob = await descargarCalendario("evt yoga", "usr_mock_010");
    assert.equal(await blob.text(), ics);
    const [url, opciones] = fetchOk.mock.calls[0].arguments as [string, RequestInit];
    assert.equal(url, "/api/v1/events/evt%20yoga/calendar.ics");
    assert.deepEqual(opciones.headers, { "X-User-Id": "usr_mock_010" });
  } finally {
    fetchOk.mock.restore();
  }

  const fetchError = mock.method(globalThis, "fetch", async () =>
    Response.json({ mensaje: "Solo puedes exportar actividades con plaza confirmada" }, { status: 403 }),
  );
  try {
    await assert.rejects(descargarCalendario("evt_yoga", "usr_mock_011"), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 403);
      assert.equal(error.message, "Solo puedes exportar actividades con plaza confirmada");
      return true;
    });
  } finally {
    fetchError.mock.restore();
  }
});

test("HU-19: exportarCalendario guarda el archivo con el nombre de la API; Google Calendar lleva las fechas en UTC", async () => {
  const guardados: Array<{ texto: string; nombre: string }> = [];
  await exportarCalendario(evento(), "usr_mock_010", {
    descargar: async (eventoId, usuarioId) => new Blob([`${eventoId}|${usuarioId}`]),
    guardar: (blob, nombre) => {
      void blob.text().then((texto) => guardados.push({ texto, nombre }));
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(guardados, [{ texto: "evt_yoga|usr_mock_010", nombre: "healthy-life-yoga-al-aire-libre.ics" }]);
  assert.equal(nombreArchivoIcs({ titulo: "Pádel: iniciación (campus)" }), "healthy-life-padel-iniciacion-campus.ics");

  const url = new URL(urlGoogleCalendar(evento()));
  assert.equal(url.origin + url.pathname, "https://calendar.google.com/calendar/render");
  assert.equal(url.searchParams.get("action"), "TEMPLATE");
  assert.equal(url.searchParams.get("text"), "Yoga al aire libre");
  // 09:30 y 10:45 en Madrid (horario de verano, +02:00) son 07:30 y 08:45 UTC.
  assert.equal(url.searchParams.get("dates"), "20270715T073000Z/20270715T084500Z");
  assert.equal(url.searchParams.get("location"), "Jardines del campus, Campus de Aranjuez, Aranjuez");
  assert.equal(url.searchParams.get("details"), "Punto de encuentro: Fuente central\nMaterial: Esterilla");
});

// --- G3P-126: pruebas de la exportación a calendario ---------------------------------

test("ST3: en la ficha del histórico (solo lectura) el botón no llega a renderizarse", () => {
  const boton = createElement(BotonExportarCalendario, { evento: evento(), usuarioId: "usr_mock_010" });
  const historico = renderToString(createElement(PanelAccionesEvento, { soloLectura: true }, boton));
  assert.doesNotMatch(historico, new RegExp(TEXTO_EXPORTAR_CALENDARIO));
  const activa = renderToString(createElement(PanelAccionesEvento, { soloLectura: false }, boton));
  assert.match(activa, new RegExp(TEXTO_EXPORTAR_CALENDARIO));
});

test("ST3: con fechas ilegibles se mantiene el botón del .ics pero no se ofrece Google Calendar", () => {
  const html = renderToString(
    createElement(BotonExportarCalendario, { evento: evento({ inicio: "sin fecha" }), usuarioId: "usr_mock_010" }),
  );
  assert.match(html, new RegExp(TEXTO_EXPORTAR_CALENDARIO));
  assert.doesNotMatch(html, new RegExp(TEXTO_GOOGLE_CALENDAR));
  assert.throws(() => urlGoogleCalendar(evento({ fin: "mañana" })), /Fecha no válida/);
});

test("ST3: Google Calendar sin material dice «No hace falta material específico»", () => {
  const url = new URL(urlGoogleCalendar(evento({ material: [] })));
  assert.equal(url.searchParams.get("details"), "Punto de encuentro: Fuente central\nNo hace falta material específico");
});

test("ST3: descargarCalendario usa un mensaje por defecto si el error no trae JSON y propaga los fallos de red", async () => {
  const sinJson = mock.method(globalThis, "fetch", async () => new Response("Bad Gateway", { status: 502 }));
  try {
    await assert.rejects(descargarCalendario("evt_yoga", "usr_mock_010"), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 502);
      assert.equal(error.message, "No se ha podido exportar el evento.");
      return true;
    });
  } finally {
    sinJson.mock.restore();
  }

  const red = mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  try {
    await assert.rejects(descargarCalendario("evt_yoga", "usr_mock_010"), TypeError);
  } finally {
    red.mock.restore();
  }
});

test("ST3: si la descarga falla, exportarCalendario lo propaga y no guarda ningún archivo", async () => {
  let guardados = 0;
  await assert.rejects(
    exportarCalendario(evento(), "usr_mock_011", {
      descargar: async () => {
        throw new ApiError(403, "Solo puedes exportar actividades con plaza confirmada");
      },
      guardar: () => {
        guardados++;
      },
    }),
    ApiError,
  );
  assert.equal(guardados, 0);
});

test("ST3: guardarArchivo descarga con un enlace temporal y libera la URL del Blob", async (t) => {
  const crear = t.mock.method(URL, "createObjectURL", () => "blob:http://localhost/ics-1");
  const revocar = t.mock.method(URL, "revokeObjectURL", () => {});
  const eventos: string[] = [];
  const enlace = {
    href: "",
    download: "",
    rel: "",
    style: { display: "" },
    click: () => eventos.push(`click ${enlace.download} ${enlace.href}`),
    remove: () => eventos.push("remove"),
  };
  const doc = {
    createElement: (etiqueta: string) => {
      assert.equal(etiqueta, "a");
      return enlace;
    },
    body: { appendChild: () => eventos.push("append") },
  } as unknown as Document;

  const blob = new Blob(["BEGIN:VCALENDAR\r\n"], { type: "text/calendar" });
  guardarArchivo(blob, "healthy-life-yoga-al-aire-libre.ics", doc);

  assert.equal(crear.mock.calls[0].arguments[0], blob);
  assert.deepEqual(eventos, ["append", "click healthy-life-yoga-al-aire-libre.ics blob:http://localhost/ics-1", "remove"]);
  assert.equal(enlace.style.display, "none");
  // La URL se libera después, para no cortar la descarga que acaba de empezar.
  assert.equal(revocar.mock.callCount(), 0);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(revocar.mock.calls[0].arguments, ["blob:http://localhost/ics-1"]);
});
