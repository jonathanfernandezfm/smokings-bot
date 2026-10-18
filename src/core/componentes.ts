import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from 'discord.js';
import type { Actividad } from '../tipos.js';
import { esActiva, esperando, puesto, puestoDe, puestosLibres, titulares } from './actividad.js';
import { recortar } from '../util/estilo.js';

const PREFIJO = 'sk';
const SEP = '|';

/** Construye un customId `sk|accion|actividadId|extra…`. */
export function cid(accion: string, actividadId: string, ...extra: string[]): string {
  return [PREFIJO, accion, actividadId, ...extra].join(SEP);
}

export interface CustomIdParseado {
  accion: string;
  actividadId: string;
  extra: string[];
}

export function parseCid(customId: string): CustomIdParseado | null {
  const partes = customId.split(SEP);
  if (partes[0] !== PREFIJO || partes.length < 3) return null;
  return { accion: partes[1]!, actividadId: partes[2]!, extra: partes.slice(3) };
}

// ---------------------------------------------------------------------------
// Hilo: panel de gestión del líder
// ---------------------------------------------------------------------------

/**
 * Botonera de administración. Vive dentro del hilo para no ensuciar la lista
 * de actividades del canal; solo el líder (o un oficial) puede usarla.
 */
export function filasAdmin(a: Actividad): ActionRowBuilder<ButtonBuilder>[] {
  if (!esActiva(a)) return [];

  const fila1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(cid('ping', a.id))
      .setLabel('Repingear')
      .setEmoji('🔔')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(cid('pinginv', a.id))
      .setLabel(a.invitadoPingeado ? 'Repingear invitados' : 'Pingear invitados')
      .setEmoji('📣')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(cid('editar', a.id))
      .setLabel('Editar datos')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(cid('texto', a.id))
      .setLabel('Editar texto')
      .setEmoji('📝')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(cid('split', a.id))
      .setLabel('Loot split')
      .setEmoji('💰')
      .setStyle(ButtonStyle.Success),
  );

  const fila2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(cid('gestionar', a.id))
      .setLabel('Gestionar party')
      .setEmoji('🧑‍🤝‍🧑')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(cid('iniciar', a.id))
      .setLabel(a.estado === 'en_curso' ? 'En curso' : 'Iniciar')
      .setEmoji('▶️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(a.estado === 'en_curso'),
    new ButtonBuilder()
      .setCustomId(cid('ruleta', a.id))
      .setLabel('Ruleta')
      .setEmoji('🎲')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(cid('finalizar', a.id))
      .setLabel('Finalizar')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(cid('cancelar', a.id))
      .setLabel('Cancelar')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger),
  );

  // Las dos filas de arriba ya tienen los 5 botones que admite Discord.
  const fila3 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(cid('caducidad', a.id))
      .setLabel(a.sinCaducidad ? 'Auto-cierre: No' : 'Auto-cierre: Sí')
      .setEmoji('⏳')
      .setStyle(a.sinCaducidad ? ButtonStyle.Secondary : ButtonStyle.Primary),
  );

  return [fila1, fila2, fila3];
}

// ---------------------------------------------------------------------------
// Mensaje principal: apuntarse
// ---------------------------------------------------------------------------

/**
 * Desplegable de puestos + "Salirme". Va en el mensaje principal del canal,
 * que es donde la gente mira: apuntarse no debería costar un clic extra.
 */
export function filasApuntarse(
  a: Actividad,
): ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] {
  if (!esActiva(a)) return [];

  const opciones = a.puestos.map((p) => {
    const libres = p.cupo - p.ocupantes.length;
    const grupo = p.grupo ? `[${p.grupo}] ` : '';
    const estado = libres > 0 ? `${libres} libre${libres > 1 ? 's' : ''}` : 'COMPLETO → entras en la COLA';
    const opcion = new StringSelectMenuOptionBuilder()
      .setLabel(recortar(`${grupo}${p.nombre}`, 100))
      .setValue(p.id)
      .setDescription(recortar(`${estado}${p.descripcion ? ` · ${p.descripcion}` : ''}`, 100));
    if (p.emoji) {
      try {
        opcion.setEmoji(p.emoji);
      } catch {
        /* emoji no soportado: se omite */
      }
    }
    return opcion;
  });

  opciones.push(
    new StringSelectMenuOptionBuilder()
      .setLabel('FILL — juego cualquier rol')
      .setValue('fill')
      .setEmoji('🔁')
      .setDescription(recortar(`El líder te coloca · ${a.fill.length} en FILL`, 100)),
  );

  const select = new StringSelectMenuBuilder()
    .setCustomId(cid('unirse', a.id))
    .setPlaceholder('🎯 Elige tu puesto…')
    .addOptions(opciones.slice(0, 25));

  // Solo "Salirme": la composición está en este mismo mensaje (no hace falta
  // "Ver party") y el bot lo reescribe en cada cambio (no hace falta
  // "Refrescar"). Al hilo se llega por el enlace de la línea de estado.
  const botones = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(cid('salir', a.id))
      .setLabel('Salirme')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger),
  );

  return [
    new ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>().addComponents(select),
    botones as ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>,
  ];
}

