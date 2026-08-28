import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import type { Actividad, BaseDatos } from './tipos.js';

const VERSION = 2;

let db: BaseDatos = { version: VERSION, actividades: {} };
let escrituraPendiente: NodeJS.Timeout | null = null;
let escribiendo = false;
let vueltaAEscribir = false;

function cargar(): void {
  try {
    const bruto = fs.readFileSync(config.ficheroDatos, 'utf8');
    const parseado = JSON.parse(bruto) as BaseDatos;
    db = {
      version: VERSION,
      actividades: migrar(parseado.actividades ?? {}, parseado.version ?? VERSION),
    };
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code !== 'ENOENT') {
      // No perdemos los datos: renombramos el fichero corrupto y arrancamos limpio.
      const respaldo = `${config.ficheroDatos}.corrupto-${Date.now()}`;
      try {
        fs.renameSync(config.ficheroDatos, respaldo);
        console.error(`[almacen] Fichero de datos ilegible, movido a ${respaldo}:`, e.message);
      } catch {
        console.error('[almacen] Fichero de datos ilegible:', e.message);
      }
    }
    db = { version: VERSION, actividades: {} };
  }
}

/**
 * v1 → v2: FILL y COLA eran una sola lista con un cupo (`fillCupo`). Ahora son
 * dos listas sin límite. No hay forma de saber quién era desbordo de un puesto
 * lleno, así que todos los de `fill` se quedan como FILL y la cola nace vacía.
 */
function migrar(actividades: Record<string, Actividad>, version: number): Record<string, Actividad> {
  if (version >= VERSION) return actividades;

  for (const a of Object.values(actividades)) {
    a.fill ??= [];
    a.cola ??= [];
    delete (a as Partial<Actividad> & { fillCupo?: number }).fillCupo;
  }
  console.log(`[almacen] Datos migrados de la versión ${version} a la ${VERSION}.`);
  return actividades;
}

async function volcar(): Promise<void> {
  if (escribiendo) {
    vueltaAEscribir = true;
    return;
  }
  escribiendo = true;
  try {
    const dir = path.dirname(config.ficheroDatos);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmp = `${config.ficheroDatos}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(db, null, 2), 'utf8');
    await fs.promises.rename(tmp, config.ficheroDatos);
  } catch (err) {
    console.error('[almacen] Error guardando datos:', err);
  } finally {
    escribiendo = false;
    if (vueltaAEscribir) {
      vueltaAEscribir = false;
      void volcar();
    }
  }
}

/** Programa un guardado agrupado (evita escribir en cada clic). */
export function guardar(): void {
  if (escrituraPendiente) return;
  escrituraPendiente = setTimeout(() => {
    escrituraPendiente = null;
    void volcar();
  }, 400);
  escrituraPendiente.unref?.();
}

/** Guarda inmediatamente (apagado del proceso). */
export async function guardarYa(): Promise<void> {
  if (escrituraPendiente) {
    clearTimeout(escrituraPendiente);
    escrituraPendiente = null;
  }
  await volcar();
}

export function iniciarAlmacen(): void {
  cargar();
  const n = Object.keys(db.actividades).length;
  console.log(`[almacen] ${n} actividad(es) cargadas de ${config.ficheroDatos}`);
}

/** Busca por id de actividad o por id del mensaje/hilo asociado. */
export function obtener(clave: string): Actividad | undefined {
  const directa = db.actividades[clave];
  if (directa) return directa;
  return Object.values(db.actividades).find((a) => a.mensajeId === clave || a.hiloId === clave);
}

export function porHilo(hiloId: string): Actividad | undefined {
  return Object.values(db.actividades).find((a) => a.hiloId === hiloId);
}

export function guardarActividad(actividad: Actividad): void {
  db.actividades[actividad.id] = actividad;
  guardar();
}

export function borrarActividad(id: string): void {
  delete db.actividades[id];
  guardar();
}

export function todas(): Actividad[] {
  return Object.values(db.actividades);
}

export function abiertasDe(usuarioId: string): Actividad[] {
  return todas().filter(
    (a) => a.liderId === usuarioId && ['abierta', 'llena', 'en_curso'].includes(a.estado),
  );
}

/**
 * Elimina actividades cerradas hace más de `dias` días para que el fichero
 * no crezca sin límite.
 */
export function purgarAntiguas(dias = 14): number {
  const limite = Date.now() - dias * 24 * 60 * 60 * 1000;
  let n = 0;
  for (const a of todas()) {
    const cerrada = a.estado === 'finalizada' || a.estado === 'cancelada';
    if (cerrada && (a.cerradaTs ?? a.creadaTs) < limite) {
      delete db.actividades[a.id];
      n++;
    }
  }
  if (n > 0) guardar();
  return n;
}
