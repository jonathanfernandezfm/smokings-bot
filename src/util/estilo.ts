/**
 * Utilidades de texto para los mensajes del bot.
 *
 * Los títulos de las plantillas vienen con la decoración de barras que la
 * guild usaba a mano (`////////GRUPALES////////`). El render moderno usa
 * cabeceras de Discord, así que esas barras se quitan al mostrar.
 */

const BASE_MAY = 0x1d400; // 𝐀 MATHEMATICAL BOLD CAPITAL A
const BASE_MIN = 0x1d41a; // 𝐚 MATHEMATICAL BOLD SMALL A
const BASE_NUM = 0x1d7ce; // 𝟎 MATHEMATICAL BOLD DIGIT ZERO
const A_MAY = 0x41;
const A_MIN = 0x61;
const CERO = 0x30;

/**
 * Devuelve texto normal a partir de "negrita matemática" Unicode (𝐀𝐒𝐈́).
 * Las plantillas antiguas y los títulos que la gente pega siguen trayéndola.
 */
export function sinNegrita(texto: string): string {
  return [...texto]
    .map((c) => {
      const cp = c.codePointAt(0);
      if (cp === undefined) return c;
      if (cp >= BASE_MAY && cp <= BASE_MAY + 25) return String.fromCharCode(A_MAY + (cp - BASE_MAY));
      if (cp >= BASE_MIN && cp <= BASE_MIN + 25) return String.fromCharCode(A_MIN + (cp - BASE_MIN));
      if (cp >= BASE_NUM && cp <= BASE_NUM + 9) return String.fromCharCode(CERO + (cp - BASE_NUM));
      return c;
    })
    .join('')
    .normalize('NFC');
}

/**
 * Quita la decoración de barras de los extremos del título, conservando las
 * interiores: `////AZU/DOR PELEA////` → `AZU/DOR PELEA`.
 */
export function tituloLimpio(titulo: string): string {
  const limpio = sinNegrita(titulo)
    .replace(/^[/\s]+/, '')
    .replace(/[/\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return limpio || 'Actividad';
}

/** Recorta un texto a `max` caracteres añadiendo elipsis. */
export function recortar(texto: string, max: number): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  return limpio.length <= max ? limpio : `${limpio.slice(0, max - 1)}…`;
}

/** Nombre válido para un hilo de Discord (máx. 100 caracteres). */
export function nombreHilo(titulo: string): string {
  return recortar(tituloLimpio(titulo), 100);
}
