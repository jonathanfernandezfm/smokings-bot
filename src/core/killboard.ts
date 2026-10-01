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
 * Dos cosas que conviene tener presentes:
 *
 * - **La party rota.** Cada tick pone al día quién ocupa puesto, abriendo y
 *   cerrando tramos. Se sigue sondeando a quien ya se fue, porque sus kills
 *   tardan en aparecer, pero los tramos evitan apuntárselos.
 * - **La API va tarde.** Reporta con 5-15 minutos de retraso, así que al
 *   cerrar la actividad todavía faltan kills. Por eso una actividad cerrada se
 *   queda un rato en "recogida": se la sigue sondeando y se reedita el resumen
 *   del historial cuando aparece algo.
 *
 * La lógica pura (tramos, mapeo, dedup, totales) está en `albion/eventos.ts`.
 */
import type { Client } from 'discord.js';
import { config } from '../config.js';
import { borrarActividad, guardarActividad, todas } from '../almacen.js';
import type { Actividad, EventoKb, Ventana } from '../tipos.js';
import { clienteAlbion, type ClienteAlbion } from '../albion/api.js';
import {
  abrirTramo,
  cerrarTramo,
  eventosNuevos,
  killboardVacio,
  pendientes,
  sinResolver,
} from '../albion/eventos.js';
import { nombreAlbion } from '../albion/nombres.js';
import { conBloqueo } from '../util/cola.js';
import { titulares } from './actividad.js';
import { enviarAlHilo, reeditarResumenHistorial } from './publicar.js';
import { embedEvento } from './renderKillboard.js';

const CADA_CUANTOS_FALLOS_AVISAR = 10;
const SIN_PING = { parse: [] as never[] };

let cliente: Client | null = null;
let temporizador: NodeJS.Timeout | null = null;
let sondeando = false;
let fallosSeguidos = 0;

/**
 * Pone el roster al día con quién ocupa puesto ahora mismo: abre tramo a los
 * que han entrado (resolviéndolos contra la API la primera vez) y lo cierra a
 * los que se han ido. Devuelve a quién se ha empezado a seguir en esta pasada.
 *
 * Se guarda `null` para quien no se pueda resolver, y así no se repite la
 * búsqueda en cada tick. Si lo que falla es la API, se le deja `pendiente` y
 * se reintenta en el siguiente: sus tramos se conservan, así que lo que haga
 * mientras tanto sigue contando.
 */
export async function sincronizarRoster(
  clienteDiscord: Client,
  a: Actividad,
  ahora: number,
  api: ClienteAlbion = clienteAlbion,
): Promise<string[]> {
  const kb = (a.killboard ??= killboardVacio());
  const dentro = new Set(titulares(a));
  const nuevos: string[] = [];

  // Los que se han ido: se les cierra el tramo, pero se les sigue sondeando
  // mientras dure la actividad porque sus kills llegan con retraso.
  for (const usuarioId of Object.keys(kb.personajes)) {
    if (!dentro.has(usuarioId)) cerrarTramo(kb, usuarioId, ahora);
  }

  const porResolver = [
    ...[...dentro].filter((u) => !(u in kb.personajes)),
    ...pendientes(kb),
  ];
  if (porResolver.length > 0) {
    const guild = await clienteDiscord.guilds.fetch(a.guildId).catch(() => null);
    // Con un fallo basta: si la API no contesta a uno, no contestará al resto,
    // y cada intento puede comerse el timeout entero.
    let apiCaida = !guild;
    for (const usuarioId of porResolver) {
      const tramos = kb.personajes[usuarioId]?.tramos ?? [];
      if (!apiCaida) {
        try {
          const miembro = await guild!.members.fetch(usuarioId).catch(() => null);
          const candidato = miembro ? nombreAlbion(miembro.displayName) : null;
          const personaje = candidato ? await api.buscarJugador(candidato) : null;
          kb.personajes[usuarioId] = { personaje, tramos };
          if (personaje) nuevos.push(usuarioId);
          continue;
        } catch {
          apiCaida = true;
        }
      }
      kb.personajes[usuarioId] = { personaje: null, pendiente: true, tramos };
    }
  }

  // Los que están dentro y no tenían tramo abierto: entran ahora.
  for (const usuarioId of dentro) abrirTramo(kb, usuarioId, ahora);

  guardarActividad(a);
  return nuevos;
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

  // Los titulares del arranque cuentan desde el principio de la sesión, no
  // desde el instante en que termina de contestar la API.
  await sincronizarRoster(clienteDiscord, a, a.iniciadaTs);

  const kb = a.killboard;
  const seguidos = Object.values(kb.personajes).filter((m) => m.personaje !== null).length;
  const perdidos = sinResolver(kb);
  const enEspera = pendientes(kb);

  const lineas = [
    `📡 **Killboard activo** — siguiendo a **${seguidos}** personaje(s) en Albion.`,
    '-# Cada kill y cada muerte de la party se publica aquí hasta que finalice la actividad.',
    '-# Si alguien entra o sale a mitad se ajusta solo: solo cuenta lo que pasa mientras está dentro.',
  ];
  if (perdidos.length > 0) {
    lineas.push(
      `-# ⚠️ Sin resolver: ${perdidos.map((u) => `<@${u}>`).join(' ')} — su apodo de Discord ` +
        'no coincide con ningún personaje, así que no se les seguirá.',
    );
  }
  if (enEspera.length > 0) {
    lineas.push(
      `-# ⏳ La API de Albion no responde: ${enEspera.map((u) => `<@${u}>`).join(' ')} ` +
        'quedan a la espera y se reintentará en cada sondeo.',
    );
  }

  await enviarAlHilo(clienteDiscord, a, {
    content: lineas.join('\n'),
    allowedMentions: SIN_PING,
  });
}

