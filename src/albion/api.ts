/**
 * Cliente mínimo de la API pública `gameinfo` de Albion Online.
 *
 * Es una API no oficial y sin autenticación, así que aquí se la trata con
 * cuidado: peticiones en serie con un espaciado mínimo (aunque haya varias
 * actividades en curso a la vez), un corte por tiempo en cada una, y nunca se
 * lanza hacia arriba por un fallo de red — devolver vacío significa "este tick
 * no hay nada", que es exactamente lo que queremos.
 *
 * Solo se usan dos endpoints:
 *
 *     GET /search?q=<nombre>        resolver nombre → Id de personaje
 *     GET /players/<id>/kills       últimos ~10 kills
 *     GET /players/<id>/deaths      últimas ~10 muertes
 */
import { config, hostDeRegion } from '../config.js';
import type { PersonajeAlbion } from '../tipos.js';

/** Objeto de equipo dentro de un evento. Solo miramos el tipo. */
interface ObjetoCrudo {
  Type: string;
}

/** Jugador dentro de un evento (matador, víctima o participante). */
export interface JugadorCrudo {
  Name: string;
  Id: string;
  GuildName?: string | null;
  AverageItemPower: number;
  Equipment?: { MainHand?: ObjetoCrudo | null } | null;
  /** Solo en `Participants`. */
  DamageDone?: number;
  SupportHealingDone?: number;
}

/** Evento de killboard tal y como llega de la API. */
export interface EventoCrudo {
  EventId: number;
  TimeStamp: string;
  BattleId: number;
  TotalVictimKillFame: number;
  Killer: JugadorCrudo;
  Victim: JugadorCrudo;
  Participants?: JugadorCrudo[] | null;
}

/** Lo que el killboard necesita de la API. Se inyecta para poder probarlo. */
export interface ClienteAlbion {
  /** `null` si no existe. Lanza `ErrorApiAlbion` si la API no responde. */
  buscarJugador(nombre: string): Promise<PersonajeAlbion | null>;
  eventosDe(albionId: string): Promise<EventoCrudo[]>;
}

/** La API no ha contestado: no se sabe nada, que no es lo mismo que "no existe". */
export class ErrorApiAlbion extends Error {
  override name = 'ErrorApiAlbion';
}

/** Corte de cada petición: un tick dura 60 s, no esperamos más de 10. */
const TIEMPO_MAXIMO_MS = 10_000;
/** Espaciado mínimo entre peticiones, para no martillear la API. */
const ESPACIADO_MS = 150;

let cadena: Promise<unknown> = Promise.resolve();

/** Encola la petición detrás de las anteriores, con el espaciado mínimo. */
function enCola<T>(tarea: () => Promise<T>): Promise<T> {
  const resultado = cadena.then(tarea, tarea);
  cadena = resultado.then(
    () => new Promise((r) => setTimeout(r, ESPACIADO_MS)),
    () => new Promise((r) => setTimeout(r, ESPACIADO_MS)),
  );
  return resultado;
}

async function pedir<T>(ruta: string): Promise<T | null> {
  const url = `${hostDeRegion(config.killboard.region)}/api/gameinfo${ruta}`;
  try {
    const respuesta = await fetch(url, {
      signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
      headers: { accept: 'application/json' },
    });
    if (!respuesta.ok) return null;
    return (await respuesta.json()) as T;
  } catch {
    // Red caída, timeout, JSON roto: para el killboard es lo mismo que "nada".
    return null;
  }
}

interface RespuestaBusqueda {
  players?: { Name: string; Id: string }[] | null;
}

export const clienteAlbion: ClienteAlbion = {
  /**
   * Busca el personaje por nombre. La API no distingue mayúsculas, así que
   * `LaTila` encuentra a `Latila`; se guarda siempre el nombre que ella
   * devuelve, que es el bueno para comparar con los eventos.
   */
  async buscarJugador(nombre: string): Promise<PersonajeAlbion | null> {
    const datos = await enCola(() =>
      pedir<RespuestaBusqueda>(`/search?q=${encodeURIComponent(nombre)}`),
    );
    if (datos === null) throw new ErrorApiAlbion(`Búsqueda de ${nombre} sin respuesta`);
    const exacto = datos.players?.find((p) => p.Name.toLowerCase() === nombre.toLowerCase());
    return exacto ? { nombre: exacto.Name, albionId: exacto.Id } : null;
  },

  /** Kills y muertes recientes del personaje, en una sola lista. */
  async eventosDe(albionId: string): Promise<EventoCrudo[]> {
    const [kills, muertes] = await Promise.all([
      enCola(() => pedir<EventoCrudo[]>(`/players/${albionId}/kills`)),
      enCola(() => pedir<EventoCrudo[]>(`/players/${albionId}/deaths`)),
    ]);
    return [...(kills ?? []), ...(muertes ?? [])];
  },
};
