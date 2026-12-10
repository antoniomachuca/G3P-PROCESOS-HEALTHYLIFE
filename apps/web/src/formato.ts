import type { BusquedaUbicacion, Deporte, DiaSemana, Evento, FranjaHoraria, Nivel } from './tipos';

export const NOMBRE_DEPORTE: Record<Deporte, string> = {
  futbol: 'Fútbol',
  running: 'Running',
  padel: 'Pádel',
  natacion: 'Natación',
  yoga: 'Yoga',
  ciclismo: 'Ciclismo',
};

export const DEPORTES_FILTRO: ReadonlyArray<Deporte | 'todos'> = [
  'todos',
  'padel',
  'running',
  'futbol',
  'natacion',
  'yoga',
  'ciclismo',
];

export const NOMBRE_NIVEL: Record<Nivel, string> = {
  iniciacion: 'Iniciación',
  intermedio: 'Intermedio',
  competicion: 'Competición',
};

export const NIVELES_FILTRO: ReadonlyArray<Nivel | 'todos'> = [
  'todos',
  'iniciacion',
  'intermedio',
  'competicion',
];

export const DIAS_SEMANA: ReadonlyArray<DiaSemana> = [
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
  'domingo',
];

export const DIAS_SEMANA_FILTRO: ReadonlyArray<DiaSemana | 'todos'> = [
  'todos',
  ...DIAS_SEMANA,
];

export const NOMBRE_DIA_SEMANA: Record<DiaSemana, string> = {
  lunes: 'Lunes',
  martes: 'Martes',
  miercoles: 'Miércoles',
  jueves: 'Jueves',
  viernes: 'Viernes',
  sabado: 'Sábado',
  domingo: 'Domingo',
};

export const FRANJAS_HORARIAS_FILTRO: ReadonlyArray<FranjaHoraria | 'todas'> = [
  'todas',
  'manana',
  'tarde',
  'noche',
];

export const NOMBRE_FRANJA_HORARIA: Record<FranjaHoraria, string> = {
  manana: 'Mañana (08:00 - 13:00)',
  tarde: 'Tarde (13:00 - 19:00)',
  noche: 'Noche (19:00 - 23:00)',
};

export const MENSAJE_SIN_EVENTOS_CATEGORIA = 'No hay eventos disponibles en esta categoría actualmente';
export const MENSAJE_SIN_EVENTOS_NIVEL =
  'No hay actividades disponibles para este nivel de exigencia actualmente. Te sugerimos restablecer los filtros.';
export const MENSAJE_SIN_EVENTOS_HORARIO =
  'No hay actividades disponibles para los días y franja horaria seleccionados. Te sugerimos ajustar o restablecer los filtros.';

export type FiltrosCatalogo = {
  deporte?: Deporte | 'todos';
  consulta?: string;
  campus?: string;
  nivel?: Nivel | 'todos';
  dias?: ReadonlyArray<DiaSemana>;
  franja?: FranjaHoraria | 'todas';
};

/**
 * alternarFiltroDeporte permite seleccionar una modalidad o desmarcar la disciplina
 * activa al volver a pulsarla, regresando a 'todos' (Criterio 2 de HU-03 / G3P-14).
 */
export function alternarFiltroDeporte(actual: Deporte | 'todos', seleccionado: Deporte | 'todos'): Deporte | 'todos' {
  if (seleccionado === 'todos') return 'todos';
  return actual === seleccionado ? 'todos' : seleccionado;
}

/**
 * alternarFiltroNivel permite seleccionar un nivel o desmarcar el nivel
 * activo al volver a pulsarlo, regresando a 'todos' (Criterio 2 de HU-04 / G3P-15).
 */
export function alternarFiltroNivel(actual: Nivel | 'todos', seleccionado: Nivel | 'todos'): Nivel | 'todos' {
  if (seleccionado === 'todos') return 'todos';
  return actual === seleccionado ? 'todos' : seleccionado;
}

/**
 * alternarFiltroDia permite seleccionar uno o varios días de la semana (p. ej. Sábado y Domingo)
 * o desmarcar un día activo al volver a pulsarlo. Pulsar 'todos' limpia la selección (HU-06 / G3P-93).
 */
