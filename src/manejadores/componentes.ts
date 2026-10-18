import {
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type GuildMember,
  type Interaction,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type UserSelectMenuInteraction,
} from 'discord.js';
import { config } from '../config.js';
import { guardarActividad, obtener } from '../almacen.js';
import type { Actividad } from '../tipos.js';
import {
  anotarMovimiento,
  cederTurno,
  esActiva,
  esperando,
  estaEnColaDe,
  promocionarCola,
  puesto,
  puestoDe,
  salir,
  siguienteParaHueco,
  titulares,
  unirse,
} from '../core/actividad.js';
import {
  avisarPartyLlena,
  cerrarActividad,
  enviarAlHilo,
  ofrecerHueco,
  refrescar,
} from '../core/publicar.js';
import {
  filaPingPuestos,
  filaPuestoParaUsuario,
  filasGestion,
  modalEditarDatos,
  modalEditarTexto,
  modalSplit,
  parseCid,
} from '../core/componentes.js';
import { renderPingRefuerzo, renderResumen } from '../core/render.js';
import { candidatosRuleta, girarRuleta } from '../core/ruleta.js';
import { comenzarSeguimiento } from '../core/killboard.js';
import {
  MSG_SIN_PERMISO_CREAR,
  debeEsperarTurno,
  msgSinPermisoGestionar,
  puedeCrear,
  puedeGestionar,
} from '../core/permisos.js';
import { TIPO_CUSTOM, puestosDesdeTexto } from '../tiposActividad.js';
import { lanzarActividad } from '../comandos/actividad.js';
import { aplicarSplit } from '../comandos/split.js';
import { parsearCantidad } from '../util/cantidades.js';
import { conBloqueo } from '../util/cola.js';
import { duracionMaximaMs, estaViva, retirarAvisoCierre } from '../core/caducidad.js';

const EFIMERO = { flags: MessageFlags.Ephemeral } as const;
const SIN_PING = { parse: [] as never[] };

/** Explica el bloqueo de invitados sin que parezca un castigo: es un turno, no un veto. */
function msgPrioridadGuild(nombrePuesto: string, cola: string): string {
  return (
    `🔒 De momento esta party es **prioridad guild**, así que **${nombrePuesto}** todavía no ` +
    `es tuyo. ${cola} En cuanto el líder pulse **📣 Pingear invitados** los huecos se reparten ` +
    'por orden de llegada, así que tu sitio en la cola cuenta.'
  );
}

const MSG_NO_DISPONIBLE =
  '⚠️ Esta actividad ya no está disponible (se ha borrado o el bot se reinició sin sus datos).';

/** Acciones que no modifican la actividad: se atienden sin pasar por la cola. */
const SIN_BLOQUEO = new Set([
  'editar',
  'texto',
  'split',
  'gestionar',
  'ruleta',
  'estado',
  'g_asignar',
  'g_esperando',
  'g_mover',
]);

/**
 * Acciones que puede usar cualquiera. Todo lo demás (gestionar party, iniciar,
 * cancelar, editar, splits…) es del líder: la lista va al revés a propósito,
 * para que una acción nueva nazca cerrada y no se cuele por olvido.
 */
const ACCIONES_PUBLICAS = new Set([
  'unirse',
  'salir',
  'estado',
  'refrescar',
  'reclamar',
  'ceder',
  'mantener',
]);

