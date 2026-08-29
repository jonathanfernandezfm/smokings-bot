import { EmbedBuilder } from 'discord.js';
import { config } from '../config.js';
import type { Actividad, EstadoActividad, Puesto } from '../tipos.js';
import { formatear, formatearCorto } from '../util/cantidades.js';
import { tituloLimpio } from '../util/estilo.js';
import { plazasOcupadas, plazasTotales, puestosLibres, totalSplits } from './actividad.js';
import { camposKillboard } from './renderKillboard.js';

const LIMITE_MENSAJE = 2000;

export const ETIQUETAS_ESTADO: Record<EstadoActividad, string> = {
  abierta: '🟢 ABIERTA',
  llena: '🟡 PARTY LLENA',
  en_curso: '🔵 EN CURSO',
  finalizada: '⚪ FINALIZADA',
  cancelada: '🔴 CANCELADA',
};

const ICONO_ESTADO: Record<EstadoActividad, string> = {
  abierta: '🟢',
  llena: '🟡',
  en_curso: '🔵',
  finalizada: '✅',
  cancelada: '❌',
};

const COLOR_ESTADO: Record<EstadoActividad, number> = {
  abierta: config.colores.abierta,
  llena: config.colores.llena,
  en_curso: config.colores.enCurso,
  finalizada: config.colores.finalizada,
  cancelada: config.colores.cancelada,
};

export const EMOJI_CAMPO = {
  hora: '⌛',
  lugar: '📍',
  build: '👕',
  montura: '🐴',
} as const;

type ClaveCampo = keyof typeof EMOJI_CAMPO;

/** Título sin las barras decorativas, con el emoji del tipo delante. */
function cabecera(a: Actividad): string {
  const titulo = tituloLimpio(a.titulo);
  // Varias plantillas ya llevan el emoji incrustado (GOLPE💢PELEA): no lo repetimos.
  return a.emoji && !titulo.includes(a.emoji) ? `${a.emoji} ${titulo}` : titulo;
}

export function enlaceMensaje(a: Actividad): string | undefined {
  if (!a.guildId || !a.canalId || !a.mensajeId) return undefined;
  return `https://discord.com/channels/${a.guildId}/${a.canalId}/${a.mensajeId}`;
}

/** Campos rellenos, de dos en dos: cuatro líneas pasan a dos. */
function bloqueCampos(a: Actividad): string[] {
  const claves: ClaveCampo[] = ['hora', 'lugar', 'build', 'montura'];
  const partes = claves
    .filter((c) => a.campos[c].trim())
    .map((c) => `${EMOJI_CAMPO[c]} **${a.etiquetas[c]}** ${a.campos[c].trim()}`);

  const lineas: string[] = [];
  for (let i = 0; i < partes.length; i += 2) {
    lineas.push(partes.slice(i, i + 2).join('  ·  '));
  }
  return lineas;
}

function lineaPuesto(p: Puesto, indice: number): string {
  const ocupante = p.ocupantes[indice];
  return ocupante ? `${p.emoji} **${p.nombre}** — <@${ocupante}>` : `${p.emoji} **${p.nombre}**`;
}

/** Una línea por plaza, respetando las secciones (`grupo`) de la plantilla. */
function bloquePuestos(a: Actividad): string[] {
  const lineas: string[] = [];
  let grupoActual: string | undefined;

  for (const p of a.puestos) {
    if (p.grupo !== grupoActual) {
      grupoActual = p.grupo;
      if (grupoActual) lineas.push('', `### ${grupoActual}`);
    }
    for (let i = 0; i < p.cupo; i++) lineas.push(lineaPuesto(p, i));
  }
  return lineas;
}

/**
 * FILL y COLA, una línea cada una y solo si tienen gente. Las dos son
 * ilimitadas, así que ya no se pintan huecos vacíos.
 */
function lineasEspera(a: Actividad): string[] {
  const lineas: string[] = [];

  if (a.fill.length > 0) {
    lineas.push(`🔁 **FILL** — ${a.fill.map((u) => `<@${u}>`).join(' ')}`);
  }

  if (a.cola.length > 0) {
    const gente = a.cola.map((e) => {
      const p = a.puestos.find((x) => x.id === e.puestoId);
      return `<@${e.usuarioId}>${p ? ` *(${p.nombre})*` : ''}`;
    });
    lineas.push(`⏳ **COLA** — ${gente.join(' · ')}`);
  }

  return lineas;
}

function notaSplit(nota?: string): string {
  return nota ? ` *(${nota})*` : '';
}

