import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { GuildMember } from 'discord.js';
import type { Comando } from './tipos.js';
import { TIPO_CUSTOM_ID, cargarTipos, listarTipos, plazasTotales } from '../tiposActividad.js';
import { renderResumen } from '../core/render.js';
import { unirse, salir } from '../core/actividad.js';
import { avisarPartyLlena, ofrecerHueco, refrescar } from '../core/publicar.js';
import { msgSinPermisoGestionar, puedeGestionar } from '../core/permisos.js';
import { resolverActividad, responderSinActividad } from '../core/resolver.js';
import { abiertasDe, todas } from '../almacen.js';

export const comandoParty: Comando = {
  data: new SlashCommandBuilder()
    .setName('party')
    .setDescription('Muestra la composición actual de la actividad del hilo')
    .setDMPermission(false)
    .addBooleanOption((o) =>
      o.setName('publico').setDescription('Publicarlo en el hilo en vez de solo para ti'),
    ),

  async ejecutar(interaccion) {
    const actividad = resolverActividad(interaccion);
    if (!actividad) {
      await responderSinActividad(interaccion);
      return;
    }
    const publico = interaccion.options.getBoolean('publico') ?? false;
    await interaccion.reply({
      content: renderResumen(actividad),
      allowedMentions: { parse: [] },
      flags: publico ? undefined : MessageFlags.Ephemeral,
    });
  },
};

export const comandoApuntar: Comando = {
  data: new SlashCommandBuilder()
    .setName('apuntar')
    .setDescription('El líder apunta o saca a alguien de la actividad del hilo')
    .setDMPermission(false)
    .addUserOption((o) => o.setName('usuario').setDescription('A quién').setRequired(true))
    .addStringOption((o) =>
      o
        .setName('puesto')
        .setDescription('Puesto (o "fill" para cualquier rol, o "salir" para sacarle)')
        .setRequired(true)
        .setAutocomplete(true),
    ),

  async autocompletar(interaccion) {
    const actividad = porInteraccion(interaccion.channelId);
    const busqueda = interaccion.options.getFocused().toLowerCase();
    const base = actividad
      ? [
          ...actividad.puestos.map((p) => ({
            name: `${p.emoji} ${p.nombre} (${p.ocupantes.length}/${p.cupo})`.slice(0, 100),
            value: p.id,
          })),
          { name: '🔁 FILL — juega cualquier rol', value: 'fill' },
          { name: '❌ Sacar de la actividad', value: 'salir' },
        ]
      : [{ name: '❌ Sacar de la actividad', value: 'salir' }];
    await interaccion.respond(
      base.filter((o) => o.name.toLowerCase().includes(busqueda)).slice(0, 25),
    );
  },

  async ejecutar(interaccion) {
    const actividad = resolverActividad(interaccion);
    if (!actividad) {
      await responderSinActividad(interaccion);
      return;
    }

    const miembro = interaccion.member as GuildMember | null;
    if (!miembro || !puedeGestionar(miembro, actividad)) {
      await interaccion.reply({
        content: msgSinPermisoGestionar(actividad),
        allowedMentions: { parse: [] },
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const usuario = interaccion.options.getUser('usuario', true);
    const puestoId = interaccion.options.getString('puesto', true);
    await interaccion.deferReply({ flags: MessageFlags.Ephemeral });

    if (puestoId === 'salir') {
      const anterior = actividad.puestos.find((p) => p.ocupantes.includes(usuario.id));
      const r = salir(actividad, usuario.id);
      if (!r.ok) {
        await interaccion.editReply(`ℹ️ <@${usuario.id}> no estaba apuntado.`);
        return;
      }
      await refrescar(interaccion.client, actividad);
      if (anterior) await ofrecerHueco(interaccion.client, actividad, anterior.id);
      await interaccion.editReply(`✅ <@${usuario.id}> fuera de **${r.origen}**.`);
      return;
    }

    const r = unirse(actividad, usuario.id, puestoId);
    if (!r.ok) {
      await interaccion.editReply(`❌ ${r.motivo}`);
      return;
    }
    await refrescar(interaccion.client, actividad);
    await avisarPartyLlena(interaccion.client, actividad);
    const destino = r.tipo === 'puesto' ? r.puesto.nombre : `FILL (#${r.posicion})`;
    await interaccion.editReply(`✅ <@${usuario.id}> asignado a **${destino}**.`);
  },
};

function porInteraccion(canalId: string) {
  return todas().find((a) => a.hiloId === canalId || a.mensajeId === canalId);
}

export const comandoPlantillas: Comando = {
  data: new SlashCommandBuilder()
    .setName('plantillas')
    .setDescription('Lista las plantillas de actividad configuradas')
    .setDMPermission(false),

  async ejecutar(interaccion) {
    const lineas = listarTipos().map((t) => {
      const cabecera = `${t.emoji} **${t.nombre}** \`${t.id}\``;
      if (t.id === TIPO_CUSTOM_ID) {
        return `${cabecera} — las plazas las pones tú\n> Al lanzarla se abre un formulario con el título, las plazas y los datos.`;
      }
      const puestos = t.puestos.map((p) => `${p.cupo}× ${p.nombre}`).join(', ');
      return `${cabecera} — ${plazasTotales(t)} plazas\n> ${puestos}`;
    });
    await interaccion.reply({
      content: `📋 **Plantillas disponibles** (${lineas.length})\n\n${lineas.join('\n')}`.slice(0, 2000),
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const comandoRecargar: Comando = {
  data: new SlashCommandBuilder()
    .setName('recargar-plantillas')
    .setDescription('Recarga config/actividades.json sin reiniciar el bot')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async ejecutar(interaccion) {
    try {
      const tipos = cargarTipos(true);
      await interaccion.reply({
        content: `♻️ Plantillas recargadas: **${tipos.size}** (${[...tipos.keys()].join(', ')}).`,
        flags: MessageFlags.Ephemeral,
      });
    } catch (err) {
      await interaccion.reply({
        content: `💥 Error en el fichero de plantillas:\n\`\`\`\n${(err as Error).message}\n\`\`\``,
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

export const comandoMisActividades: Comando = {
  data: new SlashCommandBuilder()
    .setName('mis-actividades')
    .setDescription('Lista tus actividades abiertas como líder')
    .setDMPermission(false),

  async ejecutar(interaccion) {
    const propias = abiertasDe(interaccion.user.id);
    if (propias.length === 0) {
      await interaccion.reply({
        content: 'No lideras ninguna actividad abierta ahora mismo.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const lineas = propias.map(
      (a) =>
        `${a.emoji} **${a.titulo.replace(/\/+/g, '').trim()}** — ${a.estado} · ` +
        `https://discord.com/channels/${a.guildId}/${a.canalId}/${a.mensajeId}`,
    );
    await interaccion.reply({
      content: lineas.join('\n').slice(0, 2000),
      flags: MessageFlags.Ephemeral,
    });
  },
};