export function alternarFiltroDia(actual: ReadonlyArray<DiaSemana>, seleccionado: DiaSemana | 'todos'): DiaSemana[] {
  if (seleccionado === 'todos') return [];
  const siguiente = actual.includes(seleccionado)
    ? actual.filter((dia) => dia !== seleccionado)
    : [...actual, seleccionado];
  return DIAS_SEMANA.filter((dia) => siguiente.includes(dia));
}

/**
 * alternarFiltroFranja permite seleccionar una franja horaria (mañana/tarde/noche) o desmarcar
 * la franja activa al volver a pulsarla, regresando a 'todas' (HU-06 / G3P-93).
 */
export function alternarFiltroFranja(
  actual: FranjaHoraria | 'todas',
  seleccionado: FranjaHoraria | 'todas',
): FranjaHoraria | 'todas' {
  if (seleccionado === 'todas') return 'todas';
  return actual === seleccionado ? 'todas' : seleccionado;
}

const MAPA_DIA_SEMANA: Record<string, DiaSemana> = {
  Mon: 'lunes',
  Tue: 'martes',
  Wed: 'miercoles',
  Thu: 'jueves',
  Fri: 'viernes',
  Sat: 'sabado',
  Sun: 'domingo',
};

const FORMATO_DIA_HORA_MADRID = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Madrid',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Extrae el día de la semana y los minutos desde medianoche en hora local de Madrid
 * (Europe/Madrid) a partir de una fecha ISO-8601 con offset (HU-06 / G3P-94).
 */
export function obtenerDiaYMinutosEnMadrid(inicioIso: string): { dia: DiaSemana; minutos: number } | null {
  const fecha = new Date(inicioIso);
  if (Number.isNaN(fecha.getTime())) return null;
  const partes = FORMATO_DIA_HORA_MADRID.formatToParts(fecha);
  const diaCorto = partes.find((parte) => parte.type === 'weekday')?.value ?? '';
  const dia = MAPA_DIA_SEMANA[diaCorto];
  const horas = Number(partes.find((parte) => parte.type === 'hour')?.value);
  const minutos = Number(partes.find((parte) => parte.type === 'minute')?.value);
  if (!dia || Number.isNaN(horas) || Number.isNaN(minutos)) return null;
  return { dia, minutos: (horas % 24) * 60 + minutos };
}

/**
 * Comprueba si una hora (en minutos desde medianoche, hora de Madrid) cae dentro
 * de la franja horaria solicitada: Mañana [08:00, 13:00), Tarde [13:00, 19:00), Noche [19:00, 23:00].
 */
export function coincideConFranja(minutos: number, franja: FranjaHoraria): boolean {
  if (franja === 'manana') return minutos >= 8 * 60 && minutos < 13 * 60;
  if (franja === 'tarde') return minutos >= 13 * 60 && minutos < 19 * 60;
  return minutos >= 19 * 60 && minutos <= 23 * 60;
}

/**
 * Filtra las actividades de forma combinada por deporte, nivel, campus, búsqueda textual,
 * días específicos de la semana y franja horaria (HU-03, HU-04 y HU-06 / G3P-94).
 */
export function filtrarEventosCatalogo<T extends Evento>(eventos: T[], filtros: FiltrosCatalogo = {}): T[] {
  const deporte = filtros.deporte ?? 'todos';
  const consulta = (filtros.consulta ?? '').toLowerCase().trim();
  const campus = (filtros.campus ?? '').toLowerCase().trim();
  const nivel = filtros.nivel ?? 'todos';
  const dias = filtros.dias ?? [];
  const franja = filtros.franja ?? 'todas';

  return eventos.filter((evento) => {
    if (deporte !== 'todos' && evento.deporte !== deporte) {
      return false;
    }
    if (nivel !== 'todos' && evento.nivel !== nivel) {
      return false;
    }
    if (campus && campus !== 'todos' && evento.lugar.municipio.toLowerCase() !== campus) {
      return false;
    }
    if (dias.length > 0 || franja !== 'todas') {
      const marcaTemporal = obtenerDiaYMinutosEnMadrid(evento.inicio);
      if (!marcaTemporal) {
        return false;
      }
      if (dias.length > 0 && !dias.includes(marcaTemporal.dia)) {
        return false;
      }
      if (franja !== 'todas' && !coincideConFranja(marcaTemporal.minutos, franja)) {
        return false;
      }
    }
    if (consulta) {
      const texto = `${evento.titulo} ${evento.lugar.nombre} ${evento.lugar.municipio} ${evento.deporte} ${NOMBRE_DEPORTE[evento.deporte]}`.toLowerCase();
      if (!texto.includes(consulta)) {
        return false;
      }
    }
    return true;
  });
}