/**
 * Sondea a todos los personajes seguidos y guarda lo que sea nuevo dentro de
 * la ventana. Devuelve lo que se ha añadido, en orden cronológico.
 *
 * Se sondea también a quien ya salió de la party: con el retraso de la API sus
 * kills de cuando estaba dentro llegan bastante después.
 */
async function recogerEventos(a: Actividad, ventana: Ventana): Promise<EventoKb[]> {
  const kb = a.killboard;
  if (!kb) return [];

  const personajes = Object.values(kb.personajes)
    .map((m) => m.personaje)
    .filter((p): p is NonNullable<typeof p> => p !== null);
  if (personajes.length === 0) return [];

  const lotes = await Promise.all(personajes.map((p) => clienteAlbion.eventosDe(p.albionId)));
  const nuevos = eventosNuevos(lotes.flat(), kb, ventana);
  if (nuevos.length === 0) return [];

  kb.eventos.push(...nuevos);
  guardarActividad(a);
  return nuevos;
}

/** Un sondeo de una actividad en curso: busca eventos nuevos y los publica. */
async function sondearActividad(clienteDiscord: Client, a: Actividad): Promise<void> {
  const ahora = Date.now();
  const recienSeguidos = await sincronizarRoster(clienteDiscord, a, ahora);

  const kb = a.killboard;
  if (!kb) return;

  if (recienSeguidos.length > 0) {
    const nombres = recienSeguidos
      .map((u) => kb.personajes[u]?.personaje?.nombre)
      .filter(Boolean)
      .map((n) => `**${n}**`)
      .join(', ');
    await enviarAlHilo(clienteDiscord, a, {
      content: `-# 📡 Ahora sigo también a ${nombres}.`,
      allowedMentions: SIN_PING,
    });
  }

  const nuevos = await recogerEventos(a, { desdeTs: a.iniciadaTs ?? a.creadaTs });
  for (const evento of nuevos) {
    await enviarAlHilo(clienteDiscord, a, {
      embeds: [embedEvento(evento)],
      allowedMentions: SIN_PING,
    });
  }
}

/**
 * Sondeo de una actividad ya cerrada: la API reporta con varios minutos de
 * retraso, así que al cerrar todavía faltaban kills por aparecer. Se recogen
 * los que caen dentro de la ventana de la sesión y se repinta el resumen del
 * historial. No se publica nada en el hilo: ya no existe.
 */
async function recogerTardios(clienteDiscord: Client, a: Actividad): Promise<void> {
  const nuevos = await recogerEventos(a, {
    desdeTs: a.iniciadaTs ?? a.creadaTs,
    hastaTs: a.cerradaTs,
  });

  if (nuevos.length > 0) {
    a.eventosTardios = (a.eventosTardios ?? 0) + nuevos.length;
    guardarActividad(a);
    await reeditarResumenHistorial(clienteDiscord, a);
    console.log(`[killboard] ${nuevos.length} evento(s) tardío(s) en la actividad ${a.id}.`);
  }

  if (Date.now() >= (a.recogidaHastaTs ?? 0)) {
    delete a.recogidaHastaTs;
    // Se borra solo si al cerrar se borró su mensaje: si BORRAR_AL_CERRAR está
    // apagado el mensaje sigue en el canal y la actividad debe seguir detrás.
    if (config.borrarAlCerrar) borrarActividad(a.id);
    else guardarActividad(a);
    console.log(`[killboard] Recogida cerrada en la actividad ${a.id}.`);
  }
}

function avisarFallo(err: unknown): void {
  fallosSeguidos++;
  if (fallosSeguidos === 1 || fallosSeguidos % CADA_CUANTOS_FALLOS_AVISAR === 0) {
    const motivo = err instanceof Error ? err.message : String(err);
    console.warn(`[killboard] Tick descartado (${fallosSeguidos} seguidos): ${motivo}`);
  }
}

/** Sondea las actividades en curso y las que están en recogida. Nunca lanza. */
async function tick(): Promise<void> {
  const enUso = cliente;
  if (!enUso || sondeando) return;
  sondeando = true;
  try {
    const actividades = todas();

    for (const a of actividades.filter((x) => x.estado === 'en_curso' && x.hiloId)) {
      await conBloqueo(a.id, () => sondearActividad(enUso, a));
    }

    for (const a of actividades.filter((x) => x.estado === 'finalizada' && x.recogidaHastaTs)) {
      await conBloqueo(a.id, () => recogerTardios(enUso, a));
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
    `[killboard] Sondeando ${config.killboard.region} cada ${config.killboard.intervaloSegundos}s ` +
      `(margen de recogida: ${config.killboard.margenMinutos} min).`,
  );
}

export function detenerKillboard(): void {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}
