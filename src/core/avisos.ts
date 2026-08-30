/**
 * Mensajes que se borran solos.
 *
 * El aviso de `/bandidos` es un ping puntual: pasada la hora ya no sirve de
 * nada y solo ensucia el canal. En vez de un `setTimeout` (que se pierde al
 * reiniciar) se apunta en el almacén cuándo toca borrarlo, y un barrido
 * periódico lo hace. Así un despliegue a mitad de la hora no deja el aviso
 * huérfano.
 *
 * Un mensaje que ya no existe se descarta sin ruido: lo que queríamos era que
 * no estuviera en el canal, y no está.
 */
import type { Client } from 'discord.js';
import { avisosPendientes, borrarAviso, guardarAviso } from '../almacen.js';
import { nuevoId } from './actividad.js';
import type { AvisoTemporal } from '../tipos.js';

/** Cada cuánto se mira si hay algo que borrar. */
const CADA_MS = 60_000;

let temporizador: NodeJS.Timeout | null = null;

/** Los avisos que ya han vencido. Pura, para poder probarla. */
export function caducados(avisos: AvisoTemporal[], ahora: number): AvisoTemporal[] {
  return avisos.filter((a) => a.borrarTs <= ahora);
}

/** Apunta un mensaje para que se borre dentro de `msVida`. `msVida <= 0` no hace nada. */
export function programarBorrado(canalId: string, mensajeId: string, msVida: number): void {
  if (msVida <= 0) return;
  guardarAviso({ id: nuevoId(), canalId, mensajeId, borrarTs: Date.now() + msVida });
}

async function borrarUno(client: Client, aviso: AvisoTemporal): Promise<void> {
  try {
    const canal = await client.channels.fetch(aviso.canalId);
    if (canal?.isTextBased() && 'messages' in canal) {
      const mensaje = await canal.messages.fetch(aviso.mensajeId);
      await mensaje.delete();
    }
  } catch {
    // Mensaje o canal ya no existen, o falta permiso: en cualquier caso
    // dejamos de intentarlo, si no la entrada se queda ahí para siempre.
  }
  borrarAviso(aviso.id);
}

/** Un barrido: borra todo lo vencido. Nunca lanza. */
async function barrer(client: Client): Promise<void> {
  const vencidos = caducados(avisosPendientes(), Date.now());
  for (const aviso of vencidos) await borrarUno(client, aviso);
}

/** Arranca el barrido periódico y hace uno de entrada (recupera tras un reinicio). */
export function iniciarBarridoAvisos(client: Client): void {
  detenerBarridoAvisos();
  void barrer(client);
  temporizador = setInterval(() => void barrer(client), CADA_MS);
  temporizador.unref?.();
  console.log(
    `[avisos] Barrido cada ${CADA_MS / 1000}s. ` +
      `${avisosPendientes().length} aviso(s) pendiente(s).`,
  );
}

export function detenerBarridoAvisos(): void {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}
