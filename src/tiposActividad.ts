import fs from 'node:fs';
import { config } from './config.js';
import type { DefPuesto, TipoActividad } from './tipos.js';

let cache: Map<string, TipoActividad> | null = null;

export const ETIQUETAS_POR_DEFECTO = {
  hora: 'HORA',
  lugar: 'LUGAR',
  build: 'BUILD',
  montura: 'MONTURA',
  info: 'Inf',
} as const;

/** Id reservado de la plantilla libre: no sale del fichero, la rellena el líder. */
export const TIPO_CUSTOM_ID = 'custom';

/**
 * Plantilla en blanco. Solo sirve de esqueleto: al lanzarla se abre un modal y
 * el líder pone el título, los puestos y los datos que quiera.
 */
export const TIPO_CUSTOM: TipoActividad = {
  id: TIPO_CUSTOM_ID,
  nombre: 'Personalizada',
  titulo: 'ACTIVIDAD',
  emoji: '✏️',
  descripcion: '',
  etiquetas: { ...ETIQUETAS_POR_DEFECTO },
  infoAbajo: false,
  pingInvitadoInicial: false,
  campos: { hora: 'AHORA', lugar: '', build: '', montura: '130%+ (🚫 Lobo gris prohibido)', info: '' },
  puestos: [{ id: 'party', nombre: 'PARTY', emoji: '🔹', cupo: 10 }],
};

/** Nº máximo de puestos: el desplegable de Discord admite 25 opciones y una es FILL. */
const MAX_PUESTOS = 24;
const MAX_PLAZAS = 60;

