import { DIAS_SEMANA, esDiaSemanaValido, type DiaSemana } from "./catalogo.ts";
import { ISO_CON_OFFSET, type Evento } from "./modelo.ts";

// HU-10 / G3P-21 (G3P-114 / HU10-ST1): fechas de las sesiones de un evento recurrente semanal.
//
// Las sesiones se calculan en hora de pared de Madrid, no sumando 7 × 24 h: un entrenamiento
// «los martes a las 19:00» sigue a las 19:00 después del cambio de hora, aunque su offset pase
// de +02:00 a +01:00 (o al revés).

export const ZONA_HORARIA_EVENTOS = "Europe/Madrid";

/** Tope de semanas de una recurrencia: un año de sesiones. */
export const MAX_SEMANAS_RECURRENCIA = 52;

export type PatronSemanal = {
  /** Días de la semana en los que se repite el evento. El orden y los repetidos no importan. */
  dias: readonly string[];
  /** Número de semanas consecutivas. Cada día elegido produce esta cantidad de sesiones. */
  semanas: number;
};

export type SesionRecurrente = Pick<Evento, "inicio" | "fin">;

const MS_DIA = 24 * 60 * 60 * 1000;

type HoraPared = { horas: number; minutos: number; segundos: number };
type FechaPared = HoraPared & { diaCivil: number };

const formatos = new Map<string, Intl.DateTimeFormat>();

function formatoPartes(zona: string): Intl.DateTimeFormat {
  let formato = formatos.get(zona);
  if (!formato) {
    formato = new Intl.DateTimeFormat("en-US", {
      timeZone: zona,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    });
    formatos.set(zona, formato);
  }
  return formato;
}

/** Fecha y hora de pared en la zona, con el día como número de días desde 1970-01-01 y el offset en minutos. */
function aPared(instanteMs: number, zona: string): FechaPared & { offsetMinutos: number } {
  const partes = formatoPartes(zona).formatToParts(new Date(instanteMs));
  const valor = (tipo: Intl.DateTimeFormatPartTypes) => Number(partes.find((parte) => parte.type === tipo)?.value);
  const nombreOffset = partes.find((parte) => parte.type === "timeZoneName")?.value ?? "GMT";
  const coincidencia = /^GMT([+-])(\d{2}):(\d{2})$/.exec(nombreOffset);
  const offsetMinutos = coincidencia
    ? (coincidencia[1] === "-" ? -1 : 1) * (Number(coincidencia[2]) * 60 + Number(coincidencia[3]))
    : 0;
  return {
    diaCivil: Date.UTC(valor("year"), valor("month") - 1, valor("day")) / MS_DIA,
    horas: valor("hour"),
    minutos: valor("minute"),
    segundos: valor("second"),
    offsetMinutos,
  };
}

/**
 * Instante que corresponde a una hora de pared en la zona.
 * Si esa hora no existe (el salto de 02:00 a 03:00 de marzo), el resultado cae una hora después.
 */
function desdePared(pared: FechaPared, zona: string): number {
  const comoSiFueraUtc =
    pared.diaCivil * MS_DIA + ((pared.horas * 60 + pared.minutos) * 60 + pared.segundos) * 1000;
  const primerIntento = comoSiFueraUtc - aPared(comoSiFueraUtc, zona).offsetMinutos * 60_000;
  return comoSiFueraUtc - aPared(primerIntento, zona).offsetMinutos * 60_000;
}

function aIsoConOffset(instanteMs: number, zona: string): string {
  const pared = aPared(instanteMs, zona);
  const dosCifras = (numero: number) => String(numero).padStart(2, "0");
  const fecha = new Date(pared.diaCivil * MS_DIA);
  const signo = pared.offsetMinutos < 0 ? "-" : "+";
  const offset = Math.abs(pared.offsetMinutos);
  return (
    `${fecha.getUTCFullYear()}-${dosCifras(fecha.getUTCMonth() + 1)}-${dosCifras(fecha.getUTCDate())}` +
    `T${dosCifras(pared.horas)}:${dosCifras(pared.minutos)}:${dosCifras(pared.segundos)}` +
    `${signo}${dosCifras(Math.floor(offset / 60))}:${dosCifras(offset % 60)}`
  );
}

/** Posición en DIAS_SEMANA (lunes = 0 … domingo = 6) de un día civil. */
function indiceDiaSemana(diaCivil: number): number {
  // getUTCDay: domingo = 0, lunes = 1 …
  return (new Date(diaCivil * MS_DIA).getUTCDay() + 6) % 7;
}

function leerInstante(iso: string, campo: "inicio" | "fin"): number {
  const instante = Date.parse(iso);
  if (typeof iso !== "string" || !ISO_CON_OFFSET.test(iso) || Number.isNaN(instante)) {
    throw new Error(`La fecha de ${campo} debe ser una fecha ISO-8601 con zona horaria`);
  }
  return instante;
}

function leerDias(dias: readonly string[]): DiaSemana[] {
  if (!Array.isArray(dias) || dias.length === 0) {
    throw new Error("Indica al menos un día de la semana para el evento recurrente");
  }
  const elegidos = new Set<DiaSemana>();
  for (const dia of dias) {
    if (typeof dia !== "string" || !esDiaSemanaValido(dia)) {
      throw new Error("Día de la semana no válido");
    }
    elegidos.add(dia);
  }
  return DIAS_SEMANA.filter((dia) => elegidos.has(dia));
}

function leerSemanas(semanas: number): number {
  if (!Number.isInteger(semanas) || semanas < 1 || semanas > MAX_SEMANAS_RECURRENCIA) {
    throw new Error(`El número de semanas debe ser un entero entre 1 y ${MAX_SEMANAS_RECURRENCIA}`);
  }
  return semanas;
}

