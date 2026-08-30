import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { Client, GuildMember } from 'discord.js';
import type { Comando } from './tipos.js';
import type { Actividad, Split } from '../tipos.js';
import { borrarSplit, registrarSplit, titulares, totalSplits } from '../core/actividad.js';
import { refrescar } from '../core/publicar.js';
import { msgSinPermisoGestionar, puedeGestionar } from '../core/permisos.js';
import { resolverActividad, responderSinActividad } from '../core/resolver.js';
import { formatear, formatearCorto, parsearCantidad } from '../util/cantidades.js';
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

/** Resumen de una línea de un reparto, para listarlo en el autocompletado. */
function etiquetaSplit(s: Split, indice: number): string {
  const nota = s.nota ? ` · ${s.nota}` : '';
  return (
    `${indice + 1}) ${formatearCorto(s.total)} / ${s.personas} = ` +
    `${formatearCorto(s.porPersona)} c/u${nota}`
  ).slice(0, 100);
}

/**
 * Localiza el reparto al que se refiere la opción del comando: normalmente es
 * el id que devuelve el autocompletado, pero también vale el número de la lista
 * (`2`) por si alguien lo escribe a mano sin elegir sugerencia.
 */
function buscarSplit(a: Actividad, referencia: string): number {
  const porId = a.splits.findIndex((s) => s.id === referencia);
  if (porId !== -1) return porId;

  const numero = Number.parseInt(referencia.trim(), 10);
  if (Number.isInteger(numero) && numero >= 1 && numero <= a.splits.length) return numero - 1;
  return -1;
}

export const comandoBorrarSplit: Comando = {
  data: new SlashCommandBuilder()
    .setName('split-borrar')
    .setDescription('Borra un loot split ya registrado en la actividad del hilo')
    .setDMPermission(false)
    .addStringOption((o) =>
      o
        .setName('reparto')
        .setDescription('Cuál de los repartos registrados quieres borrar')
        .setRequired(true)
        .setAutocomplete(true),
    ),

  async autocompletar(interaccion) {
    const actividad = resolverActividad(interaccion);
    const busqueda = interaccion.options.getFocused().toLowerCase();
    const opciones = (actividad?.splits ?? []).map((s, i) => ({
      name: etiquetaSplit(s, i),
      value: s.id,
    }));
    await interaccion.respond(
      opciones.filter((o) => o.name.toLowerCase().includes(busqueda)).slice(0, 25),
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

    if (actividad.splits.length === 0) {
      await interaccion.reply({
        content: '💰 Esta actividad no tiene ningún loot split registrado todavía.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const referencia = interaccion.options.getString('reparto', true);
    const indice = buscarSplit(actividad, referencia);
    if (indice === -1) {
      await interaccion.reply({
        content: [
          '❌ No encuentro ese reparto. Los registrados ahora mismo son:',
          ...actividad.splits.map((s, i) => `-# ${etiquetaSplit(s, i)}`),
        ].join('\n'),
        allowedMentions: { parse: [] },
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const borrado = actividad.splits[indice]!;
    await interaccion.deferReply();
    borrarSplit(actividad, borrado.id);
    await refrescar(interaccion.client, actividad);

    const nota = borrado.nota ? ` · 📝 ${borrado.nota}` : '';
    const lineas = [
      `🗑️ **Split #${indice + 1} borrado** · ${formatear(borrado.total)} / ${borrado.personas} = ` +
        `${formatear(borrado.porPersona)} ${config.moneda} c/u${nota}`,
    ];
    if (actividad.splits.length === 0) {
      lineas.push('-# ya no queda ningún reparto en la actividad');
    } else {
      const t = totalSplits(actividad);
      lineas.push(
        `-# quedan ${actividad.splits.length} reparto(s) · acumulado ${formatear(t.total)} → ` +
          `${formatear(t.porPersona)} c/u`,
      );
    }

    await interaccion.editReply({ content: lineas.join('\n'), allowedMentions: { parse: [] } });
  },
};