function idPuesto(nombre: string, usados: Set<string>): string {
  const base =
    nombre
      .toLowerCase()
      // NFD separa los acentos y el filtro siguiente se los lleva: "cañón" → "canon".
      .normalize('NFD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 20) || 'puesto';
  let id = base;
  let n = 2;
  while (usados.has(id)) id = `${base}_${n++}`;
  usados.add(id);
  return id;
}

/**
 * Lee los puestos que el líder escribe a mano en el modal de la actividad
 * personalizada. Acepta un número suelto (`20` → 20 plazas de PARTY) o una
 * lista tipo `1 CALLER, 2 HEALER, 7 DPS` (también `CALLER x1` o solo `CALLER`).
 */
export function puestosDesdeTexto(texto: string): DefPuesto[] | { error: string } {
  const entradas = texto
    .split(/[,;·\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (entradas.length === 0) return { error: 'Dime cuánta gente entra: un número (`20`) o una lista (`1 CALLER, 2 HEALER`).' };

  // Un número suelto: una sola fila de plazas sin rol concreto.
  if (entradas.length === 1 && /^\d+$/.test(entradas[0]!)) {
    const cupo = Number(entradas[0]);
    if (cupo < 1 || cupo > MAX_PLAZAS) return { error: `El número de plazas debe estar entre 1 y ${MAX_PLAZAS}.` };
    return [{ id: 'party', nombre: 'PARTY', emoji: '🔹', cupo }];
  }

  const puestos: DefPuesto[] = [];
  const usados = new Set<string>();
  let plazas = 0;

  for (const entrada of entradas) {
    // "2 HEALER", "2x HEALER", "HEALER x2", "HEALER 2" o solo "HEALER".
    const delante = entrada.match(/^(\d+)\s*[x×]?\s+(.+)$/);
    const detras = entrada.match(/^(.+?)\s*[x×]?\s*(\d+)$/);
    const [cupoBruto, nombreBruto] = delante
      ? [delante[1]!, delante[2]!]
      : detras
        ? [detras[2]!, detras[1]!]
        : ['1', entrada];

    const nombre = nombreBruto.trim().slice(0, 40);
    const cupo = Number(cupoBruto);
    if (!nombre) return { error: `No entiendo "${entrada}". Escribe algo como \`2 HEALER\`.` };
    if (!Number.isInteger(cupo) || cupo < 1) return { error: `"${entrada}": el número de plazas debe ser 1 o más.` };

    plazas += cupo;
    puestos.push({ id: idPuesto(nombre, usados), nombre: nombre.toUpperCase(), emoji: '🔹', cupo });
  }

  if (puestos.length > MAX_PUESTOS) return { error: `Como mucho ${MAX_PUESTOS} puestos distintos.` };
  if (plazas > MAX_PLAZAS) return { error: `Como mucho ${MAX_PLAZAS} plazas en total (has puesto ${plazas}).` };
  return puestos;
}

function validar(t: unknown, indice: number): TipoActividad {
  const tipo = t as Partial<TipoActividad>;
  const donde = `tipos[${indice}]`;
  if (!tipo || typeof tipo !== 'object') throw new Error(`${donde} no es un objeto.`);
  if (!tipo.id) throw new Error(`${donde} no tiene "id".`);
  if (tipo.id === TIPO_CUSTOM_ID) {
    throw new Error(`${donde}: "${TIPO_CUSTOM_ID}" es un id reservado (la plantilla personalizada).`);
  }
  if (!tipo.nombre) throw new Error(`${donde} (${tipo.id}) no tiene "nombre".`);
  if (!tipo.titulo) throw new Error(`${donde} (${tipo.id}) no tiene "titulo".`);
  if (!Array.isArray(tipo.puestos) || tipo.puestos.length === 0) {
    throw new Error(`${donde} (${tipo.id}) no tiene "puestos".`);
  }
  if (tipo.puestos.length > 25) {
    throw new Error(`${donde} (${tipo.id}) tiene más de 25 puestos (límite del desplegable de Discord).`);
  }

  const ids = new Set<string>();
  for (const p of tipo.puestos) {
    if (!p.id || !p.nombre) throw new Error(`${donde} (${tipo.id}) tiene un puesto sin "id"/"nombre".`);
    if (ids.has(p.id)) throw new Error(`${donde} (${tipo.id}) repite el puesto "${p.id}".`);
    ids.add(p.id);
    if (!Number.isInteger(p.cupo) || p.cupo < 1) {
      throw new Error(`${donde} (${tipo.id}) puesto "${p.id}": "cupo" debe ser un entero >= 1.`);
    }
  }

  return {
    id: tipo.id,
    nombre: tipo.nombre,
    titulo: tipo.titulo,
    emoji: tipo.emoji ?? '📋',
    descripcion: tipo.descripcion ?? '',
    etiquetas: { ...ETIQUETAS_POR_DEFECTO, ...(tipo.etiquetas ?? {}) },
    infoAbajo: tipo.infoAbajo ?? false,
    pingInvitadoInicial: tipo.pingInvitadoInicial ?? false,
    campos: {
      hora: tipo.campos?.hora ?? 'AHORA',
      lugar: tipo.campos?.lugar ?? '',
      build: tipo.campos?.build ?? '',
      montura: tipo.campos?.montura ?? '',
      info: tipo.campos?.info ?? '',
    },
    puestos: tipo.puestos.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      emoji: p.emoji ?? '•',
      cupo: p.cupo,
      descripcion: p.descripcion,
      grupo: p.grupo,
    })),
  };
}

/** Carga (y cachea) las plantillas de actividad del fichero configurado. */
export function cargarTipos(forzar = false): Map<string, TipoActividad> {
  if (cache && !forzar) return cache;
  const bruto = fs.readFileSync(config.ficheroTipos, 'utf8');
  const parseado = JSON.parse(bruto) as { tipos?: unknown[] };
  if (!Array.isArray(parseado.tipos) || parseado.tipos.length === 0) {
    throw new Error(`${config.ficheroTipos}: se esperaba un array "tipos" no vacío.`);
  }
  const mapa = new Map<string, TipoActividad>();
  parseado.tipos.forEach((t, i) => {
    const tipo = validar(t, i);
    if (mapa.has(tipo.id)) throw new Error(`Tipo de actividad duplicado: "${tipo.id}".`);
    mapa.set(tipo.id, tipo);
  });
  cache = mapa;
  return mapa;
}

export function obtenerTipo(id: string): TipoActividad | undefined {
  if (id === TIPO_CUSTOM_ID) return TIPO_CUSTOM;
  return cargarTipos().get(id);
}

/** Las plantillas del fichero, con la personalizada siempre disponible al final. */
export function listarTipos(): TipoActividad[] {
  return [...cargarTipos().values(), TIPO_CUSTOM];
}

/** Plazas totales de una plantilla (suma de cupos). */
export function plazasTotales(tipo: TipoActividad): number {
  return tipo.puestos.reduce((n, p) => n + p.cupo, 0);
}
