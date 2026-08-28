import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type {
  ChatInputCommandInteraction,
  GuildMember,
  ModalSubmitInteraction,
} from 'discord.js';
import type { Comando } from './tipos.js';
import type { Actividad, TipoActividad } from '../tipos.js';
import { TIPO_CUSTOM_ID, listarTipos, obtenerTipo, plazasTotales } from '../tiposActividad.js';
import { crearActividad } from '../core/actividad.js';
import { publicarActividad } from '../core/publicar.js';
import { modalActividadCustom } from '../core/componentes.js';
import { MSG_SIN_PERMISO_CREAR, puedeCrear } from '../core/permisos.js';
import { config } from '../config.js';

/**
 * Crea y publica la actividad, y contesta al líder. La interacción tiene que
 * venir ya diferida en efímero: la usan tanto el comando como el modal de la
 * actividad personalizada.
 */
export async function lanzarActividad(
  interaccion: ChatInputCommandInteraction | ModalSubmitInteraction,
  tipo: TipoActividad,
  opciones: { titulo?: string; campos: Partial<Actividad['campos']>; invitados: boolean },
): Promise<void> {
  const actividad = crearActividad({
    tipo,
    guildId: interaccion.guildId!,
    canalId: config.canalActividadesId,
    liderId: interaccion.user.id,
    titulo: opciones.titulo,
    campos: opciones.campos,
  });
  actividad.invitadoPingeado = opciones.invitados;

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

  const enlace = `https://discord.com/channels/${actividad.guildId}/${actividad.canalId}/${actividad.mensajeId}`;
  await interaccion.editReply(
    [
      `✅ Actividad publicada: ${enlace}`,
      `🧵 Hilo: <#${actividad.hiloId}> — ahí tienes los botones para gestionarla.`,
    ].join('\n'),
  );
}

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
        name: (t.id === TIPO_CUSTOM_ID
          ? `${t.emoji} ${t.nombre} — título y plazas los pones tú`
          : `${t.emoji ?? '📋'} ${t.nombre} (${plazasTotales(t)} plazas)`
        ).slice(0, 100),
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

    // La personalizada no trae puestos ni datos: se piden en un modal, que hay
    // que abrir como primera respuesta (no vale diferir antes).
    if (tipo.id === TIPO_CUSTOM_ID) {
      await interaccion.showModal(
        modalActividadCustom({
          titulo: interaccion.options.getString('titulo') ?? undefined,
          hora: interaccion.options.getString('hora') ?? undefined,
          lugar: interaccion.options.getString('lugar') ?? undefined,
          info: interaccion.options.getString('info') ?? undefined,
          invitados: interaccion.options.getBoolean('invitados') ?? false,
        }),
      );
      return;
    }

    await interaccion.deferReply({ flags: MessageFlags.Ephemeral });

    await lanzarActividad(interaccion, tipo, {
      titulo: interaccion.options.getString('titulo') ?? undefined,
      campos: {
        hora: interaccion.options.getString('hora') ?? undefined,
        lugar: interaccion.options.getString('lugar') ?? undefined,
        build: interaccion.options.getString('build') ?? undefined,
        montura: interaccion.options.getString('montura') ?? undefined,
        info: interaccion.options.getString('info') ?? undefined,
      },
      invitados: interaccion.options.getBoolean('invitados') ?? tipo.pingInvitadoInicial ?? false,
    });
  },
};