/**
 * Genera las fechas de las sesiones de un evento que se repite cada semana.
 *
 * - `base` es la primera sesión tal y como la escribe el organizador: fija la hora de inicio,
 *   la de fin y el día a partir del cual se empieza a contar.
 * - Cada día elegido arranca en su primera aparición en el día de `base` o después, y se repite
 *   `semanas` veces. «Martes por 4 semanas» da 4 sesiones; «martes y jueves por 4 semanas», 8.
 * - Las horas se conservan en hora de Madrid, también al cruzar un cambio de hora. Si el evento
 *   acaba al día siguiente (por ejemplo, de 23:00 a 00:30), cada sesión acaba también al día siguiente.
 * - Si la hora de inicio no existe un día (el salto de 02:00 a 03:00 de marzo), esa sesión empieza una
 *   hora más tarde y dura lo mismo que el evento base. Si la hora se repite (octubre), se toma la segunda.
 *
 * Devuelve las sesiones en orden cronológico, en ISO-8601 con el offset que corresponde a cada fecha.
 * Lanza un Error con un mensaje en español si los datos no son válidos.
 */
export function generarSesionesSemanales(
  base: SesionRecurrente,
  patron: PatronSemanal,
  zona: string = ZONA_HORARIA_EVENTOS,
): SesionRecurrente[] {
  const inicioMs = leerInstante(base.inicio, "inicio");
  const finMs = leerInstante(base.fin, "fin");
  if (finMs <= inicioMs) {
    throw new Error("La fecha de fin debe ser posterior a la de inicio");
  }
  const dias = leerDias(patron.dias);
  const semanas = leerSemanas(patron.semanas);

  const inicioPared = aPared(inicioMs, zona);
  const finPared = aPared(finMs, zona);
  const diasHastaFin = finPared.diaCivil - inicioPared.diaCivil;
  const diaBase = indiceDiaSemana(inicioPared.diaCivil);

  const sesiones: { inicioMs: number; sesion: SesionRecurrente }[] = [];
  for (const dia of dias) {
    const desplazamiento = (DIAS_SEMANA.indexOf(dia) - diaBase + 7) % 7;
    for (let semana = 0; semana < semanas; semana += 1) {
      const diaCivil = inicioPared.diaCivil + desplazamiento + semana * 7;
      const inicioSesion = desdePared({ ...inicioPared, diaCivil }, zona);
      let finSesion = desdePared({ ...finPared, diaCivil: diaCivil + diasHastaFin }, zona);
      // G3P-117: si la hora de inicio no existe ese día (salto de marzo), el inicio se retrasa una hora
      // y el fin podría quedar igual o antes; entonces la sesión conserva la duración del evento base.
      if (finSesion <= inicioSesion) {
        finSesion = inicioSesion + (finMs - inicioMs);
      }
      sesiones.push({
        inicioMs: inicioSesion,
        sesion: { inicio: aIsoConOffset(inicioSesion, zona), fin: aIsoConOffset(finSesion, zona) },
      });
    }
  }

  return sesiones.sort((a, b) => a.inicioMs - b.inicioMs).map(({ sesion }) => sesion);
}

/** Datos comunes de todas las sesiones: el evento tal y como lo envía el organizador, sin id. */
export type EventoBaseRecurrente = Omit<Evento, "id">;

/**
 * HU-10 / G3P-115: construye un evento independiente por sesión, con el mismo aforo y los mismos datos base.
 *
 * Cada sesión tiene su propio id y todas sus plazas libres. Si el evento base tiene fecha límite de
 * inscripción, cada sesión la conserva con la misma antelación respecto a su inicio, contada como el
 * inicio y el fin en hora de Madrid (G3P-117): «2 días antes a las 19:00» sigue siendo a las 19:00
 * después del cambio de hora.
 */
export function construirSesionesRecurrentes(
  base: EventoBaseRecurrente,
  patron: PatronSemanal,
  crearId: () => string,
  zona: string = ZONA_HORARIA_EVENTOS,
): Evento[] {
  const sesiones = generarSesionesSemanales(base, patron, zona);
  const inicioBaseMs = Date.parse(base.inicio);
  const limiteBaseMs = base.fechaLimiteInscripcion ? Date.parse(base.fechaLimiteInscripcion) : Number.NaN;
  const limitePared = Number.isNaN(limiteBaseMs) ? null : aPared(limiteBaseMs, zona);
  const diasAntesLimite = limitePared ? aPared(inicioBaseMs, zona).diaCivil - limitePared.diaCivil : 0;

  const limiteDeSesion = (inicioSesion: string): string | null => {
    if (!limitePared) return base.fechaLimiteInscripcion ?? null;
    const inicioSesionMs = Date.parse(inicioSesion);
    const diaSesion = aPared(inicioSesionMs, zona).diaCivil;
    let limiteMs = desdePared({ ...limitePared, diaCivil: diaSesion - diasAntesLimite }, zona);
    // Si la sesión empezó más tarde por el salto de marzo, el límite nunca puede quedar en o tras el inicio.
    if (limiteMs >= inicioSesionMs) {
      limiteMs = inicioSesionMs - (inicioBaseMs - limiteBaseMs);
    }
    return aIsoConOffset(limiteMs, zona);
  };

  return sesiones.map((sesion) => ({
    ...base,
    id: crearId(),
    inicio: sesion.inicio,
    fin: sesion.fin,
    plazasDisponibles: base.aforoMaximo,
    fechaLimiteInscripcion: limiteDeSesion(sesion.inicio),
  }));
}
