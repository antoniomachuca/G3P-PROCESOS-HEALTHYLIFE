import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { cargarNotificaciones } from "../src/api";
import {
  BotonAvisos,
  INTERVALO_SONDEO_AVISOS_MS,
  TEXTO_ERROR_AVISOS,
  TEXTO_SIN_AVISOS,
  TEXTO_SIN_MATERIAL,
  VistaPanelNotificaciones,
  contarAvisos,
  estadoDesdeNotificaciones,
  etiquetaBotonAvisos,
  fechaHoraAviso,
  iniciarSondeoAvisos,
  pedirAvisos,
  textoBotonAvisos,
  type EstadoPanelNotificaciones,
} from "../src/components/PanelNotificaciones";
import type { Notificacion } from "../src/tipos";

// Los datos de prueba salen del contrato, así el tipo de la web y el mock de la API no se separan.
const contrato = JSON.parse(
  readFileSync(new URL("../../../contracts/notificaciones.ejemplo.json", import.meta.url), "utf8"),
) as { notificaciones: Notificacion[] };
const [padel, bici] = contrato.notificaciones;

function pintar(estado: EstadoPanelNotificaciones): string {
  return renderToString(createElement(VistaPanelNotificaciones, { estado, onReintentar: () => {}, onCerrar: () => {} }));
}

/** renderToString escapa comillas y separa nodos de texto con <!-- -->; se limpia para buscar textos. */
function texto(html: string): string {
  return html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
}

test("HU-18: el estado cargando avisa sin pantalla en blanco", () => {
  const html = texto(pintar({ tipo: "cargando" }));
  assert.match(html, /role="status"[^>]*>Cargando tus avisos\.\.\./);
  assert.doesNotMatch(html, /<li/);
});

test("HU-18: el estado de error muestra el mensaje exacto y un botón para reintentar", () => {
  const html = texto(pintar({ tipo: "error" }));
  assert.match(html, /role="alert"/);
  assert.ok(html.includes(`<p>${TEXTO_ERROR_AVISOS}</p>`));
  assert.equal(TEXTO_ERROR_AVISOS, "No se han podido cargar tus avisos.");
  assert.match(html, /<button[^>]*>Reintentar<\/button>/);
});

test("HU-18: sin recordatorios muestra «No tienes recordatorios pendientes»", () => {
  const html = texto(pintar({ tipo: "vacio" }));
  assert.equal(TEXTO_SIN_AVISOS, "No tienes recordatorios pendientes");
  assert.ok(html.includes(`<p>${TEXTO_SIN_AVISOS}</p>`));
  assert.doesNotMatch(html, /<li/);
});

test("HU-18: con recordatorios pinta título, fecha y hora, punto de encuentro, lugar y material de cada uno, en orden", () => {
  const html = texto(pintar({ tipo: "listo", notificaciones: [padel, bici] }));
  assert.equal((html.match(/<li/g) ?? []).length, 2);
  assert.ok(html.indexOf(padel.titulo) < html.indexOf(bici.titulo), "respeta el orden de la API");

  assert.ok(html.includes("Recordatorio: Pádel de iniciación en el campus"));
  assert.ok(html.includes("Domingo, 18 de octubre · 10:00"));
  assert.ok(html.includes("Entrada del pabellón, campus de Alcorcón"));
  assert.ok(html.includes("Pistas de pádel"));
  assert.ok(html.includes("Pala, Zapatillas de pista"));

  assert.ok(html.includes("Domingo, 18 de octubre · 18:30"));
  assert.ok(html.includes("Aparcamiento de bicicletas"));
  assert.ok(html.includes("Campus de Fuenlabrada"));
});

test("HU-18: si el evento no pide material se lee «No hace falta material específico»", () => {
  assert.equal(TEXTO_SIN_MATERIAL, "No hace falta material específico");
  const soloBici = texto(pintar({ tipo: "listo", notificaciones: [bici] }));
  assert.ok(soloBici.includes(`<dd>${TEXTO_SIN_MATERIAL}</dd>`));
  const soloPadel = texto(pintar({ tipo: "listo", notificaciones: [padel] }));
  assert.ok(!soloPadel.includes(TEXTO_SIN_MATERIAL), "con material no sale el texto de vacío");
});

test("HU-18: la hora se muestra en hora de Madrid aunque la API la mande en UTC", () => {
  // 08:00 UTC en octubre (horario de verano) son las 10:00 en Madrid; en enero, 09:00 UTC son las 10:00.
  assert.equal(fechaHoraAviso("2026-10-18T08:00:00Z"), "Domingo, 18 de octubre · 10:00");
  assert.equal(fechaHoraAviso("2027-01-16T09:00:00Z"), "Sábado, 16 de enero · 10:00");
});

test("HU-18: la lista vacía de la API se convierte en el estado vacío, no en una lista sin elementos", () => {
  assert.deepEqual(estadoDesdeNotificaciones([]), { tipo: "vacio" });
  assert.deepEqual(estadoDesdeNotificaciones([padel]), { tipo: "listo", notificaciones: [padel] });
});

test("HU-18: el botón dice «Avisos (N)» con recordatorios y «Avisos» sin número si no hay", () => {
  assert.equal(textoBotonAvisos(contarAvisos({ tipo: "listo", notificaciones: [padel, bici] })), "Avisos (2)");
  assert.equal(textoBotonAvisos(contarAvisos({ tipo: "listo", notificaciones: [padel] })), "Avisos (1)");
  assert.equal(textoBotonAvisos(contarAvisos({ tipo: "vacio" })), "Avisos");
  assert.equal(textoBotonAvisos(contarAvisos({ tipo: "cargando" })), "Avisos");
  assert.equal(textoBotonAvisos(contarAvisos({ tipo: "error" })), "Avisos");
  assert.equal(etiquetaBotonAvisos(2), "Avisos: 2 recordatorios pendientes");
  assert.equal(etiquetaBotonAvisos(1), "Avisos: 1 recordatorio pendiente");
  assert.equal(etiquetaBotonAvisos(0), "Avisos: sin recordatorios pendientes");
});