export async function manejarComponente(interaccion: Interaction): Promise<void> {
  if (
    !interaccion.isButton() &&
    !interaccion.isStringSelectMenu() &&
    !interaccion.isUserSelectMenu() &&
    !interaccion.isModalSubmit()
  ) {
    return;
  }

  const datos = parseCid(interaccion.customId);
  if (!datos) return;

  // La actividad personalizada se crea desde su modal: todavía no existe nada
  // que buscar en el almacén.
  if (datos.accion === 'm_custom') {
    await crearPersonalizada(interaccion as ModalSubmitInteraction, datos.extra[0] === '1');
    return;
  }

  const actividad = obtener(datos.actividadId);
  if (!actividad) {
    await responder(interaccion, MSG_NO_DISPONIBLE);
    return;
  }

  const miembro = interaccion.member as GuildMember | null;
  if (!ACCIONES_PUBLICAS.has(datos.accion)) {
    if (!miembro || !puedeGestionar(miembro, actividad)) {
      await responder(interaccion, msgSinPermisoGestionar(actividad));
      return;
    }
  }

  // Estas acciones solo abren interfaz (modal o panel efímero). No tocan
  // estado, y showModal debe responder dentro de los 3 s de la interacción,
  // así que no pueden quedarse esperando detrás de la cola.
  if (SIN_BLOQUEO.has(datos.accion)) {
    await despachar(interaccion, actividad, datos.accion, datos.extra);
    return;
  }

  await conBloqueo(actividad.id, async () => {
    // Releemos por si otra interacción encolada modificó la actividad.
    const a = obtener(datos.actividadId);
    if (!a) {
      await responder(interaccion, MSG_NO_DISPONIBLE);
      return;
    }
    await despachar(interaccion, a, datos.accion, datos.extra);
  });
}

async function despachar(
  interaccion: Interaction,
  a: Actividad,
  accion: string,
  extra: string[],
): Promise<void> {
  switch (accion) {
    // --- Panel del hilo (cualquiera) ---
    case 'unirse':
      return accionUnirse(interaccion as StringSelectMenuInteraction, a);
    case 'salir':
      return accionSalir(interaccion as ButtonInteraction, a);
    // "Ver party" y "Refrescar" ya no se pintan en el panel, pero los paneles
    // publicados antes del cambio siguen teniendo sus botones: los atendemos.
    case 'estado':
      return responder(interaccion, renderResumen(a));
    case 'refrescar':
      await refrescar(interaccion.client, a);
      return responder(interaccion, '🔄 Actualizado.');
    case 'reclamar':
      return accionReclamar(interaccion as ButtonInteraction, a, extra[0] ?? '');
    case 'ceder':
      return accionCeder(interaccion as ButtonInteraction, a, extra[0] ?? '');
    case 'mantener':
      return accionMantener(interaccion as ButtonInteraction, a);

    // --- Panel del líder ---
    case 'ping':
      return accionPing(interaccion as ButtonInteraction, a, false);
    case 'pinginv':
      return accionPing(interaccion as ButtonInteraction, a, true);
    case 'editar':
      await (interaccion as ButtonInteraction).showModal(modalEditarDatos(a));
      return;
    case 'texto':
      await (interaccion as ButtonInteraction).showModal(modalEditarTexto(a));
      return;
    case 'split':
      await (interaccion as ButtonInteraction).showModal(
        modalSplit(a, Math.max(1, titulares(a).length)),
      );
      return;
    case 'gestionar':
      return accionGestionar(interaccion as ButtonInteraction, a);
    case 'ruleta':
      return accionRuleta(interaccion as ButtonInteraction, a);
    case 'iniciar':
      return accionIniciar(interaccion as ButtonInteraction, a);
    case 'finalizar':
      return accionCerrar(interaccion as ButtonInteraction, a, 'finalizada');
    case 'cancelar':
      return accionCerrar(interaccion as ButtonInteraction, a, 'cancelada');
    case 'caducidad':
      return accionCaducidad(interaccion as ButtonInteraction, a);

    // --- Gestión manual ---
    case 'g_asignar':
      return accionGestionAsignar(interaccion as UserSelectMenuInteraction, a);
    case 'g_esperando':
    case 'g_mover':
      return accionGestionAsignar(interaccion as StringSelectMenuInteraction, a);
    case 'g_quitar':
      return accionGestionQuitar(interaccion as UserSelectMenuInteraction, a);
    case 'g_puesto':
      return accionGestionPuesto(interaccion as StringSelectMenuInteraction, a, extra[0] ?? '');

    // --- Modales ---
    case 'm_editar':
      return modalDatos(interaccion as ModalSubmitInteraction, a);
    case 'm_texto':
      return modalTexto(interaccion as ModalSubmitInteraction, a);
    case 'm_split':
      return modalRegistrarSplit(interaccion as ModalSubmitInteraction, a);

    default:
      return responder(interaccion, '❓ Acción desconocida.');
  }
}