function bloqueSplits(a: Actividad): string[] {
  if (a.splits.length === 0) return [];

  const primero = a.splits[0]!;
  if (a.splits.length === 1) {
    return [
      `💰 **${formatearCorto(primero.total)}** → **${formatear(primero.porPersona)}** c/u` +
        notaSplit(primero.nota),
    ];
  }

  const t = totalSplits(a);
  return [
    `💰 **LOOT SPLIT** ×${a.splits.length} → **${formatear(t.porPersona)}** c/u`,
    ...a.splits.map(
      (s, i) =>
        `-# ${i + 1}) ${formatearCorto(s.total)} / ${s.personas} = ${formatear(s.porPersona)}` +
        notaSplit(s.nota),
    ),
  ];
}

function menciones(a: Actividad): string {
  const partes = [`<@&${config.rolMiembroId}>`];
  if (a.invitadoPingeado) partes.push(`<@&${config.rolInvitadoId}>`);
  return partes.join(' ');
}

function lineaEstado(a: Actividad): string {
  const fill = a.fill.length > 0 ? ` · 🔁 ${a.fill.length}` : '';
  const cola = a.cola.length > 0 ? ` · ⏳ ${a.cola.length}` : '';
  const splits = a.splits.length > 0 ? ` · 💰 ${formatearCorto(totalSplits(a).total)}` : '';
  const hilo = a.hiloId ? ` · 🧵 <#${a.hiloId}>` : '';
  return (
    `-# ${ETIQUETAS_ESTADO[a.estado]} · 👥 ${plazasOcupadas(a)}/${plazasTotales(a)}` +
    `${fill}${cola}${splits} · 👤 <@${a.liderId}>${hilo}`
  );
}

/** ¿Sigue admitiendo gente? Decide si se pinta la ayuda del desplegable. */
function esAbierta(a: Actividad): boolean {
  return a.estado !== 'finalizada' && a.estado !== 'cancelada';
}

/** Pie de ayuda del desplegable, justo encima de la línea de estado. */
const PISTA_APUNTARSE =
  '-# 🎯 Apúntate con el desplegable de abajo. Si tu puesto está completo entras en la **⏳ COLA**; ' +
  'si te da igual el rol, elige **🔁 FILL** y el líder te coloca.';

/** Mensaje principal de la actividad. */
export function renderMensajePrincipal(a: Actividad): string {
  const lineas: string[] = [`## ${cabecera(a)}`];

  for (const l of a.descripcion.split('\n')) {
    if (l.trim()) lineas.push(`-# ${l.trim()}`);
  }

  lineas.push(menciones(a), '');
  lineas.push(...bloqueCampos(a), '');
  lineas.push(...bloquePuestos(a));

  const bloqueInfo = a.campos.info.trim()
    ? a.campos.info
        .split('\n')
        .filter((l) => l.trim())
        .map((l, i) => (i === 0 ? `-# ${a.etiquetas.info}: ${l.trim()}` : `-# ${l.trim()}`))
    : [];

  if (!a.infoAbajo && bloqueInfo.length > 0) lineas.push('', ...bloqueInfo);

  const espera = lineasEspera(a);
  if (espera.length > 0) lineas.push('', ...espera);

  if (a.infoAbajo && bloqueInfo.length > 0) lineas.push('', ...bloqueInfo);

  const splits = bloqueSplits(a);
  if (splits.length > 0) lineas.push('', ...splits);

  if (esAbierta(a)) lineas.push('', PISTA_APUNTARSE);

  lineas.push('', lineaEstado(a));

  return recortarMensaje(lineas.join('\n'));
}

/**
 * Discord corta a 2000 caracteres. Si nos pasamos, recortamos por el final
 * del cuerpo pero conservando siempre la línea de estado.
 */
function recortarMensaje(texto: string): string {
  if (texto.length <= LIMITE_MENSAJE) return texto;
  const lineas = texto.split('\n');
  const estado = lineas.at(-1) ?? '';
  const aviso = '-# ⚠️ Mensaje recortado por el límite de Discord.';
  let cuerpo = lineas.slice(0, -1).join('\n');
  const margen = estado.length + aviso.length + 4;
  cuerpo = `${cuerpo.slice(0, LIMITE_MENSAJE - margen)}…`;
  return `${cuerpo}\n${aviso}\n${estado}`;
}

/**
 * Texto del panel de gestión del hilo. La gente se apunta desde el mensaje
 * principal; aquí solo manda el líder, así que el texto lo deja claro.
 */
export function renderPanel(a: Actividad): string {
  if (a.estado === 'finalizada' || a.estado === 'cancelada') {
    return `-# ${ETIQUETAS_ESTADO[a.estado]} · ya no se admiten apuntes.`;
  }
  return [
    `🛠️ **Panel de la actividad** — solo <@${a.liderId}> puede usar estos botones.`,
    '-# La gente se apunta con el desplegable del mensaje de la actividad.',
  ].join('\n');
}

