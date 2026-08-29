/**
 * Del apodo de Discord al nombre del personaje de Albion.
 *
 * La guild escribe los apodos con adorno: un emoji de color delante, el
 * nombre del personaje y el tag entre estrellas detrás.
 *
 *     🟡Poakk✭𝐒𝐊✭        → Poakk
 *     ⚡KingmanJAB✭𝐒𝐊✭🎺  → KingmanJAB
 *     🔵Mariinho✭INV✭     → Mariinho
 *
 * Es una heurística, no una vinculación de verdad: si alguien escribe su
 * apodo de otra forma, aquí no hay forma de adivinarlo. Quien no se resuelva
 * se dice en voz alta (en el hilo y en el resumen) en vez de desaparecer.
 */
import { sinNegrita } from '../util/estilo.js';

/**
 * Caracteres con los que la gente abre el tag de guild. En cuanto aparece uno
 * damos por terminado el nombre: lo que venga después es adorno.
 */
const DELIMITADORES = /[✭✮✯✰★☆❦✧【】[\]()|/·¤~]/u;

/** Un nombre de Albion son 3–16 caracteres alfanuméricos o guion bajo. */
const NOMBRE_VALIDO = /^[A-Za-z0-9_]{3,16}$/;

/** Trozos alfanuméricos del texto, en orden. */
function trozos(texto: string): string[] {
  return texto.split(/[^A-Za-z0-9_]+/u).filter(Boolean);
}

/** De una lista de candidatos, el más largo que sea un nombre plausible. */
function mejor(candidatos: string[]): string | null {
  const validos = candidatos.filter((c) => NOMBRE_VALIDO.test(c));
  if (validos.length === 0) return null;
  return validos.reduce((a, b) => (b.length > a.length ? b : a));
}

/**
 * Nombre de personaje que se deduce de un apodo, o `null` si no hay nada que
 * parezca un nombre. La búsqueda en la API no distingue mayúsculas, así que
 * no hace falta acertar con ellas.
 */
export function nombreAlbion(apodo: string): string | null {
  const limpio = sinNegrita(apodo).trim();
  if (!limpio) return null;

  // Lo de antes del tag es el nombre. Sin tag, el apodo entero.
  const corte = limpio.search(DELIMITADORES);
  const cabeza = corte === -1 ? limpio : limpio.slice(0, corte);

  return mejor(trozos(cabeza)) ?? mejor(trozos(limpio));
}
