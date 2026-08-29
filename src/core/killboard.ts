/**
 * Killboard de la actividad: mientras está EN CURSO, sondea la API de Albion
 * y publica en el hilo cada kill y cada muerte de la party.
 *
 * Se sondea jugador a jugador (`/players/<id>/kills` y `/deaths`). Filtrar por
 * guild sería una sola petición, pero ese filtro devuelve solo kills, ninguna
 * muerte, y deja fuera a quien no sea de la guild (los ✭INV✭).
 *
 * Un tick que falla es un tick perdido, nunca una excepción hacia Discord: el
 * siguiente recupera lo que se quedó atrás, porque la deduplicación va por
 * `EventId` y no por "lo último que vi".
 *
 * La lógica pura (mapeo, dedup, totales) está en `albion/eventos.ts`.
 */
import type { Client } from 'discord.js';
import { config } from '../config.js';
import { guardarActividad, todas } from '../almacen.js';
import type { Actividad } from '../tipos.js';
import { clienteAlbion, type ClienteAlbion } from '../albion/api.js';
import { eventosNuevos, killboardVacio, sinResolver } from '../albion/eventos.js';
import { nombreAlbion } from '../albion/nombres.js';
import { conBloqueo } from '../util/cola.js';
import { titulares } from './actividad.js';
import { enviarAlHilo } from './publicar.js';
import { embedEvento } from './renderKillboard.js';

const CADA_CUANTOS_FALLOS_AVISAR = 10;
const SIN_PING = { parse: [] as never[] };

let cliente: Client | null = null;
let temporizador: NodeJS.Timeout | null = null;
let sondeando = false;
let fallosSeguidos = 0;

/**
 * Rellena `killboard.personajes` con los titulares que aún no estén. Guarda
 * `null` para quien no se pueda resolver, y así no se repite la búsqueda en
 * cada tick. Quien se apunte después se resuelve en el tick siguiente.
 */
export async function resolverPersonajes(
  clienteDiscord: Client,
  a: Actividad,
  api: ClienteAlbion = clienteAlbion,
): Promise<void> {
  const kb = (a.killboard ??= killboardVacio());
  const pendientes = titulares(a).filter((u) => !(u in kb.personajes));
  if (pendientes.length === 0) return;

  const guild = await clienteDiscord.guilds.fetch(a.guildId).catch(() => null);
  if (!guild) return;

  for (const usuarioId of pendientes) {
    const miembro = await guild.members.fetch(usuarioId).catch(() => null);
    const candidato = miembro ? nombreAlbion(miembro.displayName) : null;
    kb.personajes[usuarioId] = candidato ? await api.buscarJugador(candidato) : null;
  }
  guardarActividad(a);
}

/**
 * Arranca el seguimiento al pulsar ▶️ Iniciar: fija la ventana de sesión,
 * resuelve los personajes y dice en el hilo a quién va a seguir.
 */
export async function comenzarSeguimiento(clienteDiscord: Client, a: Actividad): Promise<void> {
  if (!config.killboard.activo) return;
  a.iniciadaTs = Date.now();
  a.killboard = killboardVacio();
  guardarActividad(a);

  await resolverPersonajes(clienteDiscord, a);

  const kb = a.killboard;
  const seguidos = Object.values(kb.personajes).filter((p) => p !== null).length;
  const perdidos = sinResolver(kb);

  const lineas = [
    `📡 **Killboard activo** — siguiendo a **${seguidos}** personaje(s) en Albion.`,
    '-# Cada kill y cada muerte de la party se publica aquí hasta que finalice la actividad.',
  ];
  if (perdidos.length > 0) {
    lineas.push(
      `-# ⚠️ Sin resolver: ${perdidos.map((u) => `<@${u}>`).join(' ')} — su apodo de Discord ` +
        'no coincide con ningún personaje, así que no se les seguirá.',
    );
  }

  await enviarAlHilo(clienteDiscord, a, {
    content: lineas.join('\n'),
    allowedMentions: SIN_PING,
  });
}

/** Un sondeo de una actividad: busca eventos nuevos y los publica. */
async function sondearActividad(clienteDiscord: Client, a: Actividad): Promise<void> {
  await resolverPersonajes(clienteDiscord, a);

  const kb = a.killboard;
  if (!kb) return;

  const personajes = Object.values(kb.personajes).filter(
    (p): p is NonNullable<typeof p> => p !== null,
  );
  if (personajes.length === 0) return;

  const lotes = await Promise.all(personajes.map((p) => clienteAlbion.eventosDe(p.albionId)));
  const nuevos = eventosNuevos(lotes.flat(), kb, a.iniciadaTs ?? a.creadaTs);
  if (nuevos.length === 0) return;

  kb.eventos.push(...nuevos);
  guardarActividad(a);

  for (const evento of nuevos) {
    await enviarAlHilo(clienteDiscord, a, {
      embeds: [embedEvento(evento)],
      allowedMentions: SIN_PING,
    });
  }
}

function avisarFallo(err: unknown): void {
  fallosSeguidos++;
  if (fallosSeguidos === 1 || fallosSeguidos % CADA_CUANTOS_FALLOS_AVISAR === 0) {
    const motivo = err instanceof Error ? err.message : String(err);
    console.warn(`[killboard] Tick descartado (${fallosSeguidos} seguidos): ${motivo}`);
  }
}

/** Sondea todas las actividades en curso. Nunca lanza. */
async function tick(): Promise<void> {
  const enUso = cliente;
  if (!enUso || sondeando) return;
  sondeando = true;
  try {
    const enCurso = todas().filter((a) => a.estado === 'en_curso' && a.hiloId);
    for (const a of enCurso) {
      await conBloqueo(a.id, () => sondearActividad(enUso, a));
    }
    fallosSeguidos = 0;
  } catch (err) {
    avisarFallo(err);
  } finally {
    sondeando = false;
  }
}

/** Arranca el sondeo periódico. */
export function iniciarKillboard(clienteDiscord: Client): void {
  detenerKillboard();
  if (!config.killboard.activo) {
    console.log('[killboard] Desactivado (KILLBOARD_ACTIVO=false).');
    return;
  }
  cliente = clienteDiscord;
  const cada = config.killboard.intervaloSegundos * 1000;
  temporizador = setInterval(() => void tick(), cada);
  temporizador.unref?.();
  console.log(
    `[killboard] Sondeando ${config.killboard.region} cada ${config.killboard.intervaloSegundos}s.`,
  );
}

export function detenerKillboard(): void {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}
