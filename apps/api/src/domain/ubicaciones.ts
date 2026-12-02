/**
 * Ubicaciones conocidas (HU-05 / ST1): municipios y códigos postales con coordenadas.
 *
 * La búsqueda por distancia necesita un punto de partida. La persona escribe un municipio
 * o un código postal y aquí lo convertimos en lat/lng. Las coordenadas son el centro aproximado
 * del municipio, así que un código postal se resuelve al centro de su municipio, no a su calle.
 *
 * Los cinco municipios de la semilla (data/eventos.json) usan exactamente sus mismas
 * coordenadas, para que buscar "Alcorcón" sitúe a 0 km los eventos de Alcorcón.
 */

export type Municipio = {
  nombre: string;
  lat: number;
  lng: number;
  codigosPostales: string[];
};

export type Ubicacion = {
  /** Qué escribió la persona: un municipio o un código postal. */
  tipo: "municipio" | "codigoPostal";
  /** Nombre canónico del municipio, con tildes. */
  municipio: string;
  lat: number;
  lng: number;
};

function rango(desde: number, hasta: number): string[] {
  const codigos: string[] = [];
  for (let codigo = desde; codigo <= hasta; codigo++) {
    codigos.push(String(codigo));
  }
  return codigos;
}

export const MUNICIPIOS: readonly Municipio[] = [
  // Madrid capital sin el 28032, que damos a Vicálvaro porque la semilla lo trata como municipio.
  { nombre: "Madrid", lat: 40.4168, lng: -3.7038, codigosPostales: rango(28001, 28055).filter((cp) => cp !== "28032") },
  { nombre: "Vicálvaro", lat: 40.4058, lng: -3.6083, codigosPostales: ["28032"] },
  { nombre: "Alcorcón", lat: 40.3406, lng: -3.8264, codigosPostales: rango(28921, 28924) },
  { nombre: "Móstoles", lat: 40.3347, lng: -3.8754, codigosPostales: rango(28931, 28938) },
  { nombre: "Fuenlabrada", lat: 40.2823, lng: -3.8214, codigosPostales: rango(28940, 28945) },
  { nombre: "Aranjuez", lat: 40.0307, lng: -3.6039, codigosPostales: ["28300"] },
  { nombre: "Getafe", lat: 40.3057, lng: -3.7329, codigosPostales: rango(28901, 28906) },
  { nombre: "Leganés", lat: 40.3272, lng: -3.7635, codigosPostales: rango(28910, 28919) },
  { nombre: "Pozuelo de Alarcón", lat: 40.4329, lng: -3.8127, codigosPostales: ["28223", "28224"] },
  { nombre: "Boadilla del Monte", lat: 40.4056, lng: -3.8777, codigosPostales: ["28660"] },
  { nombre: "Majadahonda", lat: 40.473, lng: -3.872, codigosPostales: ["28220", "28221"] },
  { nombre: "Las Rozas de Madrid", lat: 40.4929, lng: -3.8738, codigosPostales: rango(28230, 28232) },
  { nombre: "Villaviciosa de Odón", lat: 40.3573, lng: -3.9, codigosPostales: ["28670"] },
  { nombre: "Alcalá de Henares", lat: 40.4818, lng: -3.3635, codigosPostales: rango(28801, 28807) },
  { nombre: "Rivas-Vaciamadrid", lat: 40.326, lng: -3.517, codigosPostales: ["28521", "28522"] },
  { nombre: "Parla", lat: 40.236, lng: -3.7677, codigosPostales: rango(28980, 28983) },
  { nombre: "Pinto", lat: 40.241, lng: -3.699, codigosPostales: ["28320"] },
  { nombre: "Valdemoro", lat: 40.1908, lng: -3.679, codigosPostales: ["28340"] },
  { nombre: "Coslada", lat: 40.4238, lng: -3.5613, codigosPostales: rango(28820, 28823) },
  { nombre: "Torrejón de Ardoz", lat: 40.4553, lng: -3.4787, codigosPostales: ["28850", "28851"] },
  { nombre: "Alcobendas", lat: 40.5475, lng: -3.642, codigosPostales: ["28100", "28108", "28109"] },
  { nombre: "San Sebastián de los Reyes", lat: 40.5446, lng: -3.627, codigosPostales: rango(28701, 28703) },
  { nombre: "Arganda del Rey", lat: 40.301, lng: -3.438, codigosPostales: ["28500"] },
  { nombre: "Collado Villalba", lat: 40.635, lng: -4.006, codigosPostales: ["28400"] },
];

/** Minúsculas, sin tildes, guiones como espacios y espacios colapsados: "ALCORCÓN " → "alcorcon". */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[-–]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const POR_NOMBRE = new Map<string, Municipio>(MUNICIPIOS.map((m) => [normalizarTexto(m.nombre), m]));
const POR_CODIGO_POSTAL = new Map<string, Municipio>(
  MUNICIPIOS.flatMap((m) => m.codigosPostales.map((codigo): [string, Municipio] => [codigo, m])),
);

const CODIGO_POSTAL = /^\d{5}$/;

/**
 * Convierte lo que escribe la persona en un punto del mapa.
 * Devuelve null si el texto está vacío o no corresponde a ningún municipio ni código postal conocido.
 * No hace búsqueda aproximada: "Alcorcon" vale, "Alcor" no.
 */
export function resolverUbicacion(texto: string): Ubicacion | null {
  const limpio = texto.trim();
  if (!limpio) return null;

  if (CODIGO_POSTAL.test(limpio)) {
    const municipio = POR_CODIGO_POSTAL.get(limpio);
    return municipio ? { tipo: "codigoPostal", municipio: municipio.nombre, lat: municipio.lat, lng: municipio.lng } : null;
  }

  const municipio = POR_NOMBRE.get(normalizarTexto(limpio));
  return municipio ? { tipo: "municipio", municipio: municipio.nombre, lat: municipio.lat, lng: municipio.lng } : null;
}
