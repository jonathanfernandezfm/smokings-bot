/**
 * Lógica pura del killboard: pasar los eventos crudos de la API al formato
 * que guardamos, deduplicar y sacar los totales de la sesión.
 *
 * Sin red y sin Discord, para poder probarlo entero. Los efectos viven en
 * `core/killboard.ts`.
 *
 * Regla: solo se copia lo que trae el evento. Ningún valor derivado, ninguna
 * estimación, ningún precio.
 *
 * La party rota: gente que entra a mitad, gente que se va porque tiene que
 * cenar. Por eso cada miembro guarda *tramos* de pertenencia, y todo lo que se
 * decide aquí (si un evento es nuestro, quién aporta, a quién se le atribuye)
 * se decide en el instante del evento, no con la foto de ahora mismo.
 */
import type {
  EventoKb,
  Killboard,
  MiembroSeguido,
  PersonajeAlbion,
  Tramo,
  Ventana,
} from '../tipos.js';
import type { EventoCrudo } from './api.js';

/** Killboard vacío, para una actividad que acaba de empezar. */
export function killboardVacio(): Killboard {
  return { personajes: {}, eventos: [] };
}

// ---------------------------------------------------------------------------
// Tramos de pertenencia
// ---------------------------------------------------------------------------

/** ¿Cubre alguno de los tramos este instante? */
function dentroDeTramos(tramos: Tramo[], ts: number): boolean {
  return tramos.some((t) => ts >= t.desdeTs && (t.hastaTs === undefined || ts < t.hastaTs));
}

/** Nombres (en minúsculas) de quien estaba en la party en ese instante. */
export function nombresEnParty(kb: Killboard, ts: number): Set<string> {
  const nombres = new Set<string>();
  for (const m of Object.values(kb.personajes)) {
    if (m.personaje && dentroDeTramos(m.tramos, ts)) nombres.add(m.personaje.nombre.toLowerCase());
  }
  return nombres;
}

/** ¿Estaba este personaje en la party en ese instante? */
export function estabaEnParty(kb: Killboard, nombre: string, ts: number): boolean {
  return nombresEnParty(kb, ts).has(nombre.toLowerCase());
}

export function tieneTramoAbierto(kb: Killboard, usuarioId: string): boolean {
  return kb.personajes[usuarioId]?.tramos.some((t) => t.hastaTs === undefined) ?? false;
}

/** Marca que el usuario entra en la party. Si ya estaba dentro, no hace nada. */
export function abrirTramo(kb: Killboard, usuarioId: string, ts: number): void {
  const m = kb.personajes[usuarioId];
  if (!m || tieneTramoAbierto(kb, usuarioId)) return;
  m.tramos.push({ desdeTs: ts });
}

/** Marca que el usuario sale de la party. Si no estaba dentro, no hace nada. */
export function cerrarTramo(kb: Killboard, usuarioId: string, ts: number): void {
  const abierto = kb.personajes[usuarioId]?.tramos.find((t) => t.hastaTs === undefined);
  if (abierto) abierto.hastaTs = ts;
}

/**
 * v5 → v6: `personajes` era `usuarioId → PersonajeAlbion | null`. Ahora cada
 * uno lleva sus tramos; a los de antes se les da un único tramo abierto desde
 * el principio de la sesión, que es justo como se comportaban.
 */
