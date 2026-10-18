/** Estado del ciclo de vida de una actividad. */
export type EstadoActividad = 'abierta' | 'llena' | 'en_curso' | 'finalizada' | 'cancelada';

/** Definición de un puesto dentro de una plantilla de actividad. */
export interface DefPuesto {
  /** Identificador estable (se usa en los customId de los componentes). */
  id: string;
  /** Texto mostrado, p.ej. "DPS EJECUTOR". */
  nombre: string;
  /** Emoji mostrado delante del nombre. */
  emoji: string;
  /** Cuántas personas caben en este puesto. */
  cupo: number;
  /** Descripción corta que se ve en el desplegable del hilo. */
  descripcion?: string;
  /**
   * Sección opcional bajo la que se agrupa el puesto, p.ej. "AGREGADOS".
   * Los puestos sin grupo van en el bloque principal.
   */
  grupo?: string;
}

/** Plantilla de actividad configurable (fichero config/actividades.json). */
export interface TipoActividad {
  id: string;
  /** Nombre corto para el autocompletado del comando. */
  nombre: string;
  /** Cabecera del mensaje, p.ej. "///////////AZU/DOR PELEA///////////". */
  titulo: string;
  /** Emoji del tipo (usado en menús y en el resumen). */
  emoji?: string;
  /** Bloque de descripción bajo la cabecera. */
  descripcion?: string;
  /** Etiquetas de los campos (p.ej. "FECHA" en vez de "HORA"). */
  etiquetas?: Partial<Record<'hora' | 'lugar' | 'build' | 'montura' | 'info', string>>;
  /** Si la línea de info va después de la línea FILL (estilo GRUPALES). */
  infoAbajo?: boolean;
  /** Valores por defecto de los campos editables. */
  campos: {
    hora?: string;
    lugar?: string;
    build?: string;
    montura?: string;
    info?: string;
  };
  /** Si se debe pingear al rol @INVITADO ya en la creación. */
  pingInvitadoInicial?: boolean;
  puestos: DefPuesto[];
}

/** Puesto materializado dentro de una actividad concreta. */
export interface Puesto extends DefPuesto {
  /** IDs de usuario que ocupan el puesto (longitud <= cupo). */
  ocupantes: string[];
}

/**
 * Entrada de la cola de espera: alguien que pidió un puesto que estaba lleno.
 * Se guarda qué puesto quería para poder mostrarlo.
 */
export interface EntradaCola {
  usuarioId: string;
  puestoId: string;
  ts: number;
}

/** Un reparto de botín registrado en la actividad. */
export interface Split {
  id: string;
  /** Cantidad total repartida. */
  total: number;
  /** Nº de personas entre las que se reparte. */
  personas: number;
  /** Cantidad por persona (redondeada hacia abajo). */
  porPersona: number;
  /** Nota opcional ("kill de dos", "primer chest"...). */
  nota?: string;
  /** Quién lo registró. */
  registradoPor: string;
  /** Marca temporal en ms. */
  ts: number;
}

/** Personaje de Albion vinculado a un miembro de Discord. */
export interface PersonajeAlbion {
  /** Nombre exacto tal y como lo devuelve la API. */
  nombre: string;
  /** Id del personaje en la API de Albion. */
  albionId: string;
}

/**
 * Un kill o una muerte de la party durante la actividad. Solo guarda datos
 * que vienen tal cual del evento de la API: nada estimado ni calculado.
 */
export interface EventoKb {
  /** `EventId` de la API. Es la clave para no publicar dos veces lo mismo. */
  id: number;
  ts: number;
  /** `BattleId`: los eventos de una misma pelea lo comparten. */
  batallaId: number;
  /** Visto desde la party: matamos ('kill') o nos mataron ('muerte'). */
  tipo: 'kill' | 'muerte';
  matador: string;
  victima: string;
  guildMatador?: string;
  guildVictima?: string;
  ipMatador: number;
  ipVictima: number;
  /** Arma de la víctima, cruda: "T6_2H_DUALCROSSBOW_HELL@1". */
  armaVictima?: string;
  /** `TotalVictimKillFame` del evento. */
  fama: number;
  /** Aporte de los miembros de la party que figuran en el evento. */
  aporte: { nombre: string; dano: number; curacion: number }[];
}

/** Tramo en el que un miembro estuvo en la party. Sin `hastaTs`, sigue dentro. */
export interface Tramo {
  desdeTs: number;
  hastaTs?: number;
}

/** Ventana temporal de una sesión. Sin `hastaTs`, sigue abierta. */
export interface Ventana {
  desdeTs: number;
  hastaTs?: number;
}

/**
 * Un miembro seguido por el killboard. Se guardan los tramos porque la party
 * rota: alguien se va y otro ocupa su sitio, y lo que hace cada uno solo
 * cuenta mientras estuvo dentro.
 */
export interface MiembroSeguido {
  /**
   * `null` si el apodo no corresponde a ningún personaje. El `null` se guarda
   * a propósito para no reintentar la búsqueda en cada tick.
   */
  personaje: PersonajeAlbion | null;
  /**
   * La búsqueda falló (API caída, timeout) y no se sabe si el personaje
   * existe. Se reintenta en el siguiente tick en vez de darlo por perdido.
   */
  pendiente?: boolean;
  /** En orden cronológico. El último puede estar abierto. */
  tramos: Tramo[];
}

