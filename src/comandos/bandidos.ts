/**
 * `/bandidos` — aviso del evento de bandidos de facciones de Albion en el
 * canal de actividades.
 *
 * No es una actividad: no abre hilo, no tiene puestos ni party ni nadie a
 * quien apuntar. Es un ping al **rol de facción** para que quien esté
 * conectado salga en ese momento.
 *
 * `/rol-bandidos` configura ese rol. Se guarda en el almacén (no en el `.env`)
 * para que los oficiales puedan cambiarlo sin tocar el servidor ni reiniciar.
 */
import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction, GuildMember, Role } from 'discord.js';
import type { Comando } from './tipos.js';
import { config } from '../config.js';
import { borrarRolBandidos, guardarRolBandidos, obtenerRolBandidos } from '../almacen.js';
import { esStaff, puedeCrear } from '../core/permisos.js';
import { obtenerCanalActividades } from '../core/publicar.js';
import { programarBorrado } from '../core/avisos.js';
import { EMOJI_CAMPO } from '../core/render.js';
import { recortar } from '../util/estilo.js';

const SIN_PERMISO =
  '🚫 No tienes permiso para avisar de eventos. Pide a un oficial que te dé el rol de líder.';

const SIN_PERMISO_CONFIG =
  '🚫 Solo los oficiales pueden configurar el rol de facción (hace falta *Gestionar servidor* ' +
  'o uno de los roles de admin configurados).';

const SIN_ROL =
  '⚙️ Todavía no hay rol de facción configurado, así que no sé a quién avisar.\n' +
  '> Un oficial puede ponerlo con `/rol-bandidos poner rol:@tu-facción`.';

/** Valores por defecto: el aviso normal es aquí y ahora, sin requisitos. */
const HORA_POR_DEFECTO = 'AHORA';
const LUGAR_POR_DEFECTO = 'Bridgewatch Royal';
const INFO_POR_DEFECTO = 'Cualquier set o montura';

/** Último aviso enviado, para no reventar el canal a pings. Se olvida al reiniciar. */
let ultimoAvisoTs = 0;

interface OpcionesAviso {
  rolId: string;
  hora: string;
  lugar: string;
  info: string;
  autorId: string;
  /** Momento en que el aviso se borrará solo, si es que se borra. */
  caducaTs?: number;
}

/** Mensaje del aviso: título, las dos líneas de siempre y quién avisa. */
export function renderAvisoBandidos(o: OpcionesAviso): string {
  const campos = [`${EMOJI_CAMPO.hora} **HORA** ${o.hora}`];
  if (o.lugar) campos.push(`${EMOJI_CAMPO.lugar} **LUGAR** ${o.lugar}`);

  const lineas = [`<@&${o.rolId}> 🔔`, '## 🏴 BANDIDOS FACCIONES', campos.join('  ·  ')];
  if (o.info) lineas.push(`ℹ️ ${o.info}`);
  const pie = [
    `📢 Aviso de <@${o.autorId}> · <t:${Math.floor(Date.now() / 1000)}:R>`,
    o.caducaTs ? `se borra <t:${Math.floor(o.caducaTs / 1000)}:R>` : null,
  ].filter(Boolean);
  lineas.push(`-# ${pie.join(' · ')}`);

  return lineas.join('\n').slice(0, 2000);
}

