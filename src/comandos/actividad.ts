import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { GuildMember } from 'discord.js';
import type { Comando } from './tipos.js';
import { listarTipos, obtenerTipo, plazasTotales } from '../tiposActividad.js';
import { crearActividad } from '../core/actividad.js';
import { publicarActividad } from '../core/publicar.js';
import { MSG_SIN_PERMISO_CREAR, puedeCrear } from '../core/permisos.js';
import { config } from '../config.js';

export const comandoActividad: Comando = {
  data: new SlashCommandBuilder()
    .setName('actividad')
    .setDescription('Lanza una actividad y abre su hilo para apuntarse')
    .setDMPermission(false)
    .addStringOption((o) =>
      o
        .setName('tipo')
        .setDescription('Plantilla de actividad')
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addStringOption((o) =>
      o.setName('hora').setDescription('Hora de salida, p.ej. "AHORA UTC" o "21:30UTC"'),
    )
    .addStringOption((o) => o.setName('lugar').setDescription('Punto de quedada'))
    .addStringOption((o) => o.setName('build').setDescription('Build / tier requerido'))
    .addStringOption((o) => o.setName('montura').setDescription('Montura requerida'))
    .addStringOption((o) => o.setName('info').setDescription('Línea de información extra'))
    .addStringOption((o) => o.setName('titulo').setDescription('Sobrescribe el título de la plantilla'))
    .addBooleanOption((o) =>
      o
        .setName('invitados')
        .setDescription('Pingear también al rol de invitados desde el principio'),
    ),

  async autocompletar(interaccion) {
    const busqueda = interaccion.options.getFocused().toLowerCase();
    const opciones = listarTipos()
      .filter(
        (t) =>
          !busqueda ||
          t.nombre.toLowerCase().includes(busqueda) ||
          t.id.toLowerCase().includes(busqueda),
      )
      .slice(0, 25)
      .map((t) => ({
        name: `${t.emoji ?? '📋'} ${t.nombre} (${plazasTotales(t)} plazas)`.slice(0, 100),
        value: t.id,
      }));
    await interaccion.respond(opciones);
  },

  async ejecutar(interaccion) {
    const miembro = interaccion.member as GuildMember | null;
    if (!miembro || !puedeCrear(miembro)) {
      await interaccion.reply({ content: MSG_SIN_PERMISO_CREAR, flags: MessageFlags.Ephemeral });
      return;
    }

    const tipoId = interaccion.options.getString('tipo', true);
    const tipo = obtenerTipo(tipoId);
    if (!tipo) {
      await interaccion.reply({
        content: `❓ No existe la plantilla \`${tipoId}\`. Usa \`/plantillas\` para ver las disponibles.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaccion.deferReply({ flags: MessageFlags.Ephemeral });

    const actividad = crearActividad({
      tipo,
      guildId: interaccion.guildId!,
      canalId: config.canalActividadesId,
      liderId: interaccion.user.id,
      titulo: interaccion.options.getString('titulo') ?? undefined,
      campos: {
        hora: interaccion.options.getString('hora') ?? undefined,
        lugar: interaccion.options.getString('lugar') ?? undefined,
        build: interaccion.options.getString('build') ?? undefined,
        montura: interaccion.options.getString('montura') ?? undefined,
        info: interaccion.options.getString('info') ?? undefined,
      },
    });

    actividad.invitadoPingeado =
      interaccion.options.getBoolean('invitados') ?? tipo.pingInvitadoInicial ?? false;

    try {
      await publicarActividad(interaccion.client, actividad);
    } catch (err) {
      console.error('[actividad] Error publicando:', err);
      await interaccion.editReply(
        '💥 No he podido publicar la actividad. Revisa que el bot tenga permisos de **Enviar mensajes**, ' +
          '**Crear hilos públicos** y **Gestionar mensajes** en el canal de actividades.',
      );
      return;
    }

    await interaccion.editReply(
      `✅ Actividad publicada: https://discord.com/channels/${actividad.guildId}/${actividad.canalId}/${actividad.mensajeId}\n` +
        `🧵 Hilo de apuntes: <#${actividad.hiloId}>\n` +
        `Gestiona la actividad con los botones del mensaje principal.`,
    );
  },
};