// ---------------------------------------------------------------------------
// Apuntarse / salir
// ---------------------------------------------------------------------------

async function accionUnirse(i: StringSelectMenuInteraction, a: Actividad): Promise<void> {
  const elegido = i.values[0]!;
  await i.deferReply(EFIMERO);

  if (!esActiva(a)) {
    await i.editReply('⚠️ Esta actividad ya está cerrada.');
    return;
  }

  // unirse() ya decide solo: puesto libre → lo ocupa; puesto lleno → COLA.
  // `soloEspera` añade el tercer caso: invitado antes de que se abra a invitados.
  const soloEspera = debeEsperarTurno(i.member as GuildMember | null, a);
  const r = unirse(a, i.user.id, elegido, { soloEspera });
  if (!r.ok) {
    await i.editReply(`❌ ${r.motivo}`);
    return;
  }

  await refrescar(i.client, a);
  await avisarPartyLlena(i.client, a);

  if (r.tipo === 'puesto') {
    const cambio = r.anterior && r.anterior !== r.puesto.nombre ? ` (antes: ${r.anterior})` : '';
    await i.editReply(`✅ Apuntado como **${r.puesto.emoji} ${r.puesto.nombre}**${cambio}.`);
  } else if (r.tipo === 'cola' && r.causa === 'prioridad') {
    const salida = r.anterior ? ` (te he sacado de **${r.anterior}**)` : '';
    await i.editReply(
      msgPrioridadGuild(
        `${r.puesto.emoji} ${r.puesto.nombre}`,
        `Te he apuntado en la **⏳ COLA** (#${r.posicion})${salida}.`,
      ),
    );
  } else if (r.tipo === 'cola') {
    await i.editReply(
      `⏳ **${r.puesto.nombre}** está completo. Estás en la **COLA** (#${r.posicion}); ` +
        'te aviso en cuanto se libere.',
    );
  } else {
    await i.editReply(
      `🔁 Estás en **FILL** (#${r.posicion}): juegas cualquier rol y el líder te coloca.`,
    );
  }
}

async function accionSalir(i: ButtonInteraction, a: Actividad): Promise<void> {
  await i.deferReply(EFIMERO);

  const anterior = puestoDe(a, i.user.id);
  const r = salir(a, i.user.id);
  if (!r.ok) {
    await i.editReply('ℹ️ No estabas apuntado en esta actividad.');
    return;
  }

  await refrescar(i.client, a);
  await i.editReply(`👋 Te he sacado de **${r.origen}**.`);

  if (anterior) await ofrecerHueco(i.client, a, anterior.id);
}

async function accionReclamar(i: ButtonInteraction, a: Actividad, puestoId: string): Promise<void> {
  await i.deferReply(EFIMERO);

  const p = puesto(a, puestoId);
  if (!p) {
    await i.editReply('⚠️ Ese puesto ya no existe.');
    return;
  }
  if (p.ocupantes.length >= p.cupo) {
    await i.editReply(`😔 **${p.nombre}** ya lo ha cogido otra persona.`);
    await desactivarBotones(i);
    return;
  }
  // Un invitado sí puede estar en la cola antes del ping, pero no cobrarse el
  // hueco: si no, se colaría por la puerta de atrás.
  if (debeEsperarTurno(i.member as GuildMember | null, a)) {
    await i.editReply(
      msgPrioridadGuild(`${p.emoji} ${p.nombre}`, 'Sigues en la **⏳ COLA** donde estabas.'),
    );
    return;
  }
  if (!estaEnColaDe(a, i.user.id, puestoId)) {
    await i.editReply(
      `ℹ️ Este hueco es para quien esté en la **⏳ COLA** de ${p.nombre}. ` +
        'Apúntate con el desplegable de la actividad.',
    );
    return;
  }

  const r = unirse(a, i.user.id, puestoId);
  if (!r.ok) {
    await i.editReply(`❌ ${r.motivo}`);
    return;
  }

  await desactivarBotones(i);
  await refrescar(i.client, a);
  await avisarPartyLlena(i.client, a);
  await i.editReply(`✅ Hueco ocupado: **${p.emoji} ${p.nombre}**.`);
  await enviarAlHilo(i.client, a, {
    content: `✅ <@${i.user.id}> entra como **${p.emoji} ${p.nombre}**.`,
    allowedMentions: SIN_PING,
  });
}