export const comandoBandidos: Comando = {
  data: new SlashCommandBuilder()
    .setName('bandidos')
    .setDescription('Avisa al rol de facción del evento de bandidos de Albion')
    .setDMPermission(false)
    .addStringOption((o) =>
      o.setName('hora').setDescription(`Cuándo empieza (por defecto "${HORA_POR_DEFECTO}")`),
    )
    .addStringOption((o) =>
      o.setName('lugar').setDescription(`Punto de quedada (por defecto "${LUGAR_POR_DEFECTO}")`),
    )
    .addStringOption((o) =>
      o.setName('info').setDescription(`Requisitos (por defecto "${INFO_POR_DEFECTO}")`),
    ),

  async ejecutar(interaccion) {
    const miembro = interaccion.member as GuildMember | null;
    if (!interaccion.guild || !miembro || !puedeCrear(miembro)) {
      await interaccion.reply({ content: SIN_PERMISO, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaccion.deferReply({ flags: MessageFlags.Ephemeral });

    const rol = obtenerRolBandidos();
    if (!rol || rol.guildId !== interaccion.guildId) {
      await interaccion.editReply(SIN_ROL);
      return;
    }

    const restante = config.cooldownPingSegundos * 1000 - (Date.now() - ultimoAvisoTs);
    if (restante > 0) {
      await interaccion.editReply(
        `⏳ Ya se avisó de los bandidos hace nada. Espera **${Math.ceil(restante / 1000)}s** ` +
          'antes de volver a pingear (anti-spam).',
      );
      return;
    }

    const msVida = config.bandidos.vidaAvisoMinutos * 60_000;
    const contenido = renderAvisoBandidos({
      rolId: rol.rolId,
      hora: recortar(interaccion.options.getString('hora') ?? HORA_POR_DEFECTO, 100),
      lugar: recortar(interaccion.options.getString('lugar') ?? LUGAR_POR_DEFECTO, 100),
      info: recortar(interaccion.options.getString('info') ?? INFO_POR_DEFECTO, 200),
      autorId: interaccion.user.id,
      caducaTs: msVida > 0 ? Date.now() + msVida : undefined,
    });

    try {
      const canal = await obtenerCanalActividades(interaccion.client);
      const mensaje = await canal.send({
        content: contenido,
        allowedMentions: { roles: [rol.rolId], users: [] },
      });
      ultimoAvisoTs = Date.now();
      programarBorrado(canal.id, mensaje.id, msVida);
      await interaccion.editReply(
        `✅ Aviso de bandidos publicado para <@&${rol.rolId}>: ${mensaje.url}`,
      );
    } catch (err) {
      console.error('[bandidos] Error publicando el aviso:', err);
      await interaccion.editReply(
        '💥 No he podido publicar el aviso. Revisa que el bot pueda **Enviar mensajes** y ' +
          '**Mencionar @everyone, @here y todos los roles** en el canal de actividades.',
      );
    }
  },
};

// ---------------------------------------------------------------------------
// Configuración del rol de facción
// ---------------------------------------------------------------------------

/**
 * Un rol que no es "mencionable" solo se pinga si el bot tiene *Mencionar
 * todos los roles* en el canal. Se avisa al configurarlo, que es cuando se
 * puede arreglar, y no cuando el aviso ya ha salido mudo.
 */
async function avisoDeMencion(interaccion: ChatInputCommandInteraction, rol: Role): Promise<string> {
  if (rol.mentionable) return '';
  try {
    const canal = await obtenerCanalActividades(interaccion.client);
    const yo = interaccion.guild?.members.me;
    if (yo && canal.permissionsFor(yo)?.has(PermissionFlagsBits.MentionEveryone)) return '';
  } catch {
    // Si el canal no se puede leer, el propio /bandidos ya lo dirá al fallar.
    return '';
  }
  return (
    `\n> ⚠️ **${rol.name}** no es mencionable y a mí me falta *Mencionar @everyone, @here y ` +
    'todos los roles* en el canal de actividades: el aviso saldría sin pingear. Marca el rol ' +
    'como mencionable o dame ese permiso.'
  );
}

async function ponerRol(interaccion: ChatInputCommandInteraction): Promise<void> {
  const rol = interaccion.options.getRole('rol', true) as Role;

  if (rol.id === interaccion.guildId) {
    await interaccion.editReply('❌ `@everyone` no vale como rol de facción.');
    return;
  }

  guardarRolBandidos({
    guildId: interaccion.guildId!,
    rolId: rol.id,
    definidoPor: interaccion.user.id,
    definidoTs: Date.now(),
  });

  await interaccion.editReply({
    content:
      `✅ Los avisos de \`/bandidos\` pingearán a <@&${rol.id}>.` +
      (await avisoDeMencion(interaccion, rol)),
    allowedMentions: { parse: [] },
  });
}

async function quitarRol(interaccion: ChatInputCommandInteraction): Promise<void> {
  const actual = obtenerRolBandidos();
  if (!actual) {
    await interaccion.editReply('ℹ️ No había ningún rol de facción configurado.');
    return;
  }
  borrarRolBandidos();
  await interaccion.editReply({
    content:
      `🗑️ Quitado <@&${actual.rolId}>. \`/bandidos\` no avisará a nadie hasta que ` +
      'configures otro rol con `/rol-bandidos poner`.',
    allowedMentions: { parse: [] },
  });
}

async function verRol(interaccion: ChatInputCommandInteraction): Promise<void> {
  const actual = obtenerRolBandidos();
  if (!actual) {
    await interaccion.editReply(SIN_ROL);
    return;
  }

  const rol = await interaccion.guild?.roles.fetch(actual.rolId).catch(() => null);
  await interaccion.editReply({
    content:
      `🏴 Rol de facción de los avisos de bandidos: <@&${actual.rolId}>\n` +
      `> Nombre: ${rol ? `**${rol.name}**` : '(rol borrado ⚠️)'}\n` +
      `> Configurado por <@${actual.definidoPor}> <t:${Math.floor(actual.definidoTs / 1000)}:R>`,
    allowedMentions: { parse: [] },
  });
}

export const comandoRolBandidos: Comando = {
  data: new SlashCommandBuilder()
    .setName('rol-bandidos')
    .setDescription('Configura el rol de facción al que avisa /bandidos')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName('poner')
        .setDescription('Elige el rol de facción que se pingea en los avisos')
        .addRoleOption((o) => o.setName('rol').setDescription('Rol de la facción').setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName('quitar').setDescription('Deja de avisar a ningún rol (desactiva /bandidos)'),
    )
    .addSubcommand((s) => s.setName('ver').setDescription('Muestra el rol configurado ahora mismo')),

  async ejecutar(interaccion) {
    const miembro = interaccion.member as GuildMember | null;
    if (!interaccion.guild || !miembro || !esStaff(miembro)) {
      await interaccion.reply({ content: SIN_PERMISO_CONFIG, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaccion.deferReply({ flags: MessageFlags.Ephemeral });

    switch (interaccion.options.getSubcommand()) {
      case 'poner':
        await ponerRol(interaccion);
        return;
      case 'quitar':
        await quitarRol(interaccion);
        return;
      default:
        await verRol(interaccion);
    }
  },
};
