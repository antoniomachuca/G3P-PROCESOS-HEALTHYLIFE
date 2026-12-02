import { resolverUbicacion, type Ubicacion } from "../domain/ubicaciones.ts";

/** Radio máximo que acepta la API. Por encima ya no es "cerca de mí", es toda la comunidad. */
export const RADIO_MAXIMO_KM = 100;

export type CodigoErrorBusqueda = "ubicacion_requerida" | "ubicacion_desconocida" | "radio_invalido";

export type BusquedaUbicacion =
  | { tipo: "sin_busqueda" }
  | { tipo: "ok"; ubicacion: Ubicacion; radioKm: number }
  | { tipo: "error"; cuerpo: { codigo: CodigoErrorBusqueda; mensaje: string } };

function error(codigo: CodigoErrorBusqueda, mensaje: string): BusquedaUbicacion {
  return { tipo: "error", cuerpo: { codigo, mensaje } };
}

/** Acepta "5", "5.5" y "5,5". Devuelve NaN si no es un número limpio. */
function leerRadio(texto: string): number {
  const limpio = texto.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(limpio) ? Number(limpio) : Number.NaN;
}

/**
 * Lee ?ubicacion= y ?radioKm= de GET /api/v1/events.
 * Sin ninguno de los dos no hay búsqueda por ubicación y el catálogo se comporta como siempre.
 * Los errores se devuelven con un `codigo` estable para que la interfaz distinga el caso.
 */
export function leerBusquedaUbicacion(params: URLSearchParams): BusquedaUbicacion {
  const textoUbicacion = params.get("ubicacion")?.trim() ?? "";
  const textoRadio = params.get("radioKm")?.trim() ?? "";

  if (!textoUbicacion && !textoRadio) {
    return { tipo: "sin_busqueda" };
  }
  if (!textoUbicacion) {
    return error("ubicacion_requerida", "Indica un municipio o un código postal para buscar por distancia");
  }

  const ubicacion = resolverUbicacion(textoUbicacion);
  if (!ubicacion) {
    return error("ubicacion_desconocida", `No reconocemos la ubicación «${textoUbicacion}». Prueba con otro municipio o código postal`);
  }

  const radioKm = leerRadio(textoRadio);
  if (!Number.isFinite(radioKm) || radioKm <= 0 || radioKm > RADIO_MAXIMO_KM) {
    return error("radio_invalido", `El radio debe ser un número de km mayor que 0 y de hasta ${RADIO_MAXIMO_KM}`);
  }

  return { tipo: "ok", ubicacion, radioKm };
}