/** Puestos ocupados, en una sola línea. Los vacíos no se listan. */
function resumenOcupados(a: Actividad): string {
  return a.puestos
    .filter((p) => p.ocupantes.length > 0)
    .map((p) => `${p.emoji} **${p.nombre}** ${p.ocupantes.map((u) => `<@${u}>`).join(' ')}`)
    .join(' · ');
}

/** Resumen de composición usado por `/party`. */
export function renderResumen(a: Actividad): string {
  const lineas: string[] = [`${ICONO_ESTADO[a.estado]} **${tituloLimpio(a.titulo)}**`];

  lineas.push(resumenOcupados(a) || '-# Nadie apuntado todavía.');

  const libres = puestosLibres(a);
  if (libres.length > 0) {
    lineas.push(`-# Faltan: ${libres.map((x) => `${x.libres}× ${x.puesto.nombre}`).join(' · ')}`);
  }

  lineas.push(...lineasEspera(a));

  lineas.push(...bloqueSplits(a), lineaEstado(a));
  return lineas.join('\n').slice(0, LIMITE_MENSAJE);
}

/**
 * Embed compacto de cierre: se publica en el hilo y en el canal de historial.
 * Etiqueta a quien participó y omite los puestos que quedaron vacíos.
 */
export function embedResumen(a: Actividad, motivo?: string, conEnlace = true): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(COLOR_ESTADO[a.estado])
    .setTitle(`${ICONO_ESTADO[a.estado]} ${tituloLimpio(a.titulo)}`.slice(0, 256));

  // Al cerrar se borra el mensaje de la actividad: el enlace moriría con él.
  const url = conEnlace ? enlaceMensaje(a) : undefined;
  if (url) embed.setURL(url);

  const cuerpo: string[] = [];
  if (motivo) cuerpo.push(`> ${motivo}`);
  cuerpo.push(resumenOcupados(a) || '_Nadie llegó a apuntarse._');
  const espera = lineasEspera(a);
  if (espera.length > 0) cuerpo.push(espera.join('\n'));
  embed.setDescription(cuerpo.join('\n\n').slice(0, 4096));

  embed.addFields(
    { name: '👥 Party', value: `${plazasOcupadas(a)}/${plazasTotales(a)}`, inline: true },
    { name: '👤 Líder', value: `<@${a.liderId}>`, inline: true },
  );

  if (a.splits.length > 0) {
    const t = totalSplits(a);
    embed.addFields({
      name: '💰 Loot split',
      value: `${formatearCorto(t.total)} · ${formatearCorto(t.porPersona)} c/u`,
      inline: true,
    });
  }

  const fin = a.cerradaTs ?? Date.now();
  const duracion = duracionCorta(fin - a.creadaTs);
  if (duracion) embed.addFields({ name: '⏱️ Duración', value: duracion, inline: true });

  // Histórico de la sesión: kills, muertes, batallas y fama. Solo sumas de lo
  // que registró el killboard mientras la actividad estuvo en curso.
  embed.addFields(...camposKillboard(a));

  embed.setTimestamp(fin);
  return embed;
}

/** `1h 12m`, `45m`, o cadena vacía si no llega al minuto. */
function duracionCorta(ms: number): string {
  const minutos = Math.floor(ms / 60_000);
  if (minutos < 1) return '';
  const horas = Math.floor(minutos / 60);
  return horas > 0 ? `${horas}h ${minutos % 60}m` : `${minutos}m`;
}

/** Ping de refuerzo: dice exactamente qué falta, en dos líneas. */
export function renderPingRefuerzo(a: Actividad, incluirInvitado: boolean): string {
  const libres = puestosLibres(a);
  const detalle =
    libres.length === 0
      ? 'Todos los puestos están cubiertos; puedes entrar en **🔁 FILL**.'
      : `Faltan ${libres
          .map((x) => `**${x.libres}× ${x.puesto.emoji} ${x.puesto.nombre}**`)
          .join(' · ')}`;

  const roles = incluirInvitado
    ? `<@&${config.rolMiembroId}> <@&${config.rolInvitadoId}>`
    : `<@&${config.rolMiembroId}>`;

  const cuando = [a.campos.hora, a.campos.lugar].filter((x) => x.trim()).join(' · ');

  return [
    `${roles} 🔔 **${tituloLimpio(a.titulo)}**${cuando ? ` — ${cuando}` : ''}`,
    `${detalle} 👇`,
  ].join('\n');
}
