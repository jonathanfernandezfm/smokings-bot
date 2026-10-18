/**
 * Cierre por tiempo de las actividades vivas.
 *
 * Una actividad no puede quedarse viva para siempre: pasadas
 * HORAS_MAXIMAS_ACTIVIDAD desde que se inició (o, si nunca se inició, desde que
 * se creó), el bot avisa en el hilo con un botón para mantenerla abierta y, si
 * en un minuto nadie lo pulsa, la cierra: finalizada si estaba en curso,
 * cancelada si no llegó a iniciarse. Si el hilo ya estaba cerrado a mano no hay nadie a quien avisar y
 * se finaliza directamente.
 *
 * El líder puede apagar el cierre por tiempo de una actividad concreta
 * (`sinCaducidad`), p. ej. una programada con días de antelación.
 *
 * Igual que los avisos temporales, los plazos van en el almacén y los revisa
 * un barrido periódico, así que sobreviven a un reinicio.
 */
import type { Client } from 'discord.js';
import { config } from '../config.js';
import { guardarActividad, obtener, todas } from '../almacen.js';
import type { Actividad } from '../tipos.js';
import { conBloqueo } from '../util/cola.js';
import { filaMantener } from './componentes.js';
import { cerrarActividad, enviarAlHilo, hiloCerradoAMano, obtenerHilo } from './publicar.js';

/** Cada cuánto se revisan los plazos. */
const CADA_MS = 15_000;

/** Margen entre el aviso y el cierre para que alguien pulse el botón. */
export const GRACIA_MS = 60_000;

let temporizador: NodeJS.Timeout | null = null;

export type DecisionCaducidad = 'nada' | 'avisar' | 'cerrar';

/** Actividades que todavía no se han cerrado y, por tanto, caducan. */
export function estaViva(a: Actividad): boolean {
  return a.estado === 'abierta' || a.estado === 'llena' || a.estado === 'en_curso';
}

/** Tiempo que dura una actividad viva antes de avisar. */
export function duracionMaximaMs(): number {
  return config.horasMaximasActividad * 3_600_000;
}

/**
 * Plazo de la actividad. Sin plazo guardado (las que no se han iniciado ni
 * mantenido abiertas, o las iniciadas antes de existir el plazo) cuenta desde
 * que se inició o, en su defecto, desde que se creó.
 */
export function vencimientoDe(a: Actividad): number {
  return a.vencimientoTs ?? (a.iniciadaTs ?? a.creadaTs) + duracionMaximaMs();
}

/**
 * Qué toca hacer con una actividad en este instante. Pura, para poder
 * probarla. `hiloCerrado` solo importa al vencer el plazo: con el hilo cerrado
 * no hay a quién avisar.
 */
export function decidirCaducidad(
  a: Actividad,
  ahora: number,
  hiloCerrado: boolean,
): DecisionCaducidad {
  if (!estaViva(a) || a.sinCaducidad) return 'nada';
  if (a.avisoCierre) return ahora >= a.avisoCierre.hastaTs ? 'cerrar' : 'nada';
  if (ahora < vencimientoDe(a)) return 'nada';
  return hiloCerrado ? 'cerrar' : 'avisar';
}

/**
 * Quita el aviso de cierre: borra el mensaje del hilo (si ya no está, da
 * igual) y lo olvida. No guarda: lo hace quien llama.
 */
export async function retirarAvisoCierre(client: Client, a: Actividad): Promise<void> {
  const aviso = a.avisoCierre;
  if (!aviso) return;
  a.avisoCierre = undefined;
  try {
    const hilo = await obtenerHilo(client, a);
    const mensaje = await hilo?.messages.fetch(aviso.mensajeId);
    await mensaje?.delete();
  } catch {
    /* mensaje o hilo ya no existen, o falta permiso */
  }
}

async function avisar(client: Client, a: Actividad, ahora: number): Promise<boolean> {
  const mensaje = await enviarAlHilo(client, a, {
    content: '⏳ Esta actividad se cerrará en un minuto. Pulsa el botón para mantenerla abierta.',
    components: filaMantener(a),
    allowedMentions: { parse: [] },
  }).catch(() => null);
  if (!mensaje) return false;
  a.avisoCierre = { mensajeId: mensaje.id, hastaTs: ahora + GRACIA_MS };
  guardarActividad(a);
  return true;
}

async function cerrar(client: Client, a: Actividad): Promise<void> {
  await retirarAvisoCierre(client, a);
  // La que nunca se inició no llegó a jugarse: se cancela, no se finaliza.
  const estado = a.estado === 'en_curso' ? 'finalizada' : 'cancelada';
  const motivo = estado === 'finalizada' ? 'Tiempo máximo alcanzado' : 'Sin iniciar tras el tiempo máximo';
  console.log(`[caducidad] Actividad ${a.id} sin mantener tras el plazo; queda ${estado}.`);
  await cerrarActividad(client, a, estado, motivo);
}

/** Revisa una actividad dentro de su cola, releyéndola por si algo la cambió. */
function revisar(client: Client, id: string): Promise<void> {
  return conBloqueo(id, async () => {
    const a = obtener(id);
    if (!a) return;
    const ahora = Date.now();
    // Solo se pregunta a Discord por el hilo cuando el plazo ya ha vencido.
    if (decidirCaducidad(a, ahora, false) === 'nada') return;
    // Un fallo pasajero de Discord lanza y se reintenta en el siguiente barrido;
    // solo un hilo borrado de verdad (null) cuenta como cerrado.
    const hilo = await obtenerHilo(client, a);
    const decision = decidirCaducidad(a, ahora, !hilo || hiloCerradoAMano(hilo));

    // Si no se ha podido avisar (hilo inaccesible) no hay forma de mantenerla.
    if (decision === 'avisar' && (await avisar(client, a, ahora))) return;
    if (decision !== 'nada') await cerrar(client, a);
  });
}

/** Un barrido: revisa todas las actividades vivas. Nunca lanza. */
async function barrer(client: Client): Promise<void> {
  const vivas = todas().filter(estaViva);
  for (const a of vivas) {
    try {
      await revisar(client, a.id);
    } catch (err) {
      console.error(`[caducidad] No he podido revisar la actividad ${a.id}:`, err);
    }
  }
}

/** Arranca el barrido periódico y hace uno de entrada (recupera tras un reinicio). */
export function iniciarBarridoCaducidad(client: Client): void {
  detenerBarridoCaducidad();
  void barrer(client);
  temporizador = setInterval(() => void barrer(client), CADA_MS);
  temporizador.unref?.();
  console.log(
    `[caducidad] Barrido cada ${CADA_MS / 1000}s. ` +
      `Las actividades se cierran a las ${config.horasMaximasActividad} h sin mantenerlas abiertas.`,
  );
}

export function detenerBarridoCaducidad(): void {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}
