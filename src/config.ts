import 'dotenv/config';
import path from 'node:path';

function req(nombre: string): string {
  const v = process.env[nombre];
  if (!v || !v.trim()) {
    throw new Error(
      `Falta la variable de entorno obligatoria "${nombre}". Revisa tu fichero .env (usa .env.example como plantilla).`,
    );
  }
  return v.trim();
}

function opt(nombre: string, porDefecto = ''): string {
  const v = process.env[nombre];
  return v && v.trim() ? v.trim() : porDefecto;
}

function lista(nombre: string): string[] {
  return opt(nombre)
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function num(nombre: string, porDefecto: number): number {
  const v = Number(opt(nombre));
  return Number.isFinite(v) && v > 0 ? v : porDefecto;
}

/** Como `num`, pero acepta el 0 (que en varias opciones significa "desactivado"). */
function numOCero(nombre: string, porDefecto: number): number {
  const v = Number(opt(nombre));
  return Number.isFinite(v) && v >= 0 ? v : porDefecto;
}

/** Hosts de la API pública `gameinfo`, uno por servidor de juego. */
const REGIONES = {
  americas: 'https://gameinfo.albiononline.com',
  europe: 'https://gameinfo-ams.albiononline.com',
  asia: 'https://gameinfo-sgp.albiononline.com',
} as const;

export type Region = keyof typeof REGIONES;

export function hostDeRegion(r: Region): string {
  return REGIONES[r];
}

function region(nombre: string, porDefecto: Region): Region {
  const v = opt(nombre).toLowerCase();
  return v in REGIONES ? (v as Region) : porDefecto;
}

const ARCHIVADOS_VALIDOS = [60, 1440, 4320, 10080] as const;
type Archivado = (typeof ARCHIVADOS_VALIDOS)[number];

function archivado(nombre: string, porDefecto: Archivado): Archivado {
  const v = Number(opt(nombre));
  return (ARCHIVADOS_VALIDOS as readonly number[]).includes(v) ? (v as Archivado) : porDefecto;
}

function bool(nombre: string, porDefecto: boolean): boolean {
  const v = opt(nombre).toLowerCase();
  if (!v) return porDefecto;
  return ['1', 'true', 'si', 'sí', 'yes', 'y'].includes(v);
}

export const config = {
  // --- Credenciales ---
  token: req('DISCORD_TOKEN'),
  clientId: req('DISCORD_CLIENT_ID'),
  guildId: req('GUILD_ID'),

  // --- Canales ---
  /** Canal donde se publican los mensajes de actividad. */
  canalActividadesId: req('CANAL_ACTIVIDADES_ID'),
  /** Canal opcional donde se vuelca un resumen al finalizar la actividad. */
  canalHistorialId: opt('CANAL_HISTORIAL_ID'),

  // --- Roles ---
  /** Rol de la guild (@SMOKINGS). */
  rolMiembroId: req('ROL_MIEMBRO_ID'),
  /** Rol de invitados externos (@INVITADO). */
  rolInvitadoId: req('ROL_INVITADO_ID'),
  /** Roles que pueden crear actividades. Vacío = cualquiera. */
  rolesLiderIds: lista('ROLES_LIDER_IDS'),
  /** Roles que pueden administrar CUALQUIER actividad (además del líder). */
  rolesAdminIds: lista('ROLES_ADMIN_IDS'),

  // --- Ficheros ---
  ficheroTipos: path.resolve(opt('ACTIVIDADES_CONFIG_PATH', 'config/actividades.json')),
  ficheroDatos: path.resolve(opt('DATA_PATH', 'data/actividades.json')),

  // --- Comportamiento ---
  /**
   * Minutos de auto-archivado del hilo (60, 1440, 4320 o 10080). Por defecto
   * el máximo: hay actividades que se quedan abiertas una semana y su hilo no
   * debe archivarse solo mientras tanto.
   */
  autoArchivoMinutos: archivado('HILO_AUTO_ARCHIVO_MINUTOS', 10080),
  /** Segundos mínimos entre pings manuales para evitar spam. */
  cooldownPingSegundos: num('COOLDOWN_PING_SEGUNDOS', 120),
  /**
   * Borrar el mensaje de la actividad (y su hilo) al cerrarla, dejando solo el
   * resumen en el canal de historial. Necesita CANAL_HISTORIAL_ID.
   */
  borrarAlCerrar: bool('BORRAR_AL_CERRAR', true),
  /**
   * Archivar el hilo al cerrarlo, cuando no se borra la actividad. El hilo se
   * bloquea siempre; esto solo decide si además se archiva.
   */
  archivarAlCerrar: bool('ARCHIVAR_AL_CERRAR', true),
  /**
   * Horas que puede seguir en curso una actividad desde que se inicia. Al
   * cumplirse, el bot avisa en el hilo y la finaliza si nadie la mantiene.
   */
  horasMaximasActividad: num('HORAS_MAXIMAS_ACTIVIDAD', 4),
  /** Avisar por MD al usuario cuando se le asigna un hueco desde la cola. */
  avisarPorMd: bool('AVISAR_POR_MD', true),
  /** Registrar los comandos de barra automáticamente en cada arranque. */
  desplegarAlArrancar: bool('DESPLEGAR_AL_ARRANCAR', true),
  /** Publicar los pings de refuerzo en el canal (true) o dentro del hilo (false). */
  pingEnCanal: bool('PING_EN_CANAL', false),
  /** Nombre de la moneda mostrada en los splits. */
  moneda: opt('MONEDA', 'plata'),
  /** Zona horaria mostrada en los pies de mensaje. */
  zonaHoraria: opt('ZONA_HORARIA', 'UTC'),

  // --- Avisos de /bandidos ---
  bandidos: {
    /** Minutos que dura el aviso en el canal antes de borrarse solo. 0 = no se borra. */
    vidaAvisoMinutos: numOCero('BANDIDOS_VIDA_MINUTOS', 60),
  },

  // --- Killboard de Albion ---
  killboard: {
    /** Publicar kills y muertes en el hilo mientras la actividad está en curso. */
    activo: bool('KILLBOARD_ACTIVO', true),
    /** Servidor donde juega la guild: europe, americas o asia. */
    region: region('ALBION_REGION', 'europe'),
    /** Cada cuántos segundos se consulta la API de Albion. */
    intervaloSegundos: num('KILLBOARD_INTERVALO_SEGUNDOS', 60),
    /**
     * Minutos que se siguen recogiendo eventos después de cerrar la actividad.
     * La API de Albion reporta con 5-15 minutos de retraso, así que al cerrar
     * todavía faltan kills por aparecer. 0 = no recoger nada.
     */
    margenMinutos: numOCero('KILLBOARD_MARGEN_MINUTOS', 20),
  },

  // --- Colores de los embeds de estado ---
  colores: {
    abierta: parseInt(opt('COLOR_ABIERTA', '2ecc71').replace('#', ''), 16),
    llena: parseInt(opt('COLOR_LLENA', 'f1c40f').replace('#', ''), 16),
    enCurso: parseInt(opt('COLOR_EN_CURSO', '3498db').replace('#', ''), 16),
    finalizada: parseInt(opt('COLOR_FINALIZADA', '95a5a6').replace('#', ''), 16),
    cancelada: parseInt(opt('COLOR_CANCELADA', 'e74c3c').replace('#', ''), 16),
  },
} as const;

export type Config = typeof config;