export function migrarPersonajes(personajes: unknown, desdeTs: number): Killboard['personajes'] {
  if (!personajes || typeof personajes !== 'object') return {};

  const salida: Killboard['personajes'] = {};
  for (const [usuarioId, valor] of Object.entries(personajes as Record<string, unknown>)) {
    if (valor && typeof valor === 'object' && 'tramos' in valor) {
      salida[usuarioId] = valor as MiembroSeguido;
      continue;
    }
    salida[usuarioId] = {
      personaje: (valor as PersonajeAlbion | null) ?? null,
      tramos: [{ desdeTs }],
    };
  }
  return salida;
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

/**
 * Un evento crudo pasado al formato que guardamos. `tipo` se mira desde la
 * party: si la víctima es de los nuestros es una muerte, si no, un kill. Quién
 * es "de los nuestros" se decide **en el instante del evento**: a quien ya se
 * había ido no se le cuenta nada.
 */
export function aEvento(crudo: EventoCrudo, kb: Killboard): EventoKb {
  const ts = Date.parse(crudo.TimeStamp);
  const nuestros = nombresEnParty(kb, ts);
  const esNuestraVictima = nuestros.has(crudo.Victim.Name.toLowerCase());
  const aporte = (crudo.Participants ?? [])
    .filter((p) => nuestros.has(p.Name.toLowerCase()))
    .map((p) => ({
      nombre: p.Name,
      dano: Math.round(p.DamageDone ?? 0),
      curacion: Math.round(p.SupportHealingDone ?? 0),
    }))
    .sort((a, b) => b.dano - a.dano || b.curacion - a.curacion);

  return {
    id: crudo.EventId,
    ts,
    batallaId: crudo.BattleId,
    tipo: esNuestraVictima ? 'muerte' : 'kill',
    matador: crudo.Killer.Name,
    victima: crudo.Victim.Name,
    guildMatador: crudo.Killer.GuildName ?? undefined,
    guildVictima: crudo.Victim.GuildName ?? undefined,
    ipMatador: Math.round(crudo.Killer.AverageItemPower),
    ipVictima: Math.round(crudo.Victim.AverageItemPower),
    armaVictima: crudo.Victim.Equipment?.MainHand?.Type ?? undefined,
    fama: crudo.TotalVictimKillFame,
    aporte,
  };
}

/** ¿Aparece en el evento alguien que estuviera en la party en ese momento? */
function esDeLaParty(crudo: EventoCrudo, kb: Killboard, ts: number): boolean {
  const nuestros = nombresEnParty(kb, ts);
  if (nuestros.size === 0) return false;
  const implicados = [crudo.Killer, crudo.Victim, ...(crudo.Participants ?? [])];
  return implicados.some((j) => nuestros.has(j.Name.toLowerCase()));
}

/**
 * De todo lo que ha devuelto la API, lo que hay que registrar: dentro de la
 * ventana de la sesión, con alguien de la party dentro en ese instante, sin
 * repetir lo que ya teníamos y sin repetirse entre sí (un mismo kill llega por
 * el feed de cada miembro que participó). En orden cronológico, que es como se
 * publica.
 *
 * Se sigue sondeando a quien ya salió de la party —sus kills de cuando estaba
 * dentro llegan con varios minutos de retraso—, así que el filtro por tramos
 * es justo lo que evita apuntarnos lo que hizo después de irse.
 */
export function eventosNuevos(crudos: EventoCrudo[], kb: Killboard, ventana: Ventana): EventoKb[] {
  const vistos = new Set(kb.eventos.map((e) => e.id));
  const nuevos: EventoKb[] = [];

  for (const crudo of crudos) {
    if (vistos.has(crudo.EventId)) continue;
    const ts = Date.parse(crudo.TimeStamp);
    if (!Number.isFinite(ts)) continue;
    if (ts < ventana.desdeTs) continue;
    if (ventana.hastaTs !== undefined && ts > ventana.hastaTs) continue;
    if (!esDeLaParty(crudo, kb, ts)) continue;
    vistos.add(crudo.EventId);
    nuevos.push(aEvento(crudo, kb));
  }

  return nuevos.sort((a, b) => a.ts - b.ts);
}

export interface FilaMiembro {
  nombre: string;
  kills: number;
  muertes: number;
  dano: number;
  curacion: number;
}

export interface ResumenKb {
  kills: number;
  muertes: number;
  batallas: number;
  famaGanada: number;
  famaPerdida: number;
  miembros: FilaMiembro[];
}

/** Totales de la sesión: sumas y cuentas de lo guardado, nada más. */
export function resumenKillboard(kb: Killboard): ResumenKb {
  const filas = new Map<string, FilaMiembro>();
  const fila = (nombre: string): FilaMiembro => {
    const clave = nombre.toLowerCase();
    let f = filas.get(clave);
    if (!f) {
      f = { nombre, kills: 0, muertes: 0, dano: 0, curacion: 0 };
      filas.set(clave, f);
    }
    return f;
  };

  // Todos los resueltos salen en la tabla, aunque no hicieran nada.
  for (const m of Object.values(kb.personajes)) if (m.personaje) fila(m.personaje.nombre);

  let kills = 0;
  let muertes = 0;
  let famaGanada = 0;
  let famaPerdida = 0;

  for (const e of kb.eventos) {
    if (e.tipo === 'kill') {
      kills++;
      famaGanada += e.fama;
      if (estabaEnParty(kb, e.matador, e.ts)) fila(e.matador).kills++;
    } else {
      muertes++;
      famaPerdida += e.fama;
      if (estabaEnParty(kb, e.victima, e.ts)) fila(e.victima).muertes++;
    }
    for (const a of e.aporte) {
      const f = fila(a.nombre);
      f.dano += a.dano;
      f.curacion += a.curacion;
    }
  }

  return {
    kills,
    muertes,
    batallas: new Set(kb.eventos.map((e) => e.batallaId)).size,
    famaGanada,
    famaPerdida,
    miembros: [...filas.values()].sort(
      (a, b) => b.kills - a.kills || b.dano - a.dano || a.muertes - b.muertes,
    ),
  };
}

/** Ids de Discord de la party cuyo personaje no se pudo resolver. */
export function sinResolver(kb: Killboard): string[] {
  return Object.entries(kb.personajes)
    .filter(([, m]) => m.personaje === null && !m.pendiente)
    .map(([usuarioId]) => usuarioId);
}

/** Usuarios cuya búsqueda falló por la API y se reintentará en el próximo tick. */
export function pendientes(kb: Killboard): string[] {
  return Object.entries(kb.personajes)
    .filter(([, m]) => m.pendiente)
    .map(([usuarioId]) => usuarioId);
}
