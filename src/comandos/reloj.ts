/**
 * `/reloj-utc` — convierte un canal de voz en un reloj con la hora UTC.
 *
 * El canal se bloquea para @everyone (no se puede entrar, pero se ve) y su
 * nombre pasa a ser `∎∳14:47 𝐔𝐓𝐂⌚`, refrescado cada minuto por
 * `core/reloj.ts`.
 */
import { ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction, GuildMember, VoiceChannel } from 'discord.js';
import type { Comando } from './tipos.js';
import { borrarReloj, guardarReloj, obtenerReloj } from '../almacen.js';
import { detenerReloj, iniciarReloj, nombreReloj, relojActivo } from '../core/reloj.js';
import { esStaff } from '../core/permisos.js';

const MOTIVO = 'Reloj UTC';

const SIN_PERMISO =
  '🚫 Solo los oficiales pueden tocar el reloj UTC (hace falta *Gestionar servidor* ' +
  'o uno de los roles de admin configurados).';

/** Devuelve el canal al nombre que tenía antes de ser un reloj. Sin drama si falla. */
async function restaurarNombre(
  interaccion: ChatInputCommandInteraction,
  canalId: string,
  nombre: string,
): Promise<boolean> {
  try {
    const canal = await interaccion.client.channels.fetch(canalId);
    if (!canal || !('setName' in canal)) return false;
    await (canal as VoiceChannel).setName(nombre, MOTIVO);
    return true;
  } catch (err) {
    console.warn(`[reloj] No he podido restaurar el nombre de ${canalId}:`, err);
    return false;
  }
}

async function activar(interaccion: ChatInputCommandInteraction): Promise<void> {
  const guild = interaccion.guild;
  if (!guild) return;

  const elegido = interaccion.options.getChannel('canal', true);
  const canal = await guild.channels.fetch(elegido.id).catch(() => null);
  if (!canal || canal.type !== ChannelType.GuildVoice) {
    await interaccion.editReply('❌ Ese canal no es un canal de voz de este servidor.');
    return;
  }

  const yo = guild.members.me;
  const permisos = yo && canal.permissionsFor(yo);
  if (!permisos?.has(PermissionFlagsBits.ManageChannels)) {
    await interaccion.editReply(
      `❌ No puedo renombrar <#${canal.id}>: me falta el permiso **Gestionar canales** ahí.`,
    );
    return;
  }
  if (!permisos.has(PermissionFlagsBits.ManageRoles)) {
    await interaccion.editReply(
      `❌ No puedo bloquear <#${canal.id}>: me falta el permiso **Gestionar roles** ahí.`,
    );
    return;
  }

  // Si ya había un reloj en OTRO canal, ese vuelve a su nombre de siempre.
  const anterior = obtenerReloj();
  if (anterior && anterior.canalId !== canal.id) {
    detenerReloj();
    await restaurarNombre(interaccion, anterior.canalId, anterior.nombreOriginal);
  }

  // Al reactivar sobre el mismo canal, el nombre "original" es el de antes del
  // reloj, no la hora que esté puesta ahora mismo.
  const nombreOriginal =
    anterior?.canalId === canal.id ? anterior.nombreOriginal : canal.name;

  try {
    await canal.permissionOverwrites.edit(guild.roles.everyone, { Connect: false }, { reason: MOTIVO });
  } catch (err) {
    await interaccion.editReply(
      `❌ No he podido bloquear la entrada al canal: ${(err as Error).message}`,
    );
    return;
  }

  guardarReloj({
    guildId: guild.id,
    canalId: canal.id,
    nombreOriginal,
    activadoPor: interaccion.user.id,
    activadoTs: Date.now(),
  });
  await iniciarReloj(interaccion.client);

  await interaccion.editReply(
    `⌚ <#${canal.id}> es ahora el reloj UTC: \`${nombreReloj(new Date())}\`.\n` +
      '> Nadie puede entrar al canal (queda visible, pero sin conexión).\n' +
      '> Discord limita los cambios de nombre a **2 cada 10 minutos**, así que ' +
      'intento refrescar cada minuto y algunos ticks se perderán: la hora puede ' +
      'ir unos minutos por detrás.',
  );
}

async function desactivar(interaccion: ChatInputCommandInteraction): Promise<void> {
  const estado = obtenerReloj();
  if (!estado) {
    await interaccion.editReply('ℹ️ No hay ningún reloj UTC activo.');
    return;
  }

  detenerReloj();
  borrarReloj();
  const restaurado = await restaurarNombre(interaccion, estado.canalId, estado.nombreOriginal);

  await interaccion.editReply(
    `🛑 Reloj apagado en <#${estado.canalId}>.\n` +
      (restaurado
        ? `> Le he devuelto su nombre: **${estado.nombreOriginal}**.\n`
        : '> No he podido devolverle el nombre (rate limit o canal borrado); revísalo a mano.\n') +
      '> El bloqueo de conexión sigue puesto: quítalo tú si quieres que se pueda entrar.',
  );
}

async function estado(interaccion: ChatInputCommandInteraction): Promise<void> {
  const guardado = obtenerReloj();
  if (!guardado) {
    await interaccion.editReply(
      'ℹ️ No hay ningún reloj UTC activo. Actívalo con `/reloj-utc activar canal:<canal de voz>`.',
    );
    return;
  }

  const canal = await interaccion.client.channels.fetch(guardado.canalId).catch(() => null);
  const nombreActual = canal && 'name' in canal ? canal.name : '(canal no encontrado)';

  await interaccion.editReply(
    `⌚ Reloj UTC en <#${guardado.canalId}>\n` +
      `> Nombre ahora: \`${nombreActual}\`\n` +
      `> Debería marcar: \`${nombreReloj(new Date())}\`\n` +
      `> Nombre original: **${guardado.nombreOriginal}**\n` +
      `> Activado por <@${guardado.activadoPor}> <t:${Math.floor(guardado.activadoTs / 1000)}:R>\n` +
      `> Refresco: ${relojActivo() ? 'cada minuto ✅' : 'parado ⚠️ (reinicia el bot)'}`,
  );
}

export const comandoReloj: Comando = {
  data: new SlashCommandBuilder()
    .setName('reloj-utc')
    .setDescription('Convierte un canal de voz en un reloj con la hora UTC')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName('activar')
        .setDescription('Bloquea un canal de voz y pone la hora UTC en su nombre')
        .addChannelOption((o) =>
          o
            .setName('canal')
            .setDescription('Canal de voz que hará de reloj')
            .addChannelTypes(ChannelType.GuildVoice)
            .setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s.setName('desactivar').setDescription('Para el reloj y devuelve al canal su nombre'),
    )
    .addSubcommand((s) => s.setName('estado').setDescription('Muestra qué canal hace de reloj')),

  async ejecutar(interaccion) {
    const miembro = interaccion.member as GuildMember | null;
    if (!interaccion.guild || !miembro || !esStaff(miembro)) {
      await interaccion.reply({ content: SIN_PERMISO, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaccion.deferReply({ flags: MessageFlags.Ephemeral });

    switch (interaccion.options.getSubcommand()) {
      case 'activar':
        await activar(interaccion);
        return;
      case 'desactivar':
        await desactivar(interaccion);
        return;
      default:
        await estado(interaccion);
    }
  },
};
