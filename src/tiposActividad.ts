import fs from 'node:fs';
import { config } from './config.js';
import type { TipoActividad } from './tipos.js';

let cache: Map<string, TipoActividad> | null = null;

export const ETIQUETAS_POR_DEFECTO = {
  hora: 'HORA',
  lugar: 'LUGAR',
  build: 'BUILD',
  montura: 'MONTURA',
  info: 'Inf',
} as const;

function validar(t: unknown, indice: number): TipoActividad {
  const tipo = t as Partial<TipoActividad>;
  const donde = `tipos[${indice}]`;
  if (!tipo || typeof tipo !== 'object') throw new Error(`${donde} no es un objeto.`);
  if (!tipo.id) throw new Error(`${donde} no tiene "id".`);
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
      hora: tipo.campos?.hora ?? '',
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
  return cargarTipos().get(id);
}

export function listarTipos(): TipoActividad[] {
  return [...cargarTipos().values()];
}

/** Plazas totales de una plantilla (suma de cupos). */
export function plazasTotales(tipo: TipoActividad): number {
  return tipo.puestos.reduce((n, p) => n + p.cupo, 0);
}
