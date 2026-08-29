/**
 * Lógica pura del killboard: pasar los eventos crudos de la API al formato
 * que guardamos, deduplicar y sacar los totales de la sesión.
 *
 * Sin red y sin Discord, para poder probarlo entero. Los efectos viven en
 * `core/killboard.ts`.
 *
 * Regla: solo se copia lo que trae el evento. Ningún valor derivado, ninguna
 * estimación, ningún precio.
 */
import type { EventoKb, Killboard } from '../tipos.js';
import type { EventoCrudo } from './api.js';

/** Killboard vacío, para una actividad que acaba de empezar. */
export function killboardVacio(): Killboard {
  return { personajes: {}, eventos: [] };
}

/** Nombres de personaje resueltos de la party, en minúsculas para comparar. */
export function nombresDeLaParty(kb: Killboard): Set<string> {
  return new Set(
    Object.values(kb.personajes)
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .map((p) => p.nombre.toLowerCase()),
  );
}

/**
 * Un evento crudo pasado al formato que guardamos. `tipo` se mira desde la
 * party: si la víctima es de los nuestros es una muerte, si no, un kill.
 */
export function aEvento(crudo: EventoCrudo, nuestros: Set<string>): EventoKb {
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
    ts: Date.parse(crudo.TimeStamp),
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

/**
 * De todo lo que ha devuelto la API, lo que hay que registrar: dentro de la
 * ventana de sesión, sin repetir lo que ya teníamos y sin repetirse entre sí
 * (un mismo kill llega por el feed de cada miembro que participó). En orden
 * cronológico, que es como se publica.
 */
export function eventosNuevos(crudos: EventoCrudo[], kb: Killboard, desdeTs: number): EventoKb[] {
  const vistos = new Set(kb.eventos.map((e) => e.id));
  const nuestros = nombresDeLaParty(kb);
  const nuevos: EventoKb[] = [];

  for (const crudo of crudos) {
    if (vistos.has(crudo.EventId)) continue;
    const ts = Date.parse(crudo.TimeStamp);
    if (!Number.isFinite(ts) || ts < desdeTs) continue;
    vistos.add(crudo.EventId);
    nuevos.push(aEvento(crudo, nuestros));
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
  for (const p of Object.values(kb.personajes)) if (p) fila(p.nombre);
  const nuestros = nombresDeLaParty(kb);

  let kills = 0;
  let muertes = 0;
  let famaGanada = 0;
  let famaPerdida = 0;

  for (const e of kb.eventos) {
    if (e.tipo === 'kill') {
      kills++;
      famaGanada += e.fama;
      if (nuestros.has(e.matador.toLowerCase())) fila(e.matador).kills++;
    } else {
      muertes++;
      famaPerdida += e.fama;
      if (nuestros.has(e.victima.toLowerCase())) fila(e.victima).muertes++;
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
    .filter(([, p]) => p === null)
    .map(([usuarioId]) => usuarioId);
}
