import {
  ChannelType,
  DiscordAPIError,
  RESTJSONErrorCodes,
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
  plazasOcupadas,
  plazasTotales,
  refrescarEstado,
  siguienteParaHueco,
} from './actividad.js';
import { filasMensajePrincipal, filasPanel, filaReclamar } from './componentes.js';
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

  const panel = await hilo.send({
    content: renderPanel(a),
    components: filasPanel(a),
    allowedMentions: SIN_PING,
  });
  a.mensajePanelId = panel.id;
  await panel.pin().catch(() => undefined);

  // Ahora que existe el hilo, el mensaje principal puede enlazarlo.
  await mensaje.edit({
    content: renderMensajePrincipal(a),
    components: filasMensajePrincipal(a),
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
    components: filasMensajePrincipal(a),
    allowedMentions: SIN_PING,
  });

  const hilo = await obtenerHilo(client, a);
  if (!hilo || !a.mensajePanelId) return;

  try {
    const panel = await hilo.messages.fetch(a.mensajePanelId);
    await panel.edit({
      content: renderPanel(a),
      components: filasPanel(a),
      allowedMentions: SIN_PING,
    });
  } catch (err) {
    if (!esErrorDeRecursoBorrado(err)) throw err;
    // El panel se borró: lo volvemos a crear.
    await desarchivar(hilo);
    const nuevo = await hilo.send({
      content: renderPanel(a),
      components: filasPanel(a),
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
      `🎉 <@${a.liderId}> **Party completa** — ${plazasOcupadas(a)}/${plazasTotales(a)}. Ya puedes iniciar.`,
    allowedMentions: { users: [a.liderId] },
  });
}

/**
 * Al quedar un hueco libre, se ofrece primero a FILL (juegan cualquier rol) y,
 * si no hay nadie, al primero de la COLA. No promociona automáticamente: la
 * persona confirma con un botón.
 */
export async function ofrecerHueco(client: Client, a: Actividad, puestoId: string): Promise<void> {
  if (!esActiva(a)) return;
  const siguiente = siguienteParaHueco(a);
  if (!siguiente) return;
  const p = a.puestos.find((x) => x.id === puestoId);
  if (!p || p.ocupantes.length >= p.cupo) return;

  const { usuarioId: candidato, origen } = siguiente;
  const porque = origen === 'fill' ? 'estás en FILL' : 'eres el siguiente de la COLA';

  await enviarAlHilo(client, a, {
    content: `🔁 <@${candidato}> se ha liberado **${p.emoji} ${p.nombre}** y ${porque}.`,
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

/** Cierra la actividad (finalizada o cancelada) y ordena el hilo. */
export async function cerrarActividad(
  client: Client,
  a: Actividad,
  estado: 'finalizada' | 'cancelada',
  motivo?: string,
): Promise<void> {
  a.estado = estado;
  a.cerradaTs = Date.now();
  guardarActividad(a);

  const mensaje = await obtenerMensajePrincipal(client, a);
  if (mensaje) {
    await mensaje.edit({
      content: renderMensajePrincipal(a),
      components: [],
      allowedMentions: SIN_PING,
    });
  }

  // Un único embed compacto, reutilizado en el hilo y en el historial.
  const embed = embedResumen(a, motivo);

  const hilo = await obtenerHilo(client, a);
  if (hilo) {
    await desarchivar(hilo);
    await hilo.send({ embeds: [embed], allowedMentions: SIN_PING }).catch(() => undefined);

    if (a.mensajePanelId) {
      await hilo.messages
        .fetch(a.mensajePanelId)
        .then((p) => p.edit({ content: renderPanel(a), components: [] }))
        .catch(() => undefined);
    }

    if (config.archivarAlCerrar && hilo.manageable) {
      await hilo.setArchived(true, `Actividad ${estado}`).catch(() => undefined);
    }
  }

  if (config.canalHistorialId) {
    try {
      const canal = await client.channels.fetch(config.canalHistorialId);
      if (canal?.isTextBased() && 'send' in canal) {
        await canal.send({ embeds: [embed], allowedMentions: SIN_PING });
      }
    } catch {
      /* el historial es opcional */
    }
  }
}