/** Botón para que el primero de la cola reclame un hueco liberado. */
export function filaReclamar(a: Actividad, puestoId: string): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(cid('reclamar', a.id, puestoId))
        .setLabel('Ocupar el hueco')
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(cid('ceder', a.id, puestoId))
        .setLabel('Paso, que entre otro')
        .setEmoji('⏭️')
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

/** Botón del aviso de cierre por tiempo: cualquiera puede mantener viva la actividad. */
export function filaMantener(a: Actividad): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(cid('mantener', a.id))
        .setLabel('Mantener abierta')
        .setEmoji('⏳')
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

// ---------------------------------------------------------------------------
// Gestión manual (líder)
// ---------------------------------------------------------------------------

/**
 * Filas de gestión del líder. `nombres` mapea id → nombre mostrado; lo que no
 * esté (alguien que ya se fue del servidor) cae a la mención cruda.
 */
export function filasGestion(
  a: Actividad,
  nombres: Map<string, string> = new Map(),
): ActionRowBuilder<UserSelectMenuBuilder | StringSelectMenuBuilder>[] {
  const filas: ActionRowBuilder<UserSelectMenuBuilder | StringSelectMenuBuilder>[] = [];

  // Atajo para colocar a quien ya está esperando, sin buscarlo entre todos los
  // miembros del servidor.
  const enEspera = esperando(a);
  if (enEspera.length > 0) {
    filas.push(
      new ActionRowBuilder<UserSelectMenuBuilder | StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(cid('g_esperando', a.id))
          .setPlaceholder('🔁 Colocar a alguien de FILL / COLA…')
          .addOptions(
            enEspera.slice(0, 25).map(({ usuarioId, puestoId }) => {
              const p = puestoId ? puesto(a, puestoId) : undefined;
              return new StringSelectMenuOptionBuilder()
                .setLabel(recortar(nombres.get(usuarioId) ?? usuarioId, 100))
                .setValue(usuarioId)
                .setEmoji(p ? '⏳' : '🔁')
                .setDescription(recortar(p ? `En COLA para ${p.nombre}` : 'En FILL', 100));
            }),
          ),
      ),
    );
  }

  // Mover a alguien que ya tiene puesto: `unirse` lo saca del anterior, pero
  // buscarlo entre todos los miembros del servidor para eso es absurdo.
  const enParty = titulares(a);
  if (enParty.length > 0) {
    filas.push(
      new ActionRowBuilder<UserSelectMenuBuilder | StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(cid('g_mover', a.id))
          .setPlaceholder('🔀 Mover a alguien de la party a otro puesto…')
          .addOptions(
            enParty.slice(0, 25).map((usuarioId) => {
              const p = puestoDe(a, usuarioId);
              return new StringSelectMenuOptionBuilder()
                .setLabel(recortar(nombres.get(usuarioId) ?? usuarioId, 100))
                .setValue(usuarioId)
                .setEmoji('🔀')
                .setDescription(recortar(p ? `Ahora: ${p.nombre}` : 'En la party', 100));
            }),
          ),
      ),
    );
  }

  filas.push(
    new ActionRowBuilder<UserSelectMenuBuilder | StringSelectMenuBuilder>().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(cid('g_asignar', a.id))
        .setPlaceholder('➕ Asignar o mover a cualquier miembro…')
        .setMaxValues(1),
    ),
    new ActionRowBuilder<UserSelectMenuBuilder | StringSelectMenuBuilder>().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(cid('g_quitar', a.id))
        .setPlaceholder('➖ Sacar a alguien de la actividad…')
        .setMaxValues(1),
    ),
  );

  return filas;
}

export function filaPuestoParaUsuario(
  a: Actividad,
  usuarioId: string,
): ActionRowBuilder<StringSelectMenuBuilder>[] {
  const opciones = a.puestos.map((p) => {
    const opcion = new StringSelectMenuOptionBuilder()
      .setLabel(recortar(`${p.grupo ? `[${p.grupo}] ` : ''}${p.nombre}`, 100))
      .setValue(p.id)
      .setDescription(recortar(`${p.ocupantes.length}/${p.cupo} ocupado`, 100));
    if (p.emoji) {
      try {
        opcion.setEmoji(p.emoji);
      } catch {
        /* emoji no soportado */
      }
    }
    return opcion;
  });

  opciones.push(
    new StringSelectMenuOptionBuilder()
      .setLabel('FILL — juego cualquier rol')
      .setValue('fill')
      .setEmoji('🔁'),
  );

  return [
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(cid('g_puesto', a.id, usuarioId))
        .setPlaceholder('Puesto al que asignarle…')
        .addOptions(opciones.slice(0, 25)),
    ),
  ];
}