const ZONA = 'Europe/Madrid';
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

// "Domingo 18 oct · 10:00 - 11:30h"
export function fechaHora(inicio: string, fin: string): string {
  const f = new Date(inicio);
  const sem = new Intl.DateTimeFormat('es-ES', { weekday: 'long', timeZone: ZONA }).format(f);
  const dia = new Intl.DateTimeFormat('es-ES', { day: 'numeric', timeZone: ZONA }).format(f);
  const mes = new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: ZONA }).format(f).replace('.', '');
  const hora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: ZONA });
  return `${mayuscula(sem)} ${dia} ${mes} · ${hora.format(f)} - ${hora.format(new Date(fin))}h`;
}

export type EstadoPlazas = 'abierta' | 'ultimas' | 'completa';

export function estadoPlazas(plazas: number): EstadoPlazas {
  if (plazas <= 0) return 'completa';
  if (plazas <= 2) return 'ultimas';
  return 'abierta';
}

export function textoInsignia(plazas: number): string {
  const estado = estadoPlazas(plazas);
  if (estado === 'completa') return 'COMPLETA';
  if (estado === 'ultimas') return plazas === 1 ? 'ÚLTIMA PLAZA' : `ÚLTIMAS ${plazas} PLAZAS`;
  return 'ABIERTA';
}

export function textoCupo(plazas: number, total: number): string {
  if (plazas <= 0) return `Completa: 0 de ${total} plazas`;
  return plazas === 1 ? `Queda 1 de ${total} plazas` : `Quedan ${plazas} de ${total} plazas`;
}

/** Radio que aparece rellenado en el buscador de ubicación (HU-05). */
export const RADIO_POR_DEFECTO_KM = '5';

function formatoKm(km: number): string {
  return km.toLocaleString('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}

/** "A 4,2 km" en la tarjeta de un resultado de búsqueda por ubicación. */
export function textoDistancia(km: number): string {
  return km === 0 ? 'En el punto de búsqueda' : `A ${formatoKm(km)} km`;
}

/** "Actividades en un radio de 5 km de Alcorcón" sobre la lista cuando hay una búsqueda por ubicación activa. */
export function textoBusquedaActiva(busqueda: BusquedaUbicacion): string {
  return `Actividades en un radio de ${formatoKm(busqueda.radioKm)} km de ${busqueda.ubicacion.municipio}`;
}

/** Radio máximo que acepta la API. Debe coincidir con RADIO_MAXIMO_KM de apps/api/src/http/busqueda-ubicacion.ts. */
export const RADIO_MAXIMO_KM = 100;

/**
 * Comprueba lo que la persona ha escrito antes de llamar a la API (HU-05).
 * Devuelve el mensaje de error que hay que mostrar o null si se puede buscar.
 */
export function validarBusquedaUbicacion(ubicacion: string, radio: string): string | null {
  if (ubicacion.trim() === '') {
    return 'Escribe un municipio o un código postal para buscar.';
  }
  const limpio = radio.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(limpio)) {
    return 'Indica el radio en km con un número, por ejemplo 5.';
  }
  const km = Number(limpio);
  if (km <= 0) {
    return 'El radio debe ser mayor que 0 km.';
  }
  if (km > RADIO_MAXIMO_KM) {
    return `El radio máximo es ${RADIO_MAXIMO_KM} km.`;
  }
  return null;
}

/** Estado vacío de una búsqueda por ubicación sin ninguna actividad dentro del radio. */
export function textoSinResultadosUbicacion(busqueda: BusquedaUbicacion): string {
  return `No hay actividades en un radio de ${formatoKm(busqueda.radioKm)} km de ${busqueda.ubicacion.municipio}. Prueba a ampliar el radio o a buscar en otro municipio.`;
}
