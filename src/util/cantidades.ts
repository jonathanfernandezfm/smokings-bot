/**
 * Parseo y formato de cantidades de plata al estilo Albion:
 * `30kk`, `30m`, `1.5b`, `250k`, `30.000.000`, `30000000`.
 */

const SUFIJOS: Record<string, number> = {
  k: 1_000,
  kk: 1_000_000,
  kkk: 1_000_000_000,
  m: 1_000_000,
  mm: 1_000_000,
  b: 1_000_000_000,
};

/** Devuelve la cantidad en unidades enteras, o `null` si no se puede parsear. */
export function parsearCantidad(entrada: string): number | null {
  if (!entrada) return null;
  let t = entrada.trim().toLowerCase().replace(/\s+/g, '').replace(/,/g, '.');

  const m = /^([0-9.]+)(kkk|kk|k|mm|m|b)?$/.exec(t);
  if (!m) return null;

  let numero = m[1]!;
  const sufijo = m[2];

  // "30.000.000" → separador de miles; "1.5" → decimal.
  const puntos = numero.split('.').length - 1;
  if (puntos > 1) {
    numero = numero.replace(/\./g, '');
  } else if (puntos === 1) {
    const [, dec = ''] = numero.split('.');
    // Tres decimales exactos y sin sufijo se interpretan como millares (30.000).
    if (dec.length === 3 && !sufijo) numero = numero.replace('.', '');
  }

  const valor = Number(numero);
  if (!Number.isFinite(valor) || valor < 0) return null;

  const factor = sufijo ? (SUFIJOS[sufijo] ?? 1) : 1;
  const total = Math.round(valor * factor);
  return Number.isSafeInteger(total) ? total : null;
}

const fmt = new Intl.NumberFormat('es-ES');

/** 30000000 → "30.000.000" */
export function formatear(n: number): string {
  return fmt.format(Math.round(n));
}

/** 30000000 → "30M" · 4285714 → "4,29M" · 250000 → "250K" */
export function formatearCorto(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${redondear(n / 1_000_000_000)}B`;
  if (abs >= 1_000_000) return `${redondear(n / 1_000_000)}M`;
  if (abs >= 1_000) return `${redondear(n / 1_000)}K`;
  return formatear(n);
}

function redondear(n: number): string {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(n);
}
