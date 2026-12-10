/**
 * Solo para pruebas (HU-19 / G3P-126). Lector mínimo de iCalendar (RFC 5545): despliega
 * las líneas plegadas, separa NOMBRE:valor y desescapa los valores TEXT. Así los tests
 * leen el archivo como lo haría un calendario, en vez de buscar trozos de texto.
 */

export type LineaIcs = { nombre: string; valor: string };

/** Comprueba la estructura de bajo nivel y devuelve las líneas lógicas ya desplegadas. */
export function leerLineasIcs(ics: string): LineaIcs[] {
  if (/\r(?!\n)|(?<!\r)\n/.test(ics)) {
    throw new Error("El .ics tiene saltos de línea que no son CRLF");
  }
  if (!ics.endsWith("\r\n")) {
    throw new Error("El .ics no termina en CRLF");
  }
  const desplegado = ics.replace(/\r\n[ \t]/g, "");
  return desplegado
    .slice(0, -2)
    .split("\r\n")
    .map((linea) => {
      const separador = linea.indexOf(":");
      if (separador <= 0) {
        throw new Error(`Línea sin NOMBRE:valor: ${linea}`);
      }
      return { nombre: linea.slice(0, separador), valor: linea.slice(separador + 1) };
    });
}

/** RFC 5545 §3.3.11: deshace el escapado de un valor TEXT. */
export function desescaparTextoIcs(valor: string): string {
  return valor.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

/** Propiedades del único VEVENT, con los valores TEXT ya desescapados. */
export function leerEventoIcs(ics: string): Map<string, string> {
  const lineas = leerLineasIcs(ics);
  const inicio = lineas.findIndex((l) => l.nombre === "BEGIN" && l.valor === "VEVENT");
  const fin = lineas.findIndex((l) => l.nombre === "END" && l.valor === "VEVENT");
  if (inicio < 0 || fin < inicio) {
    throw new Error("El .ics no tiene un VEVENT completo");
  }
  const propiedades = new Map<string, string>();
  for (const { nombre, valor } of lineas.slice(inicio + 1, fin)) {
    if (propiedades.has(nombre)) {
      throw new Error(`Propiedad repetida en el VEVENT: ${nombre}`);
    }
    propiedades.set(nombre, desescaparTextoIcs(valor));
  }
  return propiedades;
}