/** Seguimiento del killboard de una actividad en curso. */
export interface Killboard {
  /** usuarioId de Discord → miembro seguido. */
  personajes: Record<string, MiembroSeguido>;
  /** Eventos ya registrados, en orden de llegada y sin duplicados. */
  eventos: EventoKb[];
}

/** Entrada del histórico de movimientos de la actividad. */
export interface Movimiento {
  ts: number;
  texto: string;
}

/** Actividad persistida. */
export interface Actividad {
  id: string;
  tipoId: string;
  titulo: string;
  emoji: string;
  descripcion: string;
  etiquetas: Record<'hora' | 'lugar' | 'build' | 'montura' | 'info', string>;
  infoAbajo: boolean;
  guildId: string;
  canalId: string;
  mensajeId: string;
  hiloId: string;
  /** Mensaje del hilo con el panel de apuntarse. */
  mensajePanelId: string;
  liderId: string;
  estado: EstadoActividad;
  campos: {
    hora: string;
    lugar: string;
    build: string;
    montura: string;
    info: string;
  };
  puestos: Puesto[];
  /**
   * FILL: gente que juega cualquier rol. Se apunta cuando quiere, esté o no
   * llena la party, reserva una plaza genérica y el líder la coloca en un
   * puesto. La lista no tiene límite.
   */
  fill: string[];
  /**
   * COLA: gente que pidió un puesto que estaba lleno y espera a que se libere.
   * En orden de llegada, sin límite.
   */
  cola: EntradaCola[];
  splits: Split[];
  movimientos: Movimiento[];
  /** Si ya se pingeó al rol @INVITADO. */
  invitadoPingeado: boolean;
  /** Si ya se avisó al líder de que la party está llena. */
  avisoLlenaEnviado: boolean;
  /** Último ping manual (ms) para el cooldown. */
  ultimoPingTs: number;
  creadaTs: number;
  /** Momento en que se pulsó ▶️ Iniciar: principio de la ventana de sesión. */
  iniciadaTs?: number;
  /**
   * Cuándo vence la actividad: llegado este instante el bot avisa en el hilo y,
   * si nadie la mantiene abierta, la cierra. Se fija al iniciar y al mantenerla
   * abierta; sin él, cuenta desde que se creó.
   */
  vencimientoTs?: number;
  /** Aviso de cierre publicado en el hilo y hasta cuándo se espera respuesta. */
  avisoCierre?: { mensajeId: string; hastaTs: number };
  /**
   * El líder ha apagado el cierre por tiempo: el barrido no avisa ni la cierra.
   * Sin él (o a false) se cierra por tiempo como siempre.
   */
  sinCaducidad?: boolean;
  cerradaTs?: number;
  /** Kills y muertes registrados mientras la actividad estuvo en curso. */
  killboard?: Killboard;
  /** Motivo del cierre, para poder repintar el resumen más tarde. */
  motivoCierre?: string;
  /** Mensaje del resumen en el canal de historial, para reeditarlo. */
  historial?: { canalId: string; mensajeId: string };
  /**
   * Hasta cuándo se siguen recogiendo eventos que la API reporta tarde. Al
   * pasar este instante se cierra la recogida.
   */
  recogidaHastaTs?: number;
  /** Cuántos eventos han entrado ya después del cierre. */
  eventosTardios?: number;
}

/** Canal de voz que muestra la hora UTC en su nombre. */
export interface RelojUtc {
  guildId: string;
  /** Canal de voz cuyo nombre se reescribe cada minuto. */
  canalId: string;
  /** Nombre que tenía el canal antes, para devolvérselo al desactivarlo. */
  nombreOriginal: string;
  /** Quién lo activó y cuándo, para poder responder al /reloj-utc estado. */
  activadoPor: string;
  activadoTs: number;
}

/** Rol de facción al que se avisa del evento de bandidos. */
export interface RolBandidos {
  guildId: string;
  /** Rol que se menciona en el aviso de `/bandidos`. */
  rolId: string;
  /** Quién lo configuró y cuándo, para poder responder al /rol-bandidos ver. */
  definidoPor: string;
  definidoTs: number;
}

/**
 * Mensaje con fecha de caducidad: el aviso de `/bandidos` se borra solo pasado
 * un rato para no dejar pings viejos en el canal. Se persiste para que el
 * borrado sobreviva a un reinicio.
 */
export interface AvisoTemporal {
  id: string;
  canalId: string;
  mensajeId: string;
  /** Momento a partir del cual hay que borrar el mensaje. */
  borrarTs: number;
}

export interface BaseDatos {
  version: number;
  actividades: Record<string, Actividad>;
  /** Configuración del reloj UTC, si hay alguno activo. */
  reloj?: RelojUtc;
  /** Rol de facción configurado para los avisos de bandidos. */
  bandidos?: RolBandidos;
  /** Mensajes pendientes de borrarse solos (avisos de `/bandidos`). */
  avisos?: AvisoTemporal[];
}
