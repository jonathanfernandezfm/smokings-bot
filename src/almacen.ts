import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import type { Actividad, AvisoTemporal, BaseDatos, RelojUtc, RolBandidos } from './tipos.js';
import { migrarPersonajes } from './albion/eventos.js';

const VERSION = 6;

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
      reloj: parseado.reloj,
      bandidos: parseado.bandidos,
      avisos: parseado.avisos ?? [],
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
 *
 * v2 → v3: solo añade la clave `reloj` en la raíz. Las actividades no cambian.
 *
 * v3 → v4: igual con `bandidos` (el rol de facción del aviso de bandidos).
 *
 * v4 → v5: las actividades ganan `iniciadaTs` y `killboard`. Ambos son
 * opcionales, así que no hay nada que rellenar: una actividad vieja
 * simplemente no tiene killboard y el resumen no pinta esa sección.
 *
 * v5 → v6: aparecen los `avisos` en la raíz (mensajes que se borran solos) y
 * el killboard pasa a guardar tramos de pertenencia por miembro. A los
 * killboards viejos se les da un único tramo abierto desde el principio de la
 * sesión, que es justo como se comportaban.
 */
function migrar(actividades: Record<string, Actividad>, version: number): Record<string, Actividad> {
  if (version >= VERSION) return actividades;

  if (version < 2) {
    for (const a of Object.values(actividades)) {
      a.fill ??= [];
      a.cola ??= [];
      delete (a as Partial<Actividad> & { fillCupo?: number }).fillCupo;
    }
  }
  if (version < 6) {
    for (const a of Object.values(actividades)) {
      if (!a.killboard) continue;
      a.killboard.personajes = migrarPersonajes(a.killboard.personajes, a.iniciadaTs ?? a.creadaTs);
    }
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

/** Configuración del reloj UTC activo, si lo hay. */
export function obtenerReloj(): RelojUtc | undefined {
  return db.reloj;
}

export function guardarReloj(reloj: RelojUtc): void {
  db.reloj = reloj;
  guardar();
}

export function borrarReloj(): void {
  delete db.reloj;
  guardar();
}

/** Rol de facción al que avisa `/bandidos`, si está configurado. */
export function obtenerRolBandidos(): RolBandidos | undefined {
  return db.bandidos;
}

export function guardarRolBandidos(rol: RolBandidos): void {
  db.bandidos = rol;
  guardar();
}

export function borrarRolBandidos(): void {
  delete db.bandidos;
  guardar();
}

/** Mensajes pendientes de borrarse solos. */
export function avisosPendientes(): AvisoTemporal[] {
  return db.avisos ?? [];
}

export function guardarAviso(aviso: AvisoTemporal): void {
  db.avisos = [...(db.avisos ?? []), aviso];
  guardar();
}

export function borrarAviso(id: string): void {
  db.avisos = (db.avisos ?? []).filter((a) => a.id !== id);
  guardar();
}

export function abiertasDe(usuarioId: string): Actividad[] {
  return todas().filter(
    (a) => a.liderId === usuarioId && ['abierta', 'llena', 'en_curso'].includes(a.estado),
  );
}