/** Desplegable para elegir a qué puesto se pingea de refuerzo. */
export function filaPingPuestos(a: Actividad): ActionRowBuilder<StringSelectMenuBuilder>[] {
  const libres = puestosLibres(a);
  if (libres.length === 0) return [];
  return [
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(cid('unirse', a.id))
        .setPlaceholder('🎯 Apúntate a un puesto libre…')
        .addOptions(
          libres.slice(0, 24).map(({ puesto: p, libres: n }) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(recortar(p.nombre, 100))
              .setValue(p.id)
              .setDescription(`${n} libre${n > 1 ? 's' : ''}`),
          ),
        )
        .addOptions(
          new StringSelectMenuOptionBuilder()
            .setLabel('FILL — juego cualquier rol')
            .setValue('fill')
            .setEmoji('🔁'),
        ),
    ),
  ];
}

// ---------------------------------------------------------------------------
// Modales
// ---------------------------------------------------------------------------

function campo(
  id: string,
  etiqueta: string,
  valor: string,
  opciones: { largo?: boolean; obligatorio?: boolean; placeholder?: string; max?: number } = {},
): ActionRowBuilder<TextInputBuilder> {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(recortar(etiqueta, 45))
    .setStyle(opciones.largo ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(opciones.obligatorio ?? false)
    .setMaxLength(opciones.max ?? (opciones.largo ? 1000 : 200));
  if (valor) input.setValue(valor.slice(0, opciones.max ?? (opciones.largo ? 1000 : 200)));
  if (opciones.placeholder) input.setPlaceholder(opciones.placeholder);
  return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
}

/**
 * Modal de la actividad personalizada: la plantilla no trae nada hecho, así que
 * el líder escribe título, plazas y datos al lanzarla. Todavía no hay actividad,
 * así que el customId lleva "nueva" en su hueco y el extra dice si se pingea a
 * los invitados.
 */
export function modalActividadCustom(previo: {
  titulo?: string;
  hora?: string;
  lugar?: string;
  info?: string;
  invitados: boolean;
}): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(cid('m_custom', 'nueva', previo.invitados ? '1' : '0'))
    .setTitle('Nueva actividad personalizada')
    .addComponents(
      campo('titulo', 'Título', previo.titulo ?? '', {
        obligatorio: true,
        placeholder: 'GANKEO NOCTURNO',
      }),
      campo('puestos', 'Plazas: un número o una lista', '', {
        obligatorio: true,
        placeholder: '20   ·   1 CALLER, 2 HEALER, 7 DPS',
      }),
      campo('hora', 'Hora', previo.hora ?? '', { placeholder: 'AHORA UTC · 21:30UTC' }),
      campo('lugar', 'Lugar', previo.lugar ?? '', { placeholder: 'HO / BRECILIEN' }),
      campo('info', 'Info / descripción', previo.info ?? '', {
        largo: true,
        placeholder: 'Full IP · traed comida',
      }),
    );
}

export function modalEditarDatos(a: Actividad): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(cid('m_editar', a.id))
    .setTitle('Editar datos de la actividad')
    .addComponents(
      campo('hora', a.etiquetas.hora, a.campos.hora, { placeholder: 'AHORA UTC · 16:30UTC' }),
      campo('lugar', a.etiquetas.lugar, a.campos.lugar, { placeholder: 'HO / BRECILIEN' }),
      campo('build', a.etiquetas.build, a.campos.build, { placeholder: 'T8' }),
      campo('montura', a.etiquetas.montura, a.campos.montura, { placeholder: 'CABALLO T6' }),
      campo('info', a.etiquetas.info, a.campos.info, { largo: true, placeholder: 'Full IP EMBOTELLADO' }),
    );
}

export function modalEditarTexto(a: Actividad): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(cid('m_texto', a.id))
    .setTitle('Editar título y descripción')
    .addComponents(
      campo('titulo', 'Título', a.titulo, { obligatorio: true, placeholder: '//////GRUPALES//////' }),
      campo('descripcion', 'Descripción', a.descripcion, { largo: true }),
    );
}

export function modalSplit(a: Actividad, personasSugeridas: number): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(cid('m_split', a.id))
    .setTitle('Registrar loot split')
    .addComponents(
      campo('total', 'Cantidad total', '', {
        obligatorio: true,
        placeholder: '30000000 · 30kk · 30m · 1.5b',
      }),
      campo('personas', 'Nº de personas', String(personasSugeridas), { obligatorio: true }),
      campo('nota', 'Nota (opcional)', '', { placeholder: 'kill de dos · primer chest' }),
    );
}