test("HU-18: el sondeo pide los avisos al empezar, cada 60 s después y para al limpiar", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const cargar = mock.fn();

  const detener = iniciarSondeoAvisos(cargar);
  assert.equal(INTERVALO_SONDEO_AVISOS_MS, 60_000);
  assert.equal(cargar.mock.callCount(), 1, "carga nada más entrar");

  t.mock.timers.tick(59_999);
  assert.equal(cargar.mock.callCount(), 1, "no vuelve a pedir antes de 60 s");
  t.mock.timers.tick(1);
  assert.equal(cargar.mock.callCount(), 2, "vuelve a pedir a los 60 s");
  t.mock.timers.tick(60_000);
  assert.equal(cargar.mock.callCount(), 3);

  detener();
  t.mock.timers.tick(180_000);
  assert.equal(cargar.mock.callCount(), 3, "tras desmontar no queda ningún temporizador vivo");
});

test("HU-18: cargarNotificaciones llama a GET /api/v1/me/notifications con X-User-Id y falla ante un error", async () => {
  const fetchOriginal = globalThis.fetch;
  let url = "";
  let usuario: string | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    url = String(input);
    usuario = new Headers(init?.headers).get("X-User-Id");
    return new Response(JSON.stringify({ notificaciones: [padel] }), { status: 200 });
  }) as typeof fetch;
  try {
    assert.deepEqual(await cargarNotificaciones("usr_mock_010"), [padel]);
    assert.equal(url, "/api/v1/me/notifications");
    assert.equal(usuario, "usr_mock_010");

    globalThis.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch;
    await assert.rejects(cargarNotificaciones("usr_mock_010"), { message: TEXTO_ERROR_AVISOS });
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

function pintarBoton(estado: EstadoPanelNotificaciones, activo = false): string {
  return texto(renderToString(createElement(BotonAvisos, { estado, activo, onAbrir: () => {} })));
}

test("HU-18: al abrir la web con recordatorios, el botón de la navegación pinta «Avisos (N)» y su aria-label", () => {
  const con2 = pintarBoton({ tipo: "listo", notificaciones: [padel, bici] });
  assert.match(con2, /<button[^>]*>Avisos \(2\)<\/button>/);
  assert.match(con2, /aria-label="Avisos: 2 recordatorios pendientes"/);
  assert.match(con2, /aria-expanded="false"/);

  const con1 = pintarBoton({ tipo: "listo", notificaciones: [padel] });
  assert.match(con1, /<button[^>]*>Avisos \(1\)<\/button>/);
  assert.match(con1, /aria-label="Avisos: 1 recordatorio pendiente"/);

  for (const estado of [{ tipo: "vacio" }, { tipo: "cargando" }, { tipo: "error" }] as const) {
    const html = pintarBoton(estado);
    assert.match(html, /<button[^>]*>Avisos<\/button>/, `sin número en ${estado.tipo}`);
    assert.match(html, /aria-label="Avisos: sin recordatorios pendientes"/);
  }

  const abierto = pintarBoton({ tipo: "listo", notificaciones: [padel] }, true);
  assert.match(abierto, /class="navegacion__avisos navegacion__activo"/);
  assert.match(abierto, /aria-expanded="true"/);
});

test("HU-18: cuando a los 60 s la API trae otra lista, el número del botón se actualiza", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const respuestas: Notificacion[][] = [[padel], [padel, bici], []];
  let llamada = 0;
  const cargar = async () => respuestas[Math.min(llamada++, respuestas.length - 1)];

  let estado: EstadoPanelNotificaciones = { tipo: "cargando" };
  let pendiente: Promise<void> = Promise.resolve();
  // Mismo encadenado que useNotificaciones: sondeo → pedirAvisos → nuevo estado del botón.
  const detener = iniciarSondeoAvisos(() => {
    pendiente = pedirAvisos(cargar, (nuevo) => (estado = nuevo));
  });
  try {
    assert.match(pintarBoton(estado), />Avisos<\/button>/, "mientras carga no hay número");
    await pendiente;
    assert.match(pintarBoton(estado), />Avisos \(1\)<\/button>/, "primera carga al entrar");

    t.mock.timers.tick(INTERVALO_SONDEO_AVISOS_MS - 1);
    await pendiente;
    assert.match(pintarBoton(estado), />Avisos \(1\)<\/button>/, "antes de 60 s no cambia");

    t.mock.timers.tick(1);
    await pendiente;
    assert.match(pintarBoton(estado), />Avisos \(2\)<\/button>/, "a los 60 s sale el aviso nuevo");
    assert.match(pintarBoton(estado), /aria-label="Avisos: 2 recordatorios pendientes"/);

    t.mock.timers.tick(INTERVALO_SONDEO_AVISOS_MS);
    await pendiente;
    assert.match(pintarBoton(estado), />Avisos<\/button>/, "cuando los eventos empiezan, el número desaparece");
    assert.equal(llamada, 3);
  } finally {
    detener();
  }
});

test("HU-18: si una carga del sondeo falla, el botón vuelve a «Avisos» sin número", async () => {
  let estado: EstadoPanelNotificaciones = { tipo: "listo", notificaciones: [padel] };
  await pedirAvisos(async () => { throw new Error("red caída"); }, (nuevo) => (estado = nuevo));
  assert.deepEqual(estado, { tipo: "error" });
  assert.match(pintarBoton(estado), />Avisos<\/button>/);
});
