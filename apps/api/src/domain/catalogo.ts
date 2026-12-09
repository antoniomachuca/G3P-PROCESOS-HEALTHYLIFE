import { DEPORTES, NIVELES, type Deporte, type Evento, type Nivel } from "./modelo.ts";
import type { Ubicacion } from "./ubicaciones.ts";

export const DIAS_SEMANA = [
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
  "domingo",
] as const;

export type DiaSemana = (typeof DIAS_SEMANA)[number];

export const FRANJAS_HORARIAS = ["manana", "tarde", "noche"] as const;

export type FranjaHoraria = (typeof FRANJAS_HORARIAS)[number];

export type CriteriosFiltroCatalogo = {
  deporte?: string | null;
  nivel?: string | null;
  campus?: string | null;
  dias?: readonly string[] | null;
  franja?: string | null;
};

export function esDeporteValido(valor: string): valor is Deporte {
  return (DEPORTES as readonly string[]).includes(valor);
}

export function esNivelValido(valor: string): valor is Nivel {
  return (NIVELES as readonly string[]).includes(valor);
}

export function esDiaSemanaValido(valor: string): valor is DiaSemana {
  return (DIAS_SEMANA as readonly string[]).includes(valor);
}

export function esFranjaHorariaValida(valor: string): valor is FranjaHoraria {
  return (FRANJAS_HORARIAS as readonly string[]).includes(valor);
}

const MAPA_DIA_SEMANA: Record<string, DiaSemana> = {
  Mon: "lunes",
  Tue: "martes",
  Wed: "miercoles",
  Thu: "jueves",
  Fri: "viernes",
  Sat: "sabado",
  Sun: "domingo",
};

const FORMATO_DIA_HORA_MADRID = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Madrid",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Extrae el día de la semana y los minutos desde medianoche en hora local de Madrid (HU-06 / G3P-94). */
export function obtenerDiaYMinutosEnMadrid(inicioIso: string): { dia: DiaSemana; minutos: number } | null {
  const fecha = new Date(inicioIso);
  if (Number.isNaN(fecha.getTime())) return null;
  const partes = FORMATO_DIA_HORA_MADRID.formatToParts(fecha);
  const diaCorto = partes.find((parte) => parte.type === "weekday")?.value ?? "";
  const dia = MAPA_DIA_SEMANA[diaCorto];
  const horas = Number(partes.find((parte) => parte.type === "hour")?.value);
  const minutos = Number(partes.find((parte) => parte.type === "minute")?.value);
  if (!dia || Number.isNaN(horas) || Number.isNaN(minutos)) return null;
  return { dia, minutos: (horas % 24) * 60 + minutos };
}

/** Mañana [08:00, 13:00), Tarde [13:00, 19:00), Noche [19:00, 23:00] en hora de Madrid. */
export function perteneceAFranja(minutos: number, franja: FranjaHoraria): boolean {
  if (franja === "manana") return minutos >= 8 * 60 && minutos < 13 * 60;
  if (franja === "tarde") return minutos >= 13 * 60 && minutos < 19 * 60;
  return minutos >= 19 * 60 && minutos <= 23 * 60;
}

/** Parsea los parámetros de consulta `dias` y `dia` (p. ej. `?dias=sabado,domingo`). */
export function leerDiasConsulta(
  searchParams: URLSearchParams,
): { ok: true; dias: DiaSemana[] } | { ok: false; mensaje: string } {
  const brutos = [...searchParams.getAll("dias"), ...searchParams.getAll("dia")];
  const resultado: DiaSemana[] = [];
  for (const bloque of brutos) {
    for (const trozo of bloque.split(",")) {
      const limpio = trozo.trim().toLowerCase();
      if (!limpio || limpio === "todos") continue;
      if (!esDiaSemanaValido(limpio)) {
        return { ok: false, mensaje: "Día de la semana no válido" };
      }
      if (!resultado.includes(limpio)) {
        resultado.push(limpio);
      }
    }
  }
  return { ok: true, dias: resultado };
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
 * Filtra los eventos del catálogo de forma combinada por modalidad deportiva,
 * nivel requerido, campus/municipio, días de la semana y franja horaria (HU-03, HU-04 y HU-06 / G3P-94).
 */
export function filtrarCatalogo(eventos: Evento[], criterios: CriteriosFiltroCatalogo = {}): Evento[] {
  const deporte = criterios.deporte?.trim().toLowerCase() ?? "";
  const nivel = criterios.nivel?.trim().toLowerCase() ?? "";
  const campus = criterios.campus?.trim().toLowerCase() ?? "";
  const dias = (criterios.dias ?? [])
    .map((dia) => dia.trim().toLowerCase())
    .filter((dia) => dia !== "" && dia !== "todos");
  const franja = criterios.franja?.trim().toLowerCase() ?? "";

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
    if (dias.length > 0 || (franja && franja !== "todas")) {
      const marcaTemporal = obtenerDiaYMinutosEnMadrid(evento.inicio);
      if (!marcaTemporal) {
        return false;
      }
      if (dias.length > 0 && !dias.includes(marcaTemporal.dia)) {
        return false;
      }
      if (franja && franja !== "todas") {
        if (!esFranjaHorariaValida(franja) || !perteneceAFranja(marcaTemporal.minutos, franja)) {
          return false;
        }
      }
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
