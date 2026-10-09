import type { Actividad } from '../tipos.js';
import { titulares } from './actividad.js';

/** Quien entra en el sorteo: titulares y gente en FILL, sin repetir. La COLA no está dentro. */
export function candidatosRuleta(a: Actividad): string[] {
  return [...new Set([...titulares(a), ...a.fill])];
}

/**
 * Elige a una persona al azar de la actividad. `aleatorio` se inyecta para que
 * las pruebas sean deterministas; devuelve `undefined` si no hay nadie.
 */
export function girarRuleta(
  a: Actividad,
  aleatorio: () => number = Math.random,
): string | undefined {
  const candidatos = candidatosRuleta(a);
  if (candidatos.length === 0) return undefined;
  return candidatos[Math.floor(aleatorio() * candidatos.length)];
}
