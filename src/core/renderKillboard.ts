/**
 * Pintado del killboard: el embed que se publica en vivo por cada kill o
 * muerte, y los campos que se añaden al resumen al finalizar.
 *
 * Regla de la casa: aquí solo se muestran datos que vienen del evento. Nada de
 * precios, valor del equipo ni nada estimado. Si un dato no está, no se pinta.
 */
import { EmbedBuilder, type APIEmbedField } from 'discord.js';
import type { Actividad, EventoKb } from '../tipos.js';
import { formatear } from '../util/cantidades.js';
import { resumenKillboard, sinResolver } from '../albion/eventos.js';

const VERDE_KILL = 0x3ba55d;
const ROJO_MUERTE = 0xed4245;
/** Discord corta el valor de un campo a 1024 caracteres. */
const LIMITE_CAMPO = 1024;

/**
 * Deja legible el identificador crudo del arma sin traducirlo ni inventarlo:
 *
 *     T6_2H_DUALCROSSBOW_HELL@1  →  T6.1 · 2H Dualcrossbow Hell
 */
export function nombreArma(tipo: string): string {
  const [base = '', encanto] = tipo.split('@');
  const trozos = base.split('_');
  const tier = /^T\d$/.test(trozos[0] ?? '') ? trozos.shift()! : '';
  const resto = trozos
    .map((t) => (/^\d/.test(t) ? t : t.charAt(0) + t.slice(1).toLowerCase()))
    .join(' ');
  const etiquetaTier = tier ? `${tier}${encanto && encanto !== '0' ? `.${encanto}` : ''}` : '';
  return [etiquetaTier, resto].filter(Boolean).join(' · ');
}

/** Embed de un kill o una muerte, para publicar en el hilo en vivo. */
export function embedEvento(e: EventoKb): EmbedBuilder {
  const esKill = e.tipo === 'kill';

  const embed = new EmbedBuilder()
    .setColor(esKill ? VERDE_KILL : ROJO_MUERTE)
    .setTitle(`${esKill ? '⚔️' : '💀'} ${e.matador} ▸ ${e.victima}`.slice(0, 256))
    .setTimestamp(e.ts);

  // El contexto útil cambia según el lado: en un kill interesa de quién era el
  // muerto, y en una muerte quién nos mató. El arma es siempre la de la víctima.
  const guild = esKill ? e.guildVictima : e.guildMatador;
  const contexto = [
    `${esKill ? '☠️ Víctima de' : '🩸 Nos mató'} ${guild ? `**${guild}**` : '_sin guild_'}`,
    e.armaVictima ? `🗡️ ${esKill ? '' : 'llevaba '}${nombreArma(e.armaVictima)}` : null,
  ].filter(Boolean);
  embed.setDescription(contexto.join(' · '));

  embed.addFields(
    { name: '🏆 Fama', value: formatear(e.fama), inline: true },
    { name: '🛡️ IP', value: `${e.ipMatador} ▸ ${e.ipVictima}`, inline: true },
    { name: '🥊 Batalla', value: `\`${e.batallaId}\``, inline: true },
  );

  if (e.aporte.length > 0) {
    const lineas = e.aporte.map((a) => {
      const partes = [`${formatear(a.dano)} dmg`];
      if (a.curacion > 0) partes.push(`${formatear(a.curacion)} heal`);
      return `${a.nombre} — ${partes.join(' · ')}`;
    });
    embed.addFields({
      name: '⚙️ Aporte de la party',
      value: recortarCampo(lineas.join('\n')),
    });
  }

  embed.setFooter({ text: esKill ? 'Kill de la party' : 'Muerte de la party' });
  return embed;
}

/** Corta al límite de Discord avisando de que se ha cortado. */
function recortarCampo(texto: string): string {
  if (texto.length <= LIMITE_CAMPO) return texto;
  return `${texto.slice(0, LIMITE_CAMPO - 2)}…`;
}

/** Columna numérica alineada a la derecha, para que la tabla se lea. */
function pad(texto: string, ancho: number): string {
  return texto.padStart(ancho);
}

/** `**1** kill` / `**3** kills`. */
function plural(n: number, singular: string, plural: string): string {
  return `**${n}** ${n === 1 ? singular : plural}`;
}

/**
 * Campos de killboard que se añaden al embed de resumen al finalizar. Devuelve
 * lista vacía si la actividad nunca llegó a seguirse.
 */
export function camposKillboard(a: Actividad): APIEmbedField[] {
  const kb = a.killboard;
  if (!kb || Object.keys(kb.personajes).length === 0) return [];

  const r = resumenKillboard(kb);
  const campos: APIEmbedField[] = [
    {
      name: '⚔️ Killboard',
      value: [
        plural(r.kills, 'kill', 'kills'),
        plural(r.muertes, 'muerte', 'muertes'),
        plural(r.batallas, 'batalla', 'batallas'),
      ].join(' · '),
      inline: true,
    },
    {
      name: '🏆 Fama PvP',
      value: `+${formatear(r.famaGanada)} / −${formatear(r.famaPerdida)}`,
      inline: true,
    },
  ];

  const conAlgo = r.miembros.filter(
    (m) => m.kills > 0 || m.muertes > 0 || m.dano > 0 || m.curacion > 0,
  );

  if (conAlgo.length > 0) {
    const anchoNombre = Math.min(16, Math.max(...conAlgo.map((m) => m.nombre.length)));
    const anchoDano = Math.max(...conAlgo.map((m) => formatear(m.dano).length));
    const anchoCura = Math.max(...conAlgo.map((m) => formatear(m.curacion).length));
    const filas = conAlgo.map(
      (m) =>
        `${m.nombre.slice(0, anchoNombre).padEnd(anchoNombre)} ` +
        `${m.kills}K ${m.muertes}M  ` +
        `${pad(formatear(m.dano), anchoDano)} dmg  ` +
        `${pad(formatear(m.curacion), anchoCura)} heal`,
    );
    campos.push({
      name: '📊 Por miembro',
      value: recortarCampo(`\`\`\`\n${filas.join('\n')}\n\`\`\``),
      inline: false,
    });
  } else if (r.kills === 0 && r.muertes === 0) {
    campos.push({
      name: '📊 Por miembro',
      value: '_Sin kills ni muertes durante la actividad._',
      inline: false,
    });
  }

  const perdidos = sinResolver(kb);
  if (perdidos.length > 0) {
    campos.push({
      name: '⚠️ Sin seguimiento',
      value: recortarCampo(
        `${perdidos.map((u) => `<@${u}>`).join(' ')}\n` +
          '-# Su apodo de Discord no coincidía con ningún personaje de Albion.',
      ),
      inline: false,
    });
  }

  return campos;
}
