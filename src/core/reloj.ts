/**
 * Reloj UTC: un canal de voz cuyo nombre es la hora.
 *
 * El nombre sigue el formato que usa la guild:
 *
 *     ∎∳14:47 𝐔𝐓𝐂⌚
 *
 * Sobre el ritmo de actualización: Discord limita los cambios de nombre de un
 * canal a **2 cada 10 minutos** (un bucket sin documentar pero muy real). Aun
 * así refrescamos cada minuto a propósito, porque es lo que se ha pedido: los
 * ticks que la API rechace se pierden sin más y el siguiente corrige la hora.
 *
 * Para que un tick rechazado no aterrice tarde con una hora ya vieja, la
 * petición se manda con un `AbortSignal` que la corta antes del siguiente
 * minuto: discord.js, por defecto, se *duerme* esperando a que expire el 429
 * en vez de fallar, y sin el corte acabaríamos escribiendo nombres caducados.
 */
import { Routes } from 'discord.js';
import type { Client } from 'discord.js';
import { borrarReloj, obtenerReloj } from '../almacen.js';

/** ∎ (fin de demostración) + ∳ (integral de contorno antihoraria). */
const PREFIJO = '\u{220e}\u{2233}';
/** 𝐔𝐓𝐂 en negrita matemática + ⌚. */
const SUFIJO = ' \u{1d414}\u{1d413}\u{1d402}\u{231a}';

const UN_MINUTO_MS = 60_000;
/** Corte de la petición: menos de un minuto, para no pisar el tick siguiente. */
const ESPERA_MAXIMA_MS = 50_000;
/** Cada cuántos fallos seguidos volvemos a quejarnos por consola. */
const CADA_CUANTOS_FALLOS_AVISAR = 10;

let cliente: Client | null = null;
let temporizador: NodeJS.Timeout | null = null;
/** Evita solapar peticiones si una se queda esperando su turno. */
let renombrando = false;
/** Último nombre que Discord aceptó, para no repetir la petición. */
let ultimoNombre = '';
let fallosSeguidos = 0;

/** Nombre del canal para una fecha dada, siempre en UTC. */
export function nombreReloj(fecha: Date): string {
  const hh = String(fecha.getUTCHours()).padStart(2, '0');
  const mm = String(fecha.getUTCMinutes()).padStart(2, '0');
  return `${PREFIJO}${hh}:${mm}${SUFIJO}`;
}

/**
 * Milisegundos que faltan para el siguiente minuto en punto. En el minuto
 * exacto devuelve un minuto entero (nunca 0, que dispararía en bucle).
 */
export function msHastaSiguienteMinuto(fecha: Date): number {
  const dentroDelMinuto = fecha.getUTCSeconds() * 1000 + fecha.getUTCMilliseconds();
  return UN_MINUTO_MS - dentroDelMinuto;
}

/** ¿Hay un reloj corriendo ahora mismo? */
export function relojActivo(): boolean {
  return temporizador !== null;
}

function avisarFallo(err: unknown): void {
  fallosSeguidos++;
  if (fallosSeguidos === 1 || fallosSeguidos % CADA_CUANTOS_FALLOS_AVISAR === 0) {
    const motivo = err instanceof Error ? err.message : String(err);
    console.warn(`[reloj] Tick descartado (${fallosSeguidos} seguidos): ${motivo}`);
  }
}

/**
 * Escribe la hora en el canal. Nunca lanza: un 429 o un corte por timeout
 * significa "este minuto no se ve", no un error del bot.
 */
async function tick(): Promise<void> {
  const estado = obtenerReloj();
  if (!cliente || !estado || renombrando) return;

  const nombre = nombreReloj(new Date());
  if (nombre === ultimoNombre) return;

  renombrando = true;
  try {
    await cliente.rest.patch(Routes.channel(estado.canalId), {
      body: { name: nombre },
      signal: AbortSignal.timeout(ESPERA_MAXIMA_MS),
      reason: 'Reloj UTC',
    });
    ultimoNombre = nombre;
    fallosSeguidos = 0;
  } catch (err) {
    avisarFallo(err);
  } finally {
    renombrando = false;
  }
}

/** Programa el siguiente tick alineado al minuto, sin acumular desfase. */
function programar(): void {
  if (temporizador) clearTimeout(temporizador);
  temporizador = setTimeout(() => {
    void tick();
    programar();
  }, msHastaSiguienteMinuto(new Date()));
  temporizador.unref?.();
}

/**
 * Arranca (o rearranca) el reloj con lo que haya guardado en el almacén. Si el
 * canal ya no existe, olvida la configuración y no deja nada corriendo.
 */
export async function iniciarReloj(clienteDiscord: Client): Promise<void> {
  cliente = clienteDiscord;
  detenerReloj();

  const estado = obtenerReloj();
  if (!estado) return;

  const canal = await clienteDiscord.channels.fetch(estado.canalId).catch(() => null);
  if (!canal) {
    console.warn(`[reloj] El canal ${estado.canalId} ya no existe; desactivo el reloj.`);
    borrarReloj();
    return;
  }

  ultimoNombre = '';
  fallosSeguidos = 0;
  await tick();
  programar();
  console.log(`[reloj] Hora UTC en el canal ${estado.canalId}, refrescando cada minuto.`);
}

/** Para el reloj sin tocar el canal ni el almacén. */
export function detenerReloj(): void {
  if (temporizador) clearTimeout(temporizador);
  temporizador = null;
}
