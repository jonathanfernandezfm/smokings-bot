import { MessageFlags } from 'discord.js';
import type { AutocompleteInteraction, ChatInputCommandInteraction } from 'discord.js';
import { obtener, porHilo, abiertasDe } from '../almacen.js';
import type { Actividad } from '../tipos.js';

/**
 * Localiza la actividad sobre la que actúa un comando:
 * 1) el hilo desde el que se escribe, 2) el canal si es el mensaje principal,
 * 3) la única actividad abierta que lidera quien ejecuta el comando.
 */
export function resolverActividad(
  interaccion: ChatInputCommandInteraction | AutocompleteInteraction,
): Actividad | undefined {
  const canalId = interaccion.channelId;
  const porCanal = porHilo(canalId) ?? obtener(canalId);
  if (porCanal) return porCanal;

  const propias = abiertasDe(interaccion.user.id);
  return propias.length === 1 ? propias[0] : undefined;
}

export const MSG_SIN_ACTIVIDAD =
  '❓ No encuentro la actividad. Ejecuta el comando **dentro del hilo** de la actividad.';

export async function responderSinActividad(
  interaccion: ChatInputCommandInteraction,
): Promise<void> {
  await interaccion.reply({ content: MSG_SIN_ACTIVIDAD, flags: MessageFlags.Ephemeral });
}
