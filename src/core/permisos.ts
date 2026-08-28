import { PermissionFlagsBits } from 'discord.js';
import type { GuildMember } from 'discord.js';
import { config } from '../config.js';
import type { Actividad } from '../tipos.js';

function tieneAlgunRol(miembro: GuildMember, roles: readonly string[]): boolean {
  return roles.some((r) => miembro.roles.cache.has(r));
}

/** ¿Es oficial? Permiso de gestionar el servidor o uno de los roles de admin. */
export function esStaff(miembro: GuildMember): boolean {
  return (
    miembro.permissions.has(PermissionFlagsBits.ManageGuild) ||
    tieneAlgunRol(miembro, config.rolesAdminIds)
  );
}

/** ¿Puede lanzar nuevas actividades? Sin ROLES_LIDER_IDS configurado, cualquiera puede. */
export function puedeCrear(miembro: GuildMember): boolean {
  if (config.rolesLiderIds.length === 0) return true;
  return tieneAlgunRol(miembro, config.rolesLiderIds) || esStaff(miembro);
}

/** ¿Puede administrar esta actividad concreta? */
export function puedeGestionar(miembro: GuildMember, actividad: Actividad): boolean {
  return miembro.id === actividad.liderId || esStaff(miembro);
}

export const MSG_SIN_PERMISO_CREAR =
  '🚫 No tienes permiso para lanzar actividades. Pide a un oficial que te dé el rol de líder.';

/**
 * Aviso para quien toca un botón de gestión sin ser el líder. Nombra al líder
 * para que se sepa a quién pedirle las cosas.
 */
export function msgSinPermisoGestionar(actividad: Actividad): string {
  return (
    `🚫 De esta actividad se encarga <@${actividad.liderId}>: solo el líder ` +
    '(o un oficial) puede gestionar la party, iniciar, cancelar o editar.'
  );
}
