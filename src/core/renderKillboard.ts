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
import { resumenKillboard, sinResolver, type FilaMiembro } from '../albion/eventos.js';

const VERDE_KILL = 0x3ba55d;
const ROJO_MUERTE = 0xed4245;
/** Discord corta el valor de un campo a 1024 caracteres. */
const LIMITE_CAMPO = 1024;
/** Celdas de la barra de daño de la tabla por miembro. */
const CELDAS_BARRA = 12;
/** Filas de la tabla antes de resumir el resto en una línea. */
const MAX_FILAS = 12;
/** Puestos que se enseñan en cada KPI. */
const TOP_KPI = 3;

const MEDALLAS = ['🥇', '🥈', '🥉'] as const;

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

/** `🥇`, `🥈`, `🥉` y a partir de ahí el número, alineado a dos caracteres. */
function posicion(i: number): string {
  return MEDALLAS[i] ?? pad(String(i + 1), 2);
}

/** Barra proporcional al mejor de la tabla. Sin máximo (todo a cero) sale vacía. */
function barra(valor: number, maximo: number): string {
  const llenas = maximo > 0 ? Math.round((valor / maximo) * CELDAS_BARRA) : 0;
  return '█'.repeat(llenas) + '░'.repeat(CELDAS_BARRA - llenas);
}

/**
 * Un KPI: el podio de una métrica. Devuelve `null` si nadie tiene nada, para
 * no pintar una columna de ceros (una party sin curador no enseña curación).
 */
function kpi(
  nombre: string,
  miembros: FilaMiembro[],
  valor: (m: FilaMiembro) => number,
  formato: (n: number) => string,
): APIEmbedField | null {
  const podio = miembros
    .filter((m) => valor(m) > 0)
    .sort((a, b) => valor(b) - valor(a))
    .slice(0, TOP_KPI);
  if (podio.length === 0) return null;

  return {
    name: nombre,
    value: podio
      .map((m, i) => `${MEDALLAS[i]} ${m.nombre.slice(0, 12)} · ${formato(valor(m))}`)
      .join('\n'),
    inline: true,
  };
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
    // Primero los tres podios, que es lo que se lee de un vistazo, y debajo la
    // tabla completa para quien quiera el detalle.
    campos.push(
      ...[
        kpi('⚔️ Más kills', conAlgo, (m) => m.kills, String),
        kpi('🩸 Más daño', conAlgo, (m) => m.dano, formatear),
        kpi('💚 Más curación', conAlgo, (m) => m.curacion, formatear),
      ].filter((c): c is APIEmbedField => c !== null),
    );

    const visibles = conAlgo.slice(0, MAX_FILAS);
    const maxDano = Math.max(...visibles.map((m) => m.dano));
    const anchoNombre = Math.min(14, Math.max(...visibles.map((m) => m.nombre.length)));
    const anchoDano = Math.max(...visibles.map((m) => formatear(m.dano).length));

    const filas = visibles.map(
      (m, i) =>
        `${posicion(i)} ${m.nombre.slice(0, anchoNombre).padEnd(anchoNombre)} ` +
        `${m.kills}K·${m.muertes}M  ${barra(m.dano, maxDano)} ` +
        `${pad(formatear(m.dano), anchoDano)}`,
    );
    const resto = conAlgo.length - visibles.length;
    const cuerpo = `\`\`\`\n${filas.join('\n')}\n\`\`\``;

    campos.push({
      name: '📊 Rendimiento de la party',
      value: recortarCampo(resto > 0 ? `${cuerpo}\n-# … y ${resto} más.` : cuerpo),
      inline: false,
    });
  } else if (r.kills === 0 && r.muertes === 0) {
    campos.push({
      name: '📊 Rendimiento de la party',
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

  if (a.eventosTardios) {
    campos.push({
      name: '⏳ Actualizado',
      value:
        `-# ${a.eventosTardios} evento(s) llegaron después de cerrar (la API de Albion ` +
        'reporta con retraso) y ya están contados.',
      inline: false,
    });
  }

  return campos;
}
