import { randomBytes } from 'node:crypto';
import type {
  Actividad,
  EntradaCola,
  EstadoActividad,
  Puesto,
  Split,
  TipoActividad,
} from '../tipos.js';
import { config } from '../config.js';
import { ETIQUETAS_POR_DEFECTO } from '../tiposActividad.js';

/** Estados en los que la actividad sigue viva y admite cambios de plantilla. */
export const ESTADOS_ACTIVOS: EstadoActividad[] = ['abierta', 'llena', 'en_curso'];

export function esActiva(a: Actividad): boolean {
  return ESTADOS_ACTIVOS.includes(a.estado);
}

export function nuevoId(): string {
  return randomBytes(6).toString('base64url');
}

export interface OpcionesCreacion {
  tipo: TipoActividad;
  guildId: string;
  canalId: string;
  liderId: string;
  campos?: Partial<Actividad['campos']>;
  descripcion?: string;
  titulo?: string;
}

export function crearActividad(o: OpcionesCreacion): Actividad {
  const { tipo } = o;
  return {
    id: nuevoId(),
    tipoId: tipo.id,
    titulo: o.titulo?.trim() || tipo.titulo,
    emoji: tipo.emoji ?? '📋',
    descripcion: o.descripcion ?? tipo.descripcion ?? '',
    etiquetas: { ...ETIQUETAS_POR_DEFECTO, ...(tipo.etiquetas ?? {}) },
    infoAbajo: tipo.infoAbajo ?? false,
    guildId: o.guildId,
    canalId: o.canalId,
    mensajeId: '',
    hiloId: '',
    mensajePanelId: '',
    liderId: o.liderId,
    estado: 'abierta',
    campos: {
      hora: o.campos?.hora ?? tipo.campos.hora ?? '',
      lugar: o.campos?.lugar ?? tipo.campos.lugar ?? '',
      build: o.campos?.build ?? tipo.campos.build ?? '',
      montura: o.campos?.montura ?? tipo.campos.montura ?? '',
      info: o.campos?.info ?? tipo.campos.info ?? '',
    },
    puestos: tipo.puestos.map((p) => ({ ...p, ocupantes: [] })),
    fill: [],
    cola: [],
    splits: [],
    movimientos: [],
    invitadoPingeado: false,
    avisoLlenaEnviado: false,
    ultimoPingTs: 0,
    creadaTs: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------

export function puesto(a: Actividad, puestoId: string): Puesto | undefined {
  return a.puestos.find((p) => p.id === puestoId);
}

export function plazasTotales(a: Actividad): number {
  return a.puestos.reduce((n, p) => n + p.cupo, 0);
}

export function plazasOcupadas(a: Actividad): number {
  return a.puestos.reduce((n, p) => n + p.ocupantes.length, 0);
}

/**
 * Plazas ya comprometidas por titulares o por reservas genéricas de FILL.
 * La exclusión permite convertir la plaza actual de alguien en otro destino
 * sin que su propia reserva haga parecer que no queda sitio.
 */
export function plazasComprometidas(a: Actividad, excluirUsuarioId?: string): number {
  const ocupadas = a.puestos.reduce(
    (n, p) => n + p.ocupantes.filter((u) => u !== excluirUsuarioId).length,
    0,
  );
  const reservadas = a.fill.filter((u) => u !== excluirUsuarioId).length;
  return Math.min(plazasTotales(a), ocupadas + reservadas);
}

export function estaLlena(a: Actividad): boolean {
  return plazasComprometidas(a) >= plazasTotales(a);
}

/** Puesto en el que está apuntado el usuario, si lo está. */
export function puestoDe(a: Actividad, usuarioId: string): Puesto | undefined {
  return a.puestos.find((p) => p.ocupantes.includes(usuarioId));
}

export function estaEnFill(a: Actividad, usuarioId: string): boolean {
  return a.fill.includes(usuarioId);
}

export function estaEnCola(a: Actividad, usuarioId: string): boolean {
  return a.cola.some((e) => e.usuarioId === usuarioId);
}

export function participa(a: Actividad, usuarioId: string): boolean {
  return Boolean(puestoDe(a, usuarioId)) || estaEnFill(a, usuarioId) || estaEnCola(a, usuarioId);
}

/**
 * Participantes con puesto asignado, sin duplicados. Ni FILL ni COLA cuentan:
 * hasta que el líder los coloca no ocupan plaza.
 */
export function titulares(a: Actividad): string[] {
  return [...new Set(a.puestos.flatMap((p) => p.ocupantes))];
}

/** Gente esperando sitio, para que el líder pueda colocarla a mano. */
export function esperando(a: Actividad): { usuarioId: string; puestoId?: string }[] {
  return [
    ...a.fill.map((usuarioId) => ({ usuarioId })),
    ...a.cola.map((e) => ({ usuarioId: e.usuarioId, puestoId: e.puestoId })),
  ];
}

/** Resumen "faltan X" para los pings de refuerzo. */
export function puestosLibres(a: Actividad): { puesto: Puesto; libres: number }[] {
  return a.puestos
    .map((p) => ({ puesto: p, libres: p.cupo - p.ocupantes.length }))
    .filter((x) => x.libres > 0);
}

// ---------------------------------------------------------------------------
// Mutaciones
// ---------------------------------------------------------------------------

export function anotarMovimiento(a: Actividad, texto: string): void {
  a.movimientos.push({ ts: Date.now(), texto });
  if (a.movimientos.length > 100) a.movimientos.splice(0, a.movimientos.length - 100);
}

/**
 * Por qué alguien acaba en la COLA: porque el puesto está lleno, o porque es
 * un invitado y la guild todavía tiene prioridad. El mensaje que se le enseña
 * cambia bastante entre un caso y otro.
 */
export type CausaEspera = 'lleno' | 'prioridad';

export type ResultadoUnion =
  | { ok: true; tipo: 'puesto'; puesto: Puesto; anterior?: string }
  | { ok: true; tipo: 'fill'; posicion: number; anterior?: string }
  | {
      ok: true;
      tipo: 'cola';
      puesto: Puesto;
      posicion: number;
      causa: CausaEspera;
      anterior?: string;
    }
  | { ok: false; motivo: string };

export interface OpcionesUnion {
  /**
   * El usuario aún no tiene derecho a plaza (invitado antes de que se pingee a
   * invitados): aunque el puesto tenga hueco, va a la COLA de ese puesto.
   */
  soloEspera?: boolean;
  /**
   * Colocación manual del líder desde "Gestionar party": ignora la reserva
   * genérica de FILL, porque decidir quién se queda esa plaza es justo lo que
   * el líder está haciendo. El cupo del puesto sí se sigue respetando.
   */
  forzar?: boolean;
}

/** Quita al usuario de su puesto, de FILL y de la COLA. Devuelve de dónde salió. */
export function quitar(a: Actividad, usuarioId: string): string | undefined {
  let origen: string | undefined;
  for (const p of a.puestos) {
    const i = p.ocupantes.indexOf(usuarioId);
    if (i !== -1) {
      p.ocupantes.splice(i, 1);
      origen = p.nombre;
    }
  }

  const enFill = a.fill.indexOf(usuarioId);
  if (enFill !== -1) {
    a.fill.splice(enFill, 1);
    origen ??= 'FILL';
  }

  const enCola = a.cola.findIndex((e) => e.usuarioId === usuarioId);
  if (enCola !== -1) {
    a.cola.splice(enCola, 1);
    origen ??= 'COLA';
  }

  return origen;
}

/**
 * Apunta al usuario donde pida:
 *
 * - `'fill'` → lista FILL (juega cualquier rol), sin límite y en cualquier momento.
 * - un puesto con hueco y plaza no reservada → lo ocupa, salvo `soloEspera`.
 * - un puesto completo o cuya plaza está reservada → entra en la COLA, salvo
 *   que `forzar` levante la reserva de FILL (colocación manual del líder).
 */
export function unirse(
  a: Actividad,
  usuarioId: string,
  puestoId: string,
  opciones: OpcionesUnion = {},
): ResultadoUnion {
  if (!esActiva(a)) return { ok: false, motivo: 'Esta actividad ya está cerrada.' };

  if (puestoId === 'fill') {
    if (estaEnFill(a, usuarioId)) return { ok: false, motivo: 'Ya estás en FILL.' };
    const anterior = quitar(a, usuarioId);
    a.fill.push(usuarioId);
    anotarMovimiento(a, `<@${usuarioId}> entró en FILL`);
    return { ok: true, tipo: 'fill', posicion: a.fill.length, anterior };
  }

  const p = puesto(a, puestoId);
  if (!p) return { ok: false, motivo: 'Ese puesto ya no existe en esta actividad.' };
  if (p.ocupantes.includes(usuarioId)) {
    return { ok: false, motivo: `Ya estás apuntado como ${p.nombre}.` };
  }

  // Sin sitio, o con sitio pero sin turno todavía: a la cola de ese puesto,
  // sin límite de plazas. Que esté lleno manda sobre la prioridad, porque es
  // el motivo que seguirá siendo cierto después de pingear a invitados.
  const lleno =
    p.ocupantes.length >= p.cupo ||
    (!opciones.forzar && plazasComprometidas(a, usuarioId) >= plazasTotales(a));
  if (lleno || opciones.soloEspera) {
    const yaEsperaba = a.cola.find((e) => e.usuarioId === usuarioId);
    if (yaEsperaba?.puestoId === p.id) {
      return { ok: false, motivo: `Ya estás en la cola de ${p.nombre}.` };
    }
    const anterior = quitar(a, usuarioId);
    a.cola.push({ usuarioId, puestoId: p.id, ts: Date.now() });
    anotarMovimiento(a, `<@${usuarioId}> entró en COLA para ${p.nombre}`);
    // La posición es dentro de la cola de ESE puesto: es la que decide quién
    // recibe el aviso cuando se libere.
    const posicion = a.cola.filter((e) => e.puestoId === p.id).length;
    const causa: CausaEspera = lleno ? 'lleno' : 'prioridad';
    return { ok: true, tipo: 'cola', puesto: p, posicion, causa, anterior };
  }

  const anterior = quitar(a, usuarioId);
  p.ocupantes.push(usuarioId);
  anotarMovimiento(a, `<@${usuarioId}> → ${p.nombre}`);
  return { ok: true, tipo: 'puesto', puesto: p, anterior };
}

/** Saca al usuario de la actividad. */
export function salir(a: Actividad, usuarioId: string): { ok: boolean; origen?: string } {
  const origen = quitar(a, usuarioId);
  if (!origen) return { ok: false };
  anotarMovimiento(a, `<@${usuarioId}> salió de ${origen}`);
  // Al liberarse una plaza la party deja de estar llena.
  if (a.estado === 'llena' && !estaLlena(a)) {
    a.estado = 'abierta';
    a.avisoLlenaEnviado = false;
  }
  return { ok: true, origen };
}

/**
 * A quién se le ofrece un hueco que acaba de quedar libre: al primero de la
 * COLA **de ese puesto**, siempre que FILL no tenga reservada esa capacidad.
 * El líder coloca a FILL manualmente desde "Gestionar party".
 */
export function siguienteParaHueco(a: Actividad, puestoId: string): string | undefined {
  if (estaLlena(a)) return undefined;
  return a.cola.find((e) => e.puestoId === puestoId)?.usuarioId;
}

/** ¿Está este usuario en la cola de este puesto concreto? */
export function estaEnColaDe(a: Actividad, usuarioId: string, puestoId: string): boolean {
  return a.cola.some((e) => e.usuarioId === usuarioId && e.puestoId === puestoId);
}

/** Manda al usuario al final de su lista (FILL o COLA) y devuelve si estaba en alguna. */
export function cederTurno(a: Actividad, usuarioId: string): boolean {
  const enFill = a.fill.indexOf(usuarioId);
  if (enFill !== -1) {
    a.fill.splice(enFill, 1);
    a.fill.push(usuarioId);
    anotarMovimiento(a, `<@${usuarioId}> cedió su turno de FILL`);
    return true;
  }

  const enCola = a.cola.findIndex((e) => e.usuarioId === usuarioId);
  if (enCola !== -1) {
    const [entrada] = a.cola.splice(enCola, 1);
    a.cola.push(entrada!);
    anotarMovimiento(a, `<@${usuarioId}> cedió su turno de COLA`);
    return true;
  }

  return false;
}

/**
 * Mete en su puesto a todos los de la COLA que ahora tengan hueco, en orden de
 * llegada, y devuelve a quién ha colocado. `a.cola` ya está en orden FIFO
 * (`push` al apuntarse, al final del array al ceder turno), así que recorrer el
 * array es recorrer la cola.
 *
 * Se usa al abrir la actividad a invitados: los que llevaban rato esperando su
 * puesto entran por antigüedad, en vez de ganárselo quien esté más rápido
 * pulsando el desplegable del ping. FILL no se asigna automáticamente, pero
 * sus reservas se descuentan antes de repartir plazas a la COLA.
 */
export function promocionarCola(a: Actividad): { usuarioId: string; puesto: Puesto }[] {
  if (!esActiva(a)) return [];

  const promocionados: { usuarioId: string; puesto: Puesto }[] = [];
  // Copia: `quitar` va vaciando `a.cola` según colocamos a cada uno.
  for (const entrada of [...a.cola]) {
    if (estaLlena(a)) break;
    const p = puesto(a, entrada.puestoId);
    if (!p || p.ocupantes.length >= p.cupo || p.ocupantes.includes(entrada.usuarioId)) continue;

    quitar(a, entrada.usuarioId);
    p.ocupantes.push(entrada.usuarioId);
    anotarMovimiento(a, `<@${entrada.usuarioId}> → ${p.nombre} (desde la COLA)`);
    promocionados.push({ usuarioId: entrada.usuarioId, puesto: p });
  }

  refrescarEstado(a);
  return promocionados;
}

export function registrarSplit(
  a: Actividad,
  datos: { total: number; personas: number; nota?: string; registradoPor: string },
): Split {
  const split: Split = {
    id: nuevoId(),
    total: datos.total,
    personas: datos.personas,
    porPersona: Math.floor(datos.total / datos.personas),
    nota: datos.nota?.trim() || undefined,
    registradoPor: datos.registradoPor,
    ts: Date.now(),
  };
  a.splits.push(split);
  anotarMovimiento(a, `Loot split registrado: ${split.total} entre ${split.personas}`);
  return split;
}

/** Quita un reparto por su id. Devuelve el reparto borrado, o `undefined` si no estaba. */
export function borrarSplit(a: Actividad, splitId: string): Split | undefined {
  const indice = a.splits.findIndex((s) => s.id === splitId);
  if (indice === -1) return undefined;

  const [split] = a.splits.splice(indice, 1);
  anotarMovimiento(a, `Loot split borrado: ${split!.total} entre ${split!.personas}`);
  return split;
}

export function totalSplits(a: Actividad): { total: number; porPersona: number } {
  return a.splits.reduce(
    (acc, s) => ({ total: acc.total + s.total, porPersona: acc.porPersona + s.porPersona }),
    { total: 0, porPersona: 0 },
  );
}

/** Recalcula el estado derivado (abierta ↔ llena) sin tocar estados manuales. */
export function refrescarEstado(a: Actividad): void {
  if (a.estado !== 'abierta' && a.estado !== 'llena') return;
  a.estado = estaLlena(a) ? 'llena' : 'abierta';
}
