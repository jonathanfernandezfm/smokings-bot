import {
  ChannelType,
  DiscordAPIError,
  RESTJSONErrorCodes,
  SnowflakeUtil,
  type Client,
  type Message,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import { config } from '../config.js';
import type { Actividad } from '../tipos.js';
import { borrarActividad, guardarActividad } from '../almacen.js';
import {
  esActiva,
  estaLlena,
  plazasComprometidas,
  plazasTotales,
  refrescarEstado,
} from './actividad.js';
import { debeEsperarTurno } from './permisos.js';
import { filasAdmin, filasApuntarse, filaReclamar } from './componentes.js';
import { embedResumen, renderMensajePrincipal, renderPanel } from './render.js';
import { nombreHilo, tituloLimpio } from '../util/estilo.js';

const SIN_PING = { parse: [] as never[] };

function esErrorDeRecursoBorrado(err: unknown): boolean {
  return (
    err instanceof DiscordAPIError &&
    [
      RESTJSONErrorCodes.UnknownMessage,
      RESTJSONErrorCodes.UnknownChannel,
      RESTJSONErrorCodes.MissingAccess,
    ].includes(err.code as number)
  );
}

export async function obtenerCanalActividades(client: Client): Promise<TextChannel> {
  const canal = await client.channels.fetch(config.canalActividadesId);
  if (!canal || canal.type !== ChannelType.GuildText) {
    throw new Error(
      `CANAL_ACTIVIDADES_ID (${config.canalActividadesId}) no es un canal de texto accesible.`,
    );
  }
  return canal;
}

export async function obtenerHilo(client: Client, a: Actividad): Promise<ThreadChannel | null> {
  if (!a.hiloId) return null;
  try {
    const canal = await client.channels.fetch(a.hiloId);
    return canal?.isThread() ? canal : null;
  } catch (err) {
    if (esErrorDeRecursoBorrado(err)) return null;
    throw err;
  }
}

export async function obtenerMensajePrincipal(
  client: Client,
  a: Actividad,
): Promise<Message | null> {
  try {
    const canal = await client.channels.fetch(a.canalId);
    if (!canal?.isTextBased()) return null;
    return await canal.messages.fetch(a.mensajeId);
  } catch (err) {
    if (esErrorDeRecursoBorrado(err)) return null;
    throw err;
  }
}

/** Reabre el hilo si Discord lo archivó, para poder escribir en él. */
async function desarchivar(hilo: ThreadChannel): Promise<void> {
  if (hilo.archived && hilo.manageable) {
    await hilo.setArchived(false).catch(() => undefined);
  }
}

/**
 * Cierra el hilo de una actividad terminada: lo bloquea para que nadie siga
 * escribiendo y, si ARCHIVAR_AL_CERRAR está encendido, lo archiva. El bloqueo
 * es lo que lo deja cerrado de verdad: un hilo solo archivado se reabre en
 * cuanto alguien escribe en él.
 */
async function cerrarHilo(hilo: ThreadChannel, motivo: string): Promise<void> {
  if (!hilo.manageable) return;
  await hilo.setLocked(true, motivo).catch(() => undefined);
  if (config.archivarAlCerrar) {
    await hilo.setArchived(true, motivo).catch(() => undefined);
  }
}

/**
 * Espera entre cerrar una actividad y borrar su hilo. Borrarlo en el mismo
 * instante en que se bloquea y se borra su mensaje puede chocar con esas
 * operaciones todavía en vuelo en Discord.
 */
const ESPERA_BORRADO_HILO_MS = 5_000;

/**
 * Borra el hilo pasado ESPERA_BORRADO_HILO_MS, sin bloquear a quien cierra la
 * actividad. Si el bot se reinicia antes, el hilo se queda bloqueado.
 */
function programarBorradoHilo(hilo: ThreadChannel, motivo: string): void {
  setTimeout(() => {
    hilo.delete(motivo).catch((err) => {
      if (esErrorDeRecursoBorrado(err)) return;
      console.error(`[publicar] No he podido borrar el hilo ${hilo.id}:`, err);
    });
  }, ESPERA_BORRADO_HILO_MS).unref();
}

type EstadoHilo = Pick<
  ThreadChannel,
  'archived' | 'locked' | 'archiveTimestamp' | 'autoArchiveDuration' | 'lastMessageId' | 'createdTimestamp'
>;

/** Margen para no confundir un auto-archivado que Discord aplica con retraso. */
const MARGEN_AUTO_ARCHIVO_MS = 60_000;

/**
 * Indica si alguien ha cerrado el hilo a propósito: bloqueado o archivado
 * antes de que Discord lo archive por inactividad. El auto-archivado no cuenta:
 * el bot reabre esos hilos al refrescar, así que la actividad sigue viva.
 * `antes` es el hilo previo al cambio (evento ThreadUpdate); sin él solo se
 * mira el estado actual (p. ej. al arrancar).
 */
export function hiloCerradoAMano(hilo: EstadoHilo, antes?: EstadoHilo | null): boolean {
  if (hilo.locked && !antes?.locked) return true;
  if (!hilo.archived || antes?.archived) return false;
  if (!hilo.archiveTimestamp || !hilo.autoArchiveDuration) return true;

  // La inactividad cuenta desde el último mensaje o desde la última vez que se
  // reabrió el hilo, lo que sea más reciente.
  const ultimaActividad = Math.max(
    hilo.lastMessageId ? SnowflakeUtil.timestampFrom(hilo.lastMessageId) : 0,
    hilo.createdTimestamp ?? 0,
    antes?.archiveTimestamp ?? 0,
  );
  const inactivo = hilo.archiveTimestamp - ultimaActividad;
  return inactivo < hilo.autoArchiveDuration * 60_000 - MARGEN_AUTO_ARCHIVO_MS;
}

type HiloReabrible = EstadoHilo & Pick<ThreadChannel, 'manageable' | 'setArchived' | 'setLocked'>;

/**
 * Cerrar el hilo a mano ya no cierra la actividad. Si aún no había empezado
 * el bot lo reabre: si no, se quedaría cerrada para siempre con el líder sin
 * botones. Una actividad en curso se deja como está; el barrido de caducidad
 * la finaliza al cumplirse su plazo. Las actividades ya cerradas no se tocan:
 * es el propio bot quien bloquea su hilo al cerrarlas.
 *
 * Sin `antes` (al arrancar) cuenta como cerrado cualquier hilo archivado o
 * bloqueado. Devuelve si lo ha reabierto.
 */
export async function reabrirSiHiloCerrado(
  a: Actividad,
  hilo: HiloReabrible,
  antes?: EstadoHilo | null,
): Promise<boolean> {
  if (!esActiva(a) || a.estado === 'en_curso') return false;
  const cerrado = antes ? hiloCerradoAMano(hilo, antes) : hilo.archived || hilo.locked;
  if (!cerrado || !hilo.manageable) return false;

  console.log(`[publicar] Hilo de la actividad ${a.id} cerrado en Discord sin empezar; lo reabro.`);
  const { archived, locked } = hilo;
  if (archived) await hilo.setArchived(false, 'La actividad sigue abierta').catch(() => undefined);
  if (locked) await hilo.setLocked(false, 'La actividad sigue abierta').catch(() => undefined);
  return true;
}

/**
 * Publica el mensaje principal en el canal de actividades, abre el hilo y
 * deja dentro el panel para apuntarse.
 */
export async function publicarActividad(client: Client, a: Actividad): Promise<Actividad> {
  const canal = await obtenerCanalActividades(client);

  const rolesAPingear = [config.rolMiembroId];
  if (a.invitadoPingeado) rolesAPingear.push(config.rolInvitadoId);

  const mensaje = await canal.send({
    content: renderMensajePrincipal(a),
    allowedMentions: { roles: rolesAPingear, users: [a.liderId] },
  });
  a.mensajeId = mensaje.id;
  a.canalId = canal.id;

  const hilo = await mensaje.startThread({
    name: nombreHilo(a.titulo),
    autoArchiveDuration: config.autoArchivoMinutos,
    reason: `Actividad ${a.id} creada por ${a.liderId}`,
  });
  a.hiloId = hilo.id;

  // El hilo se queda la gestión (solo la usa el líder) y el mensaje principal
  // el desplegable de apuntarse, que es lo que mira todo el mundo.
  const panel = await hilo.send({
    content: renderPanel(a),
    components: filasAdmin(a),
    allowedMentions: SIN_PING,
  });
  a.mensajePanelId = panel.id;
  await panel.pin().catch(() => undefined);

  // Ahora que existe el hilo, el mensaje principal puede enlazarlo.
  await mensaje.edit({
    content: renderMensajePrincipal(a),
    components: filasApuntarse(a),
    allowedMentions: SIN_PING,
  });

  guardarActividad(a);
  return a;
}

/**
 * Reescribe el mensaje principal y el panel del hilo con el estado actual.
 * Si el mensaje ya no existe, la actividad se descarta del almacén.
 */
export async function refrescar(client: Client, a: Actividad): Promise<void> {
  refrescarEstado(a);
  guardarActividad(a);

  const mensaje = await obtenerMensajePrincipal(client, a);
  if (!mensaje) {
    console.warn(`[publicar] Mensaje de la actividad ${a.id} no encontrado; se elimina del almacén.`);
    borrarActividad(a.id);
    return;
  }

  await mensaje.edit({
    content: renderMensajePrincipal(a),
    components: filasApuntarse(a),
    allowedMentions: SIN_PING,
  });

  const hilo = await obtenerHilo(client, a);
  if (!hilo || !a.mensajePanelId) return;

  await desarchivar(hilo);
  try {
    const panel = await hilo.messages.fetch(a.mensajePanelId);
    await panel.edit({
      content: renderPanel(a),
      components: filasAdmin(a),
      allowedMentions: SIN_PING,
    });
  } catch (err) {
    if (!esErrorDeRecursoBorrado(err)) throw err;
    // El panel se borró: lo volvemos a crear.
    await desarchivar(hilo);
    const nuevo = await hilo.send({
      content: renderPanel(a),
      components: filasAdmin(a),
      allowedMentions: SIN_PING,
    });
    a.mensajePanelId = nuevo.id;
    await nuevo.pin().catch(() => undefined);
    guardarActividad(a);
  }
}

/** Envía un mensaje al hilo de la actividad, reabriéndolo si hacía falta. */
export async function enviarAlHilo(
  client: Client,
  a: Actividad,
  contenido: Parameters<ThreadChannel['send']>[0],
): Promise<Message | null> {
  const hilo = await obtenerHilo(client, a);
  if (!hilo) return null;
  await desarchivar(hilo);
  return hilo.send(contenido);
}

/** Avisa al líder en el hilo cuando la party se completa. */
export async function avisarPartyLlena(client: Client, a: Actividad): Promise<void> {
  if (a.avisoLlenaEnviado || !estaLlena(a) || !esActiva(a)) return;
  a.avisoLlenaEnviado = true;
  // Una actividad ya iniciada no vuelve atrás a "llena".
  if (a.estado === 'abierta') a.estado = 'llena';
  guardarActividad(a);

  await enviarAlHilo(client, a, {
    content:
      `🎉 <@${a.liderId}> **Party completa** — ${plazasComprometidas(a)}/${plazasTotales(a)}. Ya puedes iniciar.`,
    allowedMentions: { users: [a.liderId] },
  });
}

/**
 * Primero de la cola de ese puesto que pueda ocuparlo ya. Mientras no se haya
 * pingeado a invitados los externos siguen en la cola pero no pueden cobrarse
 * el hueco, así que ofrecérselo lo dejaría parado sin que nadie más pueda
 * cogerlo.
 */
async function primeroQuePuedeEntrar(
  client: Client,
  a: Actividad,
  puestoId: string,
): Promise<string | undefined> {
  const enCola = a.cola.filter((e) => e.puestoId === puestoId).map((e) => e.usuarioId);
  if (enCola.length === 0 || a.invitadoPingeado) return enCola[0];

  const guild = await client.guilds.fetch(a.guildId).catch(() => null);
  if (!guild) return enCola[0];

  for (const usuarioId of enCola) {
    const miembro = await guild.members.fetch(usuarioId).catch(() => null);
    // Si no se puede comprobar (se fue del server, API caída) no lo saltamos:
    // el peor caso es el de siempre, que no llegue a reclamar el hueco.
    if (!miembro || !debeEsperarTurno(miembro, a)) return usuarioId;
  }
  return undefined;
}

/**
 * Al quedar un hueco libre se avisa al primero de la COLA de ese puesto que
 * pueda cogerlo. FILL no se toca: esa gente la coloca el líder a mano. No
 * promociona automáticamente: la persona confirma con un botón.
 */
export async function ofrecerHueco(client: Client, a: Actividad, puestoId: string): Promise<void> {
  if (!esActiva(a)) return;
  if (estaLlena(a)) return;
  const candidato = await primeroQuePuedeEntrar(client, a, puestoId);
  if (!candidato) return;
  const p = a.puestos.find((x) => x.id === puestoId);
  if (!p || p.ocupantes.length >= p.cupo) return;

  await enviarAlHilo(client, a, {
    content:
      `⏳ <@${candidato}> se ha liberado **${p.emoji} ${p.nombre}** y eres el siguiente de la COLA.`,
    components: filaReclamar(a, puestoId),
    allowedMentions: { users: [candidato] },
  });

  if (config.avisarPorMd) {
    try {
      const usuario = await client.users.fetch(candidato);
      await usuario.send(
        `🔁 Se ha liberado **${p.nombre}** en **${tituloLimpio(a.titulo)}**: ` +
          `https://discord.com/channels/${a.guildId}/${a.hiloId}`,
      );
    } catch {
      /* MD cerrados: el aviso del hilo es suficiente */
    }
  }
}

/**
 * Publica el resumen en el canal de historial. Devuelve el mensaje publicado:
 * es la copia que sobrevive al borrado, así que sin ella no borramos nada, y
 * además hay que poder reeditarla si llegan eventos tardíos.
 */
async function publicarEnHistorial(
  client: Client,
  a: Actividad,
  motivo: string | undefined,
  conEnlace: boolean,
): Promise<Message | null> {
  if (!config.canalHistorialId) return null;
  try {
    const canal = await client.channels.fetch(config.canalHistorialId);
    if (!canal?.isTextBased() || !('send' in canal)) return null;
    return await canal.send({
      embeds: [embedResumen(a, motivo, conEnlace)],
      allowedMentions: SIN_PING,
    });
  } catch (err) {
    console.error('[publicar] No he podido escribir en el canal de historial:', err);
    return null;
  }
}

/**
 * Repinta el resumen que ya está en el historial. Se usa cuando llegan kills
 * tardíos: el resumen que se publicó al cerrar se queda corto y hay que
 * ponerlo al día en su sitio, no publicar otro debajo.
 */
export async function reeditarResumenHistorial(client: Client, a: Actividad): Promise<void> {
  if (!a.historial) return;
  try {
    const canal = await client.channels.fetch(a.historial.canalId);
    if (!canal?.isTextBased() || !('messages' in canal)) return;
    const mensaje = await canal.messages.fetch(a.historial.mensajeId);
    await mensaje.edit({
      embeds: [embedResumen(a, a.motivoCierre, false)],
      allowedMentions: SIN_PING,
    });
  } catch (err) {
    if (esErrorDeRecursoBorrado(err)) return;
    console.error('[publicar] No he podido actualizar el resumen del historial:', err);
  }
}

/**
 * Deja la actividad en "recogida": el killboard la seguirá sondeando un rato
 * para pillar los kills que la API reporta con retraso, y luego la cerrará del
 * todo. Devuelve si se ha abierto. No tiene sentido en una actividad
 * cancelada, ni sin killboard, ni sin un resumen en el historial que reeditar.
 */
function abrirRecogida(a: Actividad): boolean {
  const margen = config.killboard.margenMinutos * 60_000;
  const siguio = Object.keys(a.killboard?.personajes ?? {}).length > 0;
  if (a.estado !== 'finalizada' || margen <= 0 || !siguio || !a.historial) return false;
  a.recogidaHastaTs = (a.cerradaTs ?? Date.now()) + margen;
  guardarActividad(a);
  return true;
}

/**
 * Cierra la actividad (finalizada o cancelada). Por defecto borra el mensaje
 * del canal —y con él su hilo— para que la lista de actividades solo tenga las
 * vivas; el resumen queda en el canal de historial. Si no hay historial donde
 * dejarlo (o BORRAR_AL_CERRAR está apagado), el mensaje se queda en su sitio
 * marcado como cerrado. En cualquier caso el hilo acaba cerrado: o se bloquea y
 * se borra al rato, o se bloquea (y archiva) para que nadie siga escribiendo.
 */
export async function cerrarActividad(
  client: Client,
  a: Actividad,
  estado: 'finalizada' | 'cancelada',
  motivo?: string,
): Promise<void> {
  a.estado = estado;
  a.cerradaTs = Date.now();
  a.motivoCierre = motivo;
  guardarActividad(a);

  const quiereBorrar = config.borrarAlCerrar;
  const mensajeHistorial = await publicarEnHistorial(client, a, motivo, !quiereBorrar);
  const enHistorial = mensajeHistorial !== null;
  if (mensajeHistorial) {
    a.historial = { canalId: mensajeHistorial.channelId, mensajeId: mensajeHistorial.id };
    guardarActividad(a);
  }

  if (quiereBorrar && !enHistorial) {
    console.warn(
      `[publicar] Actividad ${a.id}: no he podido dejar el resumen en el historial ` +
        '(¿falta CANAL_HISTORIAL_ID?), así que no borro el mensaje.',
    );
  }

  const mensaje = await obtenerMensajePrincipal(client, a);

  if (quiereBorrar && enHistorial) {
    // Borrar el mensaje NO borra su hilo: Discord lo deja huérfano y abierto.
    // Primero se cierra todo (hilo bloqueado y mensaje borrado) y el hilo se
    // borra al rato. Si el borrado falla, al menos queda bloqueado.
    const motivoHilo = `Actividad ${estado}`;
    const hilo = await obtenerHilo(client, a).catch(() => null);
    if (hilo) await cerrarHilo(hilo, motivoHilo);
    if (mensaje) await mensaje.delete().catch(() => undefined);
    if (hilo) programarBorradoHilo(hilo, motivoHilo);
    // Si se abre la recogida, la actividad se queda un rato más en el almacén
    // para poder pillar los kills que la API todavía no ha publicado.
    if (!abrirRecogida(a)) borrarActividad(a.id);
    return;
  }

  // Sin borrado la actividad se queda donde estaba, pero igualmente abrimos la
  // recogida para que el resumen del historial se ponga al día.
  abrirRecogida(a);

  if (mensaje) {
    await mensaje.edit({
      content: renderMensajePrincipal(a),
      components: [],
      allowedMentions: SIN_PING,
    });
  }

  const hilo = await obtenerHilo(client, a);
  if (!hilo) return;

  await desarchivar(hilo);
  await hilo
    .send({ embeds: [embedResumen(a, motivo)], allowedMentions: SIN_PING })
    .catch(() => undefined);

  if (a.mensajePanelId) {
    await hilo.messages
      .fetch(a.mensajePanelId)
      .then((p) => p.edit({ content: renderPanel(a), components: [] }))
      .catch(() => undefined);
  }

  await cerrarHilo(hilo, `Actividad ${estado}`);
}
