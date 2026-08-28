import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { Client, GuildMember } from 'discord.js';
import type { Comando } from './tipos.js';
import type { Actividad } from '../tipos.js';
import { registrarSplit, titulares, totalSplits } from '../core/actividad.js';
import { refrescar } from '../core/publicar.js';
import { msgSinPermisoGestionar, puedeGestionar } from '../core/permisos.js';
import { resolverActividad, responderSinActividad } from '../core/resolver.js';
import { formatear, parsearCantidad } from '../util/cantidades.js';
import { config } from '../config.js';

/** Texto público que se publica en el hilo al registrar un reparto. */
export function textoSplit(a: Actividad, indice: number): string {
  const s = a.splits[indice]!;
  const nota = s.nota ? ` · 📝 ${s.nota}` : '';
  const lineas = [
    `💰 **Split #${indice + 1}** · ${formatear(s.total)} / ${s.personas} = ` +
      `**${formatear(s.porPersona)}** ${config.moneda} c/u${nota}`,
  ];

  const resto = s.total - s.porPersona * s.personas;
  const detalles: string[] = [];
  if (resto > 0) detalles.push(`sobran ${formatear(resto)}`);
  if (a.splits.length > 1) {
    const t = totalSplits(a);
    detalles.push(
      `acumulado ${formatear(t.total)} en ${a.splits.length} repartos → ` +
        `${formatear(t.porPersona)} c/u`,
    );
  }
  if (detalles.length > 0) lineas.push(`-# ${detalles.join(' · ')}`);

  return lineas.join('\n');
}

/** Registra el reparto, refresca el mensaje principal y devuelve el texto público. */
export async function aplicarSplit(
  client: Client,
  a: Actividad,
  datos: { total: number; personas: number; nota?: string; registradoPor: string },
): Promise<string> {
  registrarSplit(a, datos);
  await refrescar(client, a);
  return textoSplit(a, a.splits.length - 1);
}

export const comandoSplit: Comando = {
  data: new SlashCommandBuilder()
    .setName('split')
    .setDescription('Registra un loot split en la actividad del hilo')
    .setDMPermission(false)
    .addStringOption((o) =>
      o
        .setName('cantidad')
        .setDescription('Cantidad total: 30000000, 30kk, 30m, 1.5b…')
        .setRequired(true),
    )
    .addIntegerOption((o) =>
      o
        .setName('personas')
        .setDescription('Entre cuántas personas se reparte (por defecto, los titulares de la party)')
        .setMinValue(1)
        .setMaxValue(200),
    )
    .addStringOption((o) => o.setName('nota').setDescription('Nota opcional del reparto')),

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

    const bruto = interaccion.options.getString('cantidad', true);
    const total = parsearCantidad(bruto);
    if (total === null || total <= 0) {
      await interaccion.reply({
        content:
          `❌ No entiendo la cantidad \`${bruto}\`.\n` +
          'Formatos válidos: `30000000`, `30.000.000`, `30kk`, `30m`, `1.5b`, `250k`.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const personas =
      interaccion.options.getInteger('personas') ?? Math.max(1, titulares(actividad).length);

    await interaccion.deferReply();
    const texto = await aplicarSplit(interaccion.client, actividad, {
      total,
      personas,
      nota: interaccion.options.getString('nota') ?? undefined,
      registradoPor: interaccion.user.id,
    });
    await interaccion.editReply({ content: texto, allowedMentions: { parse: [] } });
  },
};
