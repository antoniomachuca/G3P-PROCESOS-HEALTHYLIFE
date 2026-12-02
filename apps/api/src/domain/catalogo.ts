import { DEPORTES, NIVELES, type Deporte, type Evento, type Nivel } from "./modelo.ts";
import type { Ubicacion } from "./ubicaciones.ts";

export type CriteriosFiltroCatalogo = {
  deporte?: string | null;
  nivel?: string | null;
  campus?: string | null;
};

export function esDeporteValido(valor: string): valor is Deporte {
  return (DEPORTES as readonly string[]).includes(valor);
}

export function esNivelValido(valor: string): valor is Nivel {
  return (NIVELES as readonly string[]).includes(valor);
}

/**
 * Catálogo activo (HU-01): eventos abiertos que aún no han terminado,
 * ordenados cronológicamente por inicio.
 */
export function eventosActivos(eventos: Evento[], ahora: Date = new Date()): Evento[] {
  return eventos
    .filter((evento) => evento.estado === "abierta" && new Date(evento.fin).getTime() > ahora.getTime())
    .sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime());
}

/**
 * Mis actividades (HU-17): de los eventos en los que el usuario tiene reserva confirmada,
 * deja los abiertos cuyo fin aún no ha pasado, ordenados cronológicamente por inicio.
 * Los que ya han terminado salen del listado (el histórico es HU-21).
 */
export function actividadesProximas(eventosConfirmados: Evento[], ahora: Date = new Date()): Evento[] {
  return eventosActivos(eventosConfirmados, ahora);
}

/** Histórico (HU-21): actividades no canceladas cuyo fin ya pasó, de la más reciente a la más antigua. */
export function actividadesHistoricas(eventosParticipados: Evento[], ahora: Date = new Date()): Evento[] {
  const ahoraMs = ahora.getTime();
  return eventosParticipados
    .filter((evento) => evento.estado !== "cancelada" && Date.parse(evento.fin) <= ahoraMs)
    .sort((a, b) => Date.parse(b.inicio) - Date.parse(a.inicio));
}

/**
 * Filtra los eventos del catálogo por modalidad deportiva y de forma combinada
 * con otros criterios activos como campus/municipio o nivel requerido (HU-03 / G3P-14).
 */
export function filtrarCatalogo(eventos: Evento[], criterios: CriteriosFiltroCatalogo = {}): Evento[] {
  const deporte = criterios.deporte?.trim().toLowerCase() ?? "";
  const nivel = criterios.nivel?.trim().toLowerCase() ?? "";
  const campus = criterios.campus?.trim().toLowerCase() ?? "";

  return eventos.filter((evento) => {
    if (deporte && deporte !== "todos" && evento.deporte !== deporte) {
      return false;
    }
    if (nivel && nivel !== "todos" && evento.nivel !== nivel) {
      return false;
    }
    if (campus && campus !== "todos" && evento.lugar.municipio.toLowerCase() !== campus) {
      return false;
    }
    return true;
  });
}

const RADIO_TIERRA_KM = 6371;

function aRadianes(grados: number): number {
  return (grados * Math.PI) / 180;
}

/** Distancia en línea recta sobre la superficie terrestre entre dos puntos (fórmula de haversine), en km. */
export function distanciaKm(origen: { lat: number; lng: number }, destino: { lat: number; lng: number }): number {
  const dLat = aRadianes(destino.lat - origen.lat);
  const dLng = aRadianes(destino.lng - origen.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aRadianes(origen.lat)) * Math.cos(aRadianes(destino.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * RADIO_TIERRA_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export type EventoConDistancia = Evento & { distanciaKm: number };

/**
 * Búsqueda por ubicación (HU-05): deja los eventos cuya instalación está a `radioKm` o menos
 * del punto de búsqueda (el borde cuenta como dentro). Mantiene el orden de entrada y añade
 * `distanciaKm`, redondeada a un decimal solo para mostrarla; la comparación usa la distancia exacta.
 */
export function eventosEnRadio(eventos: Evento[], origen: Pick<Ubicacion, "lat" | "lng">, radioKm: number): EventoConDistancia[] {
  const resultado: EventoConDistancia[] = [];
  for (const evento of eventos) {
    const distancia = distanciaKm(origen, evento.lugar);
    if (distancia <= radioKm) {
      resultado.push({ ...evento, distanciaKm: Math.round(distancia * 10) / 10 });
    }
  }
  return resultado;
}