async function accionCeder(i: ButtonInteraction, a: Actividad, puestoId: string): Promise<void> {
  await i.deferReply(EFIMERO);

  // cederTurno sabe si estabas en FILL o en COLA y te manda al final de la tuya.
  if (!cederTurno(a, i.user.id)) {
    await i.editReply('ℹ️ No estás ni en FILL ni en la COLA.');
    return;
  }
  guardarActividad(a);

  await desactivarBotones(i);
  await refrescar(i.client, a);
  await i.editReply('👍 Vale, te dejo el último de tu lista.');

  // Se lo ofrecemos al siguiente, salvo que sigas siendo tú (cola de uno).
  const siguiente = siguienteParaHueco(a, puestoId);
  if (siguiente && siguiente !== i.user.id) await ofrecerHueco(i.client, a, puestoId);
}

async function desactivarBotones(i: MessageComponentInteraction): Promise<void> {
  await i.message.edit({ components: [] }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Panel del líder
// ---------------------------------------------------------------------------

async function accionPing(i: ButtonInteraction, a: Actividad, conInvitados: boolean): Promise<void> {
  await i.deferReply(EFIMERO);

  if (!esActiva(a)) {
    await i.editReply('⚠️ Esta actividad ya está cerrada.');
    return;
  }

  const restante = config.cooldownPingSegundos * 1000 - (Date.now() - a.ultimoPingTs);
  if (restante > 0) {
    await i.editReply(
      `⏳ Espera **${Math.ceil(restante / 1000)}s** antes de volver a pingear (anti-spam).`,
    );
    return;
  }

  a.ultimoPingTs = Date.now();
  // Abrir a invitados libera los puestos que se les estaban reservando: los
  // reparte la cola por antigüedad, antes de pintar el ping, para que el
  // "faltan X" y el desplegable salgan ya con los huecos que quedan de verdad.
  let promocionados: ReturnType<typeof promocionarCola> = [];
  if (conInvitados) {
    a.invitadoPingeado = true;
    promocionados = promocionarCola(a);
  }
  guardarActividad(a);

  const roles = conInvitados ? [config.rolMiembroId, config.rolInvitadoId] : [config.rolMiembroId];
  const carga = {
    content: renderPingRefuerzo(a, conInvitados),
    components: filaPingPuestos(a),
    allowedMentions: { roles },
  };

  if (promocionados.length > 0) {
    await enviarAlHilo(i.client, a, {
      content: [
        '⏳➡️✅ **Huecos repartidos por orden de llegada** al abrir a invitados:',
        ...promocionados.map(
          (x) => `• <@${x.usuarioId}> → **${x.puesto.emoji} ${x.puesto.nombre}**`,
        ),
      ].join('\n'),
      allowedMentions: SIN_PING,
    });
  }

  const enviado = config.pingEnCanal
    ? await enviarAlCanal(i.client, a, carga)
    : await enviarAlHilo(i.client, a, carga);

  await refrescar(i.client, a);
  await avisarPartyLlena(i.client, a);

  const reparto =
    promocionados.length > 0 ? ` Han entrado **${promocionados.length}** desde la cola.` : '';
  await i.editReply(
    enviado
      ? conInvitados
        ? `📣 Ping enviado a la guild **y a los invitados**.${reparto}`
        : '🔔 Ping de refuerzo enviado.'
      : '⚠️ No he podido enviar el ping (¿hilo borrado?).',
  );
}

async function enviarAlCanal(
  client: Client,
  a: Actividad,
  carga: Parameters<typeof enviarAlHilo>[2],
): Promise<boolean> {
  try {
    const canal = await client.channels.fetch(a.canalId);
    if (!canal?.isTextBased() || !('send' in canal)) return false;
    await canal.send({
      ...(carga as object),
      reply: { messageReference: a.mensajeId, failIfNotExists: false },
    } as never);
    return true;
  } catch {
    return false;
  }
}

async function accionIniciar(i: ButtonInteraction, a: Actividad): Promise<void> {
  await i.deferReply(EFIMERO);
  a.estado = 'en_curso';
  // El plazo cuenta desde que se inicia: al cumplirse, el bot avisa y la cierra.
  // Un aviso pendiente de cuando no estaba iniciada ya no aplica.
  a.vencimientoTs = Date.now() + duracionMaximaMs();
  await retirarAvisoCierre(i.client, a);
  guardarActividad(a);
  await refrescar(i.client, a);

  const gente = titulares(a);
  await enviarAlHilo(i.client, a, {
    content:
      gente.length > 0
        ? `▶️ **¡Entrad a la party!** ${gente.map((u) => `<@${u}>`).join(' ')}`
        : '▶️ **Actividad iniciada** — nadie apuntado.',
    allowedMentions: { users: gente.slice(0, 100) },
  });

  // El killboard se engancha ahora: fija la ventana de la sesión y resuelve
  // los personajes. Si la API falla no debe impedir iniciar la actividad.
  try {
    await comenzarSeguimiento(i.client, a);
  } catch (err) {
    console.warn('[killboard] No he podido arrancar el seguimiento:', err);
  }

  await i.editReply('▶️ En curso. Party avisada.');
}

/** Botón del aviso de cierre por tiempo: alarga el plazo y quita el aviso. */
async function accionMantener(i: ButtonInteraction, a: Actividad): Promise<void> {
  if (!estaViva(a) || !a.avisoCierre) {
    await responder(i, 'Ya no hace falta.');
    return;
  }
  await i.deferReply(EFIMERO);
  a.vencimientoTs = Date.now() + duracionMaximaMs();
  await retirarAvisoCierre(i.client, a);
  guardarActividad(a);

  const horas = config.horasMaximasActividad;
  await enviarAlHilo(i.client, a, {
    content: `⏳ <@${i.user.id}> ha mantenido abierta la actividad ${horas} h más.`,
    allowedMentions: SIN_PING,
  }).catch(() => undefined);
  await i.editReply(`✅ Actividad mantenida abierta ${horas} horas más.`);
}

/**
 * Botón del líder que apaga o enciende el cierre por tiempo de esta actividad.
 * Al apagarlo se quita el aviso pendiente; al encenderlo el plazo vuelve a
 * contar desde ahora para que no salte el aviso al instante.
 */
async function accionCaducidad(i: ButtonInteraction, a: Actividad): Promise<void> {
  if (!estaViva(a)) {
    await responder(i, '⚠️ Esta actividad ya está cerrada.');
    return;
  }
  await i.deferReply(EFIMERO);

  const horas = config.horasMaximasActividad;
  const apagar = !a.sinCaducidad;
  if (apagar) {
    a.sinCaducidad = true;
    await retirarAvisoCierre(i.client, a);
  } else {
    a.sinCaducidad = undefined;
    a.vencimientoTs = Date.now() + duracionMaximaMs();
  }
  guardarActividad(a);
  await refrescar(i.client, a);

  await enviarAlHilo(i.client, a, {
    content: apagar
      ? `⏳ <@${i.user.id}> ha desactivado el cierre automático de esta actividad.`
      : `⏳ <@${i.user.id}> ha reactivado el cierre automático: se cerrará en ${horas} h si nadie la mantiene abierta.`,
    allowedMentions: SIN_PING,
  }).catch(() => undefined);
  await i.editReply(
    apagar
      ? '✅ Cierre automático desactivado: esta actividad no se cerrará por tiempo.'
      : `✅ Cierre automático activado: avisaré dentro de ${horas} horas.`,
  );
}

async function accionCerrar(
  i: ButtonInteraction,
  a: Actividad,
  estado: 'finalizada' | 'cancelada',
): Promise<void> {
  await i.deferReply(EFIMERO);
  // Cerrar borra el mensaje y con él este hilo, así que contestamos antes de
  // que desaparezca el canal donde vive la respuesta.
  await i.editReply(estado === 'finalizada' ? '✅ Finalizada.' : '❌ Cancelada.');
  await cerrarActividad(i.client, a, estado);
}

// ---------------------------------------------------------------------------
// Gestión manual del líder
// ---------------------------------------------------------------------------

/**
 * Nombres mostrados de quien está esperando, para que el desplegable no
 * enseñe IDs. Quien ya no esté en el servidor se queda fuera del mapa.
 */
async function nombresDe(i: ButtonInteraction, ids: string[]): Promise<Map<string, string>> {
  const nombres = new Map<string, string>();
  if (!i.guild) return nombres;
  for (const id of ids) {
    const miembro = i.guild.members.cache.get(id) ?? (await i.guild.members.fetch(id).catch(() => null));
    if (miembro) nombres.set(id, miembro.displayName);
  }
  return nombres;
}

async function accionGestionar(i: ButtonInteraction, a: Actividad): Promise<void> {
  await i.deferReply(EFIMERO);
  const nombres = await nombresDe(i, [
    ...new Set([...esperando(a).map((e) => e.usuarioId), ...titulares(a)]),
  ]);
  await i.editReply({
    content: 'Elige a quién colocar, mover o sacar:',
    components: filasGestion(a, nombres),
    allowedMentions: SIN_PING,
  });
}

/** Pausa del "girando…" antes de cantar el resultado, para que haya algo de suspense. */
const MS_GIRO_RULETA = 2000;

/**
 * Sortea a una persona de la actividad y lo anuncia en público en el hilo.
 * Menciona sin pingear: es un sorteo, no una llamada.
 */
async function accionRuleta(i: ButtonInteraction, a: Actividad): Promise<void> {
  const elegido = girarRuleta(a);
  if (!elegido) {
    await responder(i, 'ℹ️ No hay nadie apuntado para sortear.');
    return;
  }

  const participantes = candidatosRuleta(a).length;
  await i.reply({
    content: `🎲 Girando la ruleta entre **${participantes}**…`,
    allowedMentions: SIN_PING,
  });
  await new Promise((r) => setTimeout(r, MS_GIRO_RULETA));
  await i
    .editReply({
      content: `🎲 La ruleta ha elegido a… **<@${elegido}>** (entre ${participantes}).`,
      allowedMentions: SIN_PING,
    })
    .catch(() => undefined);
}

async function accionGestionAsignar(
  i: UserSelectMenuInteraction | StringSelectMenuInteraction,
  a: Actividad,
): Promise<void> {
  const usuarioId = i.values[0]!;
  await i.reply({
    content: `Elige el puesto para <@${usuarioId}>:`,
    components: filaPuestoParaUsuario(a, usuarioId),
    allowedMentions: SIN_PING,
    ...EFIMERO,
  });
}

async function accionGestionPuesto(
  i: StringSelectMenuInteraction,
  a: Actividad,
  usuarioId: string,
): Promise<void> {
  await i.deferReply(EFIMERO);
  // `forzar`: el líder coloca a mano, así que la reserva genérica de FILL no
  // le bloquea la plaza; solo le frena que el puesto esté completo.
  const r = unirse(a, usuarioId, i.values[0]!, { forzar: true });
  if (!r.ok) {
    await i.editReply(`❌ ${r.motivo}`);
    return;
  }
  await refrescar(i.client, a);
  await avisarPartyLlena(i.client, a);
  const destino =
    r.tipo === 'puesto'
      ? r.puesto.nombre
      : r.tipo === 'cola'
        ? `la COLA de ${r.puesto.nombre} (#${r.posicion})`
        : `FILL (#${r.posicion})`;
  const desde = r.anterior ? ` (antes: ${r.anterior})` : '';
  await i.editReply(`✅ <@${usuarioId}> asignado a **${destino}**${desde}.`);
}

async function accionGestionQuitar(i: UserSelectMenuInteraction, a: Actividad): Promise<void> {
  const usuarioId = i.values[0]!;
  await i.deferReply(EFIMERO);

  const anterior = puestoDe(a, usuarioId);
  const r = salir(a, usuarioId);
  if (!r.ok) {
    await i.editReply(`ℹ️ <@${usuarioId}> no estaba apuntado.`);
    return;
  }
  await refrescar(i.client, a);
  await i.editReply(`✅ <@${usuarioId}> fuera de **${r.origen}**.`);
  if (anterior) await ofrecerHueco(i.client, a, anterior.id);
}

// ---------------------------------------------------------------------------
// Modales
// ---------------------------------------------------------------------------

/** Publica una actividad personalizada con lo que el líder escribió en el modal. */
async function crearPersonalizada(i: ModalSubmitInteraction, invitados: boolean): Promise<void> {
  const miembro = i.member as GuildMember | null;
  if (!miembro || !puedeCrear(miembro)) {
    await responder(i, MSG_SIN_PERMISO_CREAR);
    return;
  }

  const puestos = puestosDesdeTexto(i.fields.getTextInputValue('puestos'));
  if (!Array.isArray(puestos)) {
    await responder(i, `❌ ${puestos.error}`);
    return;
  }

  await i.deferReply(EFIMERO);
  await lanzarActividad(
    i,
    { ...TIPO_CUSTOM, puestos },
    {
      titulo: i.fields.getTextInputValue('titulo').trim(),
      campos: {
        hora: i.fields.getTextInputValue('hora').trim(),
        lugar: i.fields.getTextInputValue('lugar').trim(),
        info: i.fields.getTextInputValue('info').trim(),
      },
      invitados,
    },
  );
}

async function modalDatos(i: ModalSubmitInteraction, a: Actividad): Promise<void> {
  await i.deferReply(EFIMERO);
  a.campos = {
    hora: i.fields.getTextInputValue('hora').trim(),
    lugar: i.fields.getTextInputValue('lugar').trim(),
    build: i.fields.getTextInputValue('build').trim(),
    montura: i.fields.getTextInputValue('montura').trim(),
    info: i.fields.getTextInputValue('info').trim(),
  };
  anotarMovimiento(a, `<@${i.user.id}> editó los datos`);
  guardarActividad(a);
  await refrescar(i.client, a);
  await i.editReply('✏️ Datos actualizados.');
}

async function modalTexto(i: ModalSubmitInteraction, a: Actividad): Promise<void> {
  await i.deferReply(EFIMERO);
  a.titulo = i.fields.getTextInputValue('titulo').trim() || a.titulo;
  a.descripcion = i.fields.getTextInputValue('descripcion').trim();
  anotarMovimiento(a, `<@${i.user.id}> editó el texto`);
  guardarActividad(a);
  await refrescar(i.client, a);
  await i.editReply('📝 Texto actualizado.');
}

async function modalRegistrarSplit(i: ModalSubmitInteraction, a: Actividad): Promise<void> {
  await i.deferReply(EFIMERO);

  const bruto = i.fields.getTextInputValue('total').trim();
  const total = parsearCantidad(bruto);
  if (total === null || total <= 0) {
    await i.editReply(
      `❌ No entiendo la cantidad \`${bruto}\`. Prueba con \`30000000\`, \`30kk\`, \`30m\` o \`1.5b\`.`,
    );
    return;
  }

  const personas = Number.parseInt(i.fields.getTextInputValue('personas').trim(), 10);
  if (!Number.isInteger(personas) || personas < 1 || personas > 200) {
    await i.editReply('❌ El número de personas debe estar entre 1 y 200.');
    return;
  }

  const texto = await aplicarSplit(i.client, a, {
    total,
    personas,
    nota: i.fields.getTextInputValue('nota').trim() || undefined,
    registradoPor: i.user.id,
  });

  await enviarAlHilo(i.client, a, { content: texto, allowedMentions: SIN_PING });
  await i.editReply('💰 Loot split registrado y publicado en el hilo.');
}

// ---------------------------------------------------------------------------

async function responder(i: Interaction, contenido: string): Promise<void> {
  if (!i.isRepliable()) return;
  const carga = { content: contenido, allowedMentions: SIN_PING, ...EFIMERO };
  if (i.deferred || i.replied) {
    await i.followUp(carga).catch(() => undefined);
  } else {
    await i.reply(carga).catch(() => undefined);
  }
}
