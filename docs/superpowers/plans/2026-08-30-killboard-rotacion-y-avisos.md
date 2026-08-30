# Killboard con rotación, recogida tardía y avisos efímeros — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el killboard siga correctamente las rotaciones de party, recoja los kills que la API reporta tarde, presente mejor el rendimiento por miembro, y que el aviso de `/bandidos` se borre solo a la hora.

**Architecture:** La lógica pura (tramos de pertenencia, filtrado temporal, totales) vive en `src/albion/eventos.ts` y se prueba entera sin red ni Discord. Los efectos (sondeo, publicación, reedición del historial, barrido de avisos) viven en `src/core/*.ts`. El almacén persiste todo, así que un reinicio retoma tanto la ventana de recogida como los borrados pendientes.

**Tech Stack:** TypeScript ESM estricto, Node ≥20.10, discord.js v14, `node --test` con `tsx`. Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-08-30-killboard-rotacion-y-avisos-design.md`

## Global Constraints

- Todo el código, comentarios, nombres e identificadores en **castellano**, como el resto del repo. Los mensajes de Discord también.
- Ninguna dependencia nueva en `package.json`.
- Versión del almacén: `VERSION` pasa de `5` a `6` en `src/almacen.ts`. Una sola migración cubre los tres cambios de datos (tramos, avisos, campos de cierre).
- La API de Albion nunca debe tumbar nada: un fallo de red es "este tick no hay nada", jamás una excepción hacia Discord.
- `src/albion/eventos.ts` se mantiene **puro**: sin `fetch`, sin `discord.js`, sin `Date.now()` implícito en las firmas que se prueban (el instante entra siempre por parámetro).
- Regla de la casa en el render: solo se pinta lo que viene en el evento. Nada estimado, ningún precio.
- Límite de Discord: 1024 caracteres por valor de campo de embed, 4096 por descripción.
- Comprobación tras cada tarea: `npm test` y `npm run typecheck` en verde.

---

### Task 1: Aviso de `/bandidos` que se borra solo

Independiente del resto del plan. Persiste los mensajes pendientes de borrado y los barre cada minuto, de modo que un reinicio dentro de la hora sigue limpiando.

**Files:**
- Modify: `src/tipos.ts` (añadir `AvisoTemporal`, ampliar `BaseDatos`)
- Modify: `src/almacen.ts` (`VERSION` 5→6, CRUD de avisos)
- Modify: `src/config.ts` (helper `numOCero`, bloque `bandidos`)
- Create: `src/core/avisos.ts`
- Modify: `src/comandos/bandidos.ts` (programar el borrado, pie del mensaje)
- Modify: `src/index.ts` (arrancar y parar el barrido)
- Modify: `.env.example`, `README.md`
- Test: `src/pruebas/avisos.test.ts` (nuevo)

**Interfaces:**
- Consumes: nada de otras tareas.
- Produces:
  - `AvisoTemporal { id: string; canalId: string; mensajeId: string; borrarTs: number }` en `src/tipos.ts`
  - `guardarAviso(aviso: AvisoTemporal): void`, `avisosPendientes(): AvisoTemporal[]`, `borrarAviso(id: string): void` en `src/almacen.ts`
  - `caducados(avisos: AvisoTemporal[], ahora: number): AvisoTemporal[]` en `src/core/avisos.ts` (pura, exportada para poder probarla)
  - `programarBorrado(canalId: string, mensajeId: string, msVida: number): void` en `src/core/avisos.ts`
  - `iniciarBarridoAvisos(client: Client): void` / `detenerBarridoAvisos(): void` en `src/core/avisos.ts`
  - `config.bandidos.vidaAvisoMinutos: number` (0 = desactivado)

- [ ] **Step 1: Escribir la prueba que falla**

Crear `src/pruebas/avisos.test.ts`:

```ts
import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { caducados } from '../core/avisos.js';
import type { AvisoTemporal } from '../tipos.js';

const AHORA = Date.parse('2026-08-30T12:00:00.000Z');

function aviso(id: string, borrarTs: number): AvisoTemporal {
  return { id, canalId: 'c1', mensajeId: `m-${id}`, borrarTs };
}

describe('caducados', () => {
  it('devuelve solo los que ya han vencido', () => {
    const lista = [
      aviso('viejo', AHORA - 60_000),
      aviso('justo', AHORA),
      aviso('futuro', AHORA + 60_000),
    ];
    assert.deepEqual(
      caducados(lista, AHORA).map((a) => a.id),
      ['viejo', 'justo'],
    );
  });

  it('no devuelve nada cuando no hay avisos', () => {
    assert.deepEqual(caducados([], AHORA), []);
  });

  it('no devuelve nada cuando ninguno ha vencido', () => {
    assert.deepEqual(caducados([aviso('a', AHORA + 1)], AHORA), []);
  });
});
```

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `npm test`
Expected: FAIL — `Cannot find module '../core/avisos.js'`.

- [ ] **Step 3: Añadir el tipo y ampliar `BaseDatos`**

En `src/tipos.ts`, justo antes de `export interface BaseDatos`:

```ts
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
```

Y dentro de `BaseDatos`, tras `bandidos?: RolBandidos;`:

```ts
  /** Mensajes pendientes de borrarse solos (avisos de `/bandidos`). */
  avisos?: AvisoTemporal[];
```

- [ ] **Step 4: Persistencia en el almacén**

En `src/almacen.ts` cambiar `const VERSION = 5;` por `const VERSION = 6;`.

En `cargar()`, dentro del objeto `db = { … }`, añadir tras `bandidos: parseado.bandidos,`:

```ts
      avisos: parseado.avisos ?? [],
```

Ampliar el comentario de `migrar` añadiendo al final del bloque:

```
 * v5 → v6: aparecen `avisos` en la raíz (mensajes que se borran solos), los
 * tramos del killboard y los campos de cierre diferido de la actividad. Todo
 * es opcional; lo que había se completa en `migrar`.
```

Y al final del fichero, junto al resto de accesores:

```ts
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
```

Añadir `AvisoTemporal` al `import type` de la cabecera:

```ts
import type { Actividad, AvisoTemporal, BaseDatos, RelojUtc, RolBandidos } from './tipos.js';
```

- [ ] **Step 5: Configuración**

En `src/config.ts`, justo debajo de la función `num`, añadir:

```ts
/** Como `num`, pero acepta el 0 (que en varias opciones significa "desactivado"). */
function numOCero(nombre: string, porDefecto: number): number {
  const v = Number(opt(nombre));
  return Number.isFinite(v) && v >= 0 ? v : porDefecto;
}
```

Y dentro de `config`, justo antes del bloque `// --- Killboard de Albion ---`:

```ts
  // --- Avisos de /bandidos ---
  bandidos: {
    /** Minutos que dura el aviso en el canal antes de borrarse solo. 0 = no se borra. */
    vidaAvisoMinutos: numOCero('BANDIDOS_VIDA_MINUTOS', 60),
  },
```

- [ ] **Step 6: Implementar `src/core/avisos.ts`**

```ts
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
    // Mensaje o canal ya no existen, o no hay permiso: en cualquier caso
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
  const n = avisosPendientes().length;
  console.log(`[avisos] Barrido cada ${CADA_MS / 1000}s. ${n} aviso(s) pendiente(s).`);
}

export function detenerBarridoAvisos(): void {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}
```

- [ ] **Step 7: Ejecutar la prueba**

Run: `npm test`
Expected: PASS — los tres casos de `caducados` en verde y el resto sin tocar.

- [ ] **Step 8: Enganchar el comando `/bandidos`**

En `src/comandos/bandidos.ts`, añadir a los imports:

```ts
import { programarBorrado } from '../core/avisos.js';
```

Cambiar `OpcionesAviso` para llevar la caducidad y usarla en el pie. La interfaz pasa a ser:

```ts
interface OpcionesAviso {
  rolId: string;
  hora: string;
  lugar: string;
  info: string;
  autorId: string;
  /** Momento en que el aviso se borrará solo, si es que se borra. */
  caducaTs?: number;
}
```

y la última línea de `renderAvisoBandidos` pasa de una a dos partes:

```ts
  const pie = [
    `📢 Aviso de <@${o.autorId}> · <t:${Math.floor(Date.now() / 1000)}:R>`,
    o.caducaTs ? `se borra <t:${Math.floor(o.caducaTs / 1000)}:R>` : null,
  ].filter(Boolean);
  lineas.push(`-# ${pie.join(' · ')}`);
```

En `ejecutar`, antes de construir el contenido:

```ts
    const msVida = config.bandidos.vidaAvisoMinutos * 60_000;
```

pasar `caducaTs: msVida > 0 ? Date.now() + msVida : undefined` dentro de `renderAvisoBandidos({ … })`, y justo después de `ultimoAvisoTs = Date.now();`:

```ts
      programarBorrado(canal.id, mensaje.id, msVida);
```

- [ ] **Step 9: Arrancar el barrido en el bot**

En `src/index.ts`:

```ts
import { detenerBarridoAvisos, iniciarBarridoAvisos } from './core/avisos.js';
```

Dentro de `ClientReady`, tras `iniciarKillboard(listo);`:

```ts
  iniciarBarridoAvisos(listo);
```

Y en `apagar`, tras `detenerKillboard();`:

```ts
  detenerBarridoAvisos();
```

- [ ] **Step 10: Documentar la variable**

En `.env.example`, junto al bloque del killboard:

```
# Minutos que el aviso de /bandidos aguanta en el canal antes de borrarse solo.
# 0 = no se borra nunca.
BANDIDOS_VIDA_MINUTOS=60
```

En `README.md`, en la tabla de variables de entorno, una fila con el mismo texto y valor por defecto `60`. En la sección que describe `/bandidos`, añadir la frase: «El aviso se borra solo pasada una hora (`BANDIDOS_VIDA_MINUTOS`), así que el canal no se llena de pings viejos.»

- [ ] **Step 11: Comprobar todo**

Run: `npm test && npm run typecheck`
Expected: PASS en ambos.

- [ ] **Step 12: Commit**

```bash
git add src/tipos.ts src/almacen.ts src/config.ts src/core/avisos.ts src/comandos/bandidos.ts src/index.ts src/pruebas/avisos.test.ts .env.example README.md
git commit -m "feat: el aviso de /bandidos se borra solo pasada una hora"
```

---

### Task 2: Tramos de pertenencia en la lógica pura

Cambia el modelo de `Killboard.personajes` para guardar *cuándo* estuvo cada uno en la party, y hace que el filtrado y los totales respeten esos tramos. Todo es lógica pura y probable; el sondeo se adapta en la Task 3.

**Files:**
- Modify: `src/tipos.ts` (`Tramo`, `MiembroSeguido`, `Killboard.personajes`)
- Modify: `src/albion/eventos.ts`
- Modify: `src/core/renderKillboard.ts` (solo para que compile: `sinResolver` no cambia de firma, pero `camposKillboard` no toca `personajes` directamente — verificar)
- Test: `src/pruebas/killboard.test.ts`

**Interfaces:**
- Consumes: nada de la Task 1.
- Produces (en `src/albion/eventos.ts`, consumidos por las Tasks 3 y 4):
  - `interface Ventana { desdeTs: number; hastaTs?: number }` (exportada desde `src/tipos.ts`)
  - `nombresEnParty(kb: Killboard, ts: number): Set<string>`
  - `estabaEnParty(kb: Killboard, nombre: string, ts: number): boolean`
  - `aEvento(crudo: EventoCrudo, kb: Killboard): EventoKb` — **cambia de firma**: ya no recibe un `Set<string>`, sino el killboard, porque necesita el instante del evento para decidir quién estaba.
  - `eventosNuevos(crudos: EventoCrudo[], kb: Killboard, ventana: Ventana): EventoKb[]` — **cambia de firma**: `desdeTs: number` pasa a ser `ventana`.
  - `abrirTramo(kb: Killboard, usuarioId: string, ts: number): void`
  - `cerrarTramo(kb: Killboard, usuarioId: string, ts: number): void`
  - `tieneTramoAbierto(kb: Killboard, usuarioId: string): boolean`
  - `migrarPersonajes(personajes: unknown, desdeTs: number): Killboard['personajes']`
  - `nombresDeLaParty` **desaparece**; sus usos pasan a `nombresEnParty`.

- [ ] **Step 1: Escribir las pruebas que fallan**

En `src/pruebas/killboard.test.ts`, sustituir el helper `killboardConParty` por una versión con tramos y añadir el bloque de pruebas nuevo. Primero el helper (reemplaza el actual):

```ts
/** Killboard con toda la PARTY dentro desde el inicio de la sesión. */
function killboardConParty(sinNombre: string[] = []): Killboard {
  const kb = killboardVacio();
  PARTY.forEach((nombre, i) => {
    kb.personajes[`u${i}`] = {
      personaje: { nombre, albionId: `id-${nombre}` },
      tramos: [{ desdeTs: INICIO_SESION }],
    };
  });
  sinNombre.forEach((usuarioId) => {
    kb.personajes[usuarioId] = { personaje: null, tramos: [{ desdeTs: INICIO_SESION }] };
  });
  return kb;
}

/** Ventana abierta desde el inicio de la sesión, que es el caso normal. */
const SESION: Ventana = { desdeTs: INICIO_SESION };
```

Sustituir en todo el fichero las llamadas `eventosNuevos(x, kb, INICIO_SESION)` por `eventosNuevos(x, kb, SESION)`, y `eventosNuevos([MUERTE_ANTIGUA], conMuerte, 0)` por `eventosNuevos([MUERTE_ANTIGUA], conMuerte, { desdeTs: 0 })`. Sustituir `aEvento(X, nuestros)` por `aEvento(X, kb)` usando `const kb = killboardConParty();` en cada `describe` que lo necesite, y borrar las líneas `const nuestros = nombresDeLaParty(killboardConParty());`.

Ajustar el import de la cabecera:

```ts
import {
  aEvento,
  abrirTramo,
  cerrarTramo,
  estabaEnParty,
  eventosNuevos,
  killboardVacio,
  migrarPersonajes,
  nombresEnParty,
  resumenKillboard,
  sinResolver,
} from '../albion/eventos.js';
import type { Actividad, Killboard, Ventana } from '../tipos.js';
```

Y añadir al final del fichero el bloque nuevo:

```ts
describe('tramos de pertenencia', () => {
  const T = (iso: string) => Date.parse(iso);
  const SALIDA = T('2026-08-28T21:48:00.000Z'); // entre KILL_GROG (21:44) y KILL_AWAY (21:51)

  /** Poakk se va a las 21:48; Mariinho no estaba y entra a las 21:48. */
  function conRotacion(): Killboard {
    const kb = killboardConParty();
    cerrarTramo(kb, 'u0', SALIDA); // u0 = Poakk
    kb.personajes.u4!.tramos = [{ desdeTs: SALIDA }]; // u4 = Mariinho, entra tarde
    return kb;
  }

  it('estabaEnParty respeta el principio y el final del tramo', () => {
    const kb = conRotacion();
    assert.equal(estabaEnParty(kb, 'Poakk', T('2026-08-28T21:44:45.000Z')), true);
    assert.equal(estabaEnParty(kb, 'Poakk', T('2026-08-28T21:51:49.000Z')), false);
    assert.equal(estabaEnParty(kb, 'Mariinho', T('2026-08-28T21:44:45.000Z')), false);
    assert.equal(estabaEnParty(kb, 'Mariinho', T('2026-08-28T21:51:49.000Z')), true);
  });

  it('no cuenta el kill de quien ya se había ido', () => {
    const kb = conRotacion();
    // KILL_AWAY (21:51) lo hace Poakk, que salió a las 21:48, y no participa
    // nadie más de la party: no es un evento de esta party.
    const nuevos = eventosNuevos([KILL_AWAY], kb, SESION);
    assert.equal(nuevos.length, 0);
  });

  it('sí cuenta el kill anterior a la salida', () => {
    const kb = conRotacion();
    const nuevos = eventosNuevos([KILL_GROG], kb, SESION);
    assert.equal(nuevos.length, 1);
  });

  it('cuenta el evento en el que participa quien acaba de entrar', () => {
    const kb = conRotacion();
    // KILL_MBESSA (21:51:55) lo mata Poakk (fuera), pero participan Bambinha,
    // GuincheKing y SrKatangaa, que siguen dentro.
    const nuevos = eventosNuevos([KILL_MBESSA], kb, SESION);
    assert.equal(nuevos.length, 1);
    assert.ok(!nuevos[0]!.aporte.some((a) => a.nombre === 'Poakk'));
  });

  it('excluye del aporte a quien no estaba en ese instante', () => {
    const kb = conRotacion();
    const e = aEvento(KILL_GROG, kb); // 21:44, Mariinho aún no había entrado
    assert.ok(!e.aporte.some((a) => a.nombre === 'Mariinho'));
    assert.ok(e.aporte.some((a) => a.nombre === 'Poakk'));
  });

  it('no atribuye a un miembro los kills de fuera de su tramo', () => {
    const kb = conRotacion();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, SESION);
    const r = resumenKillboard(kb);
    assert.equal(r.miembros.find((m) => m.nombre === 'Poakk')?.kills, 1);
    assert.equal(r.kills, 2);
  });

  it('la ventana descarta lo posterior al cierre', () => {
    const kb = killboardConParty();
    const ventana: Ventana = { desdeTs: INICIO_SESION, hastaTs: SALIDA };
    const nuevos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, ventana);
    assert.deepEqual(
      nuevos.map((e) => e.id),
      [KILL_GROG.EventId],
    );
  });

  it('abrirTramo no duplica el tramo de quien ya está dentro', () => {
    const kb = killboardConParty();
    abrirTramo(kb, 'u0', SALIDA);
    assert.equal(kb.personajes.u0?.tramos.length, 1);
  });

  it('abrirTramo reabre uno nuevo a quien había salido', () => {
    const kb = killboardConParty();
    cerrarTramo(kb, 'u0', SALIDA);
    abrirTramo(kb, 'u0', SALIDA + 1000);
    assert.equal(kb.personajes.u0?.tramos.length, 2);
    assert.equal(estabaEnParty(kb, 'Poakk', SALIDA + 500), false);
    assert.equal(estabaEnParty(kb, 'Poakk', SALIDA + 2000), true);
  });

  it('cerrarTramo no hace nada si no había tramo abierto', () => {
    const kb = killboardConParty();
    cerrarTramo(kb, 'u0', SALIDA);
    cerrarTramo(kb, 'u0', SALIDA + 1000);
    assert.equal(kb.personajes.u0?.tramos[0]?.hastaTs, SALIDA);
  });

  it('nombresEnParty devuelve los de ese instante en minúsculas', () => {
    const kb = conRotacion();
    assert.deepEqual(
      [...nombresEnParty(kb, T('2026-08-28T21:44:45.000Z'))].sort(),
      ['bambinha', 'guincheking', 'poakk', 'srkatangaa'],
    );
  });
});

describe('migrarPersonajes', () => {
  it('envuelve el formato viejo en un tramo abierto desde el inicio', () => {
    const viejo = { u0: { nombre: 'Poakk', albionId: 'id-Poakk' }, u1: null };
    const migrado = migrarPersonajes(viejo, INICIO_SESION);
    assert.deepEqual(migrado.u0, {
      personaje: { nombre: 'Poakk', albionId: 'id-Poakk' },
      tramos: [{ desdeTs: INICIO_SESION }],
    });
    assert.deepEqual(migrado.u1, { personaje: null, tramos: [{ desdeTs: INICIO_SESION }] });
  });

  it('deja intacto lo que ya está en el formato nuevo', () => {
    const nuevo = { u0: { personaje: null, tramos: [{ desdeTs: 1, hastaTs: 2 }] } };
    assert.deepEqual(migrarPersonajes(nuevo, INICIO_SESION), nuevo);
  });

  it('aguanta un valor que no es un objeto', () => {
    assert.deepEqual(migrarPersonajes(undefined, INICIO_SESION), {});
    assert.deepEqual(migrarPersonajes(null, INICIO_SESION), {});
  });
});
```

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `npm test`
Expected: FAIL — no existen `abrirTramo`, `cerrarTramo`, `estabaEnParty`, `nombresEnParty`, `migrarPersonajes`, ni el tipo `Ventana`.

- [ ] **Step 3: Cambiar los tipos**

En `src/tipos.ts`, sustituir el bloque de `Killboard` por:

```ts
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
 * rota: alguien se va y otro ocupa su sitio, y los kills de cada uno solo
 * cuentan mientras estuvo dentro.
 */
export interface MiembroSeguido {
  /** `null` si el apodo no corresponde a ningún personaje. Se guarda a
   *  propósito para no repetir la búsqueda en cada tick. */
  personaje: PersonajeAlbion | null;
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
```

- [ ] **Step 4: Reescribir la lógica pura**

En `src/albion/eventos.ts`, sustituir `nombresDeLaParty` por el bloque de tramos y adaptar `aEvento`, `eventosNuevos` y `resumenKillboard`.

Cambiar el `import type` de la cabecera:

```ts
import type { EventoKb, Killboard, MiembroSeguido, PersonajeAlbion, Tramo, Ventana } from '../tipos.js';
```

Sustituir `nombresDeLaParty` por:

```ts
/** ¿Cubre alguno de los tramos este instante? */
function dentroDeTramos(tramos: Tramo[], ts: number): boolean {
  return tramos.some((t) => ts >= t.desdeTs && (t.hastaTs === undefined || ts < t.hastaTs));
}

/** Nombres (en minúsculas) de quien estaba en la party en ese instante. */
export function nombresEnParty(kb: Killboard, ts: number): Set<string> {
  const nombres = new Set<string>();
  for (const m of Object.values(kb.personajes)) {
    if (m.personaje && dentroDeTramos(m.tramos, ts)) nombres.add(m.personaje.nombre.toLowerCase());
  }
  return nombres;
}

/** ¿Estaba este personaje en la party en ese instante? */
export function estabaEnParty(kb: Killboard, nombre: string, ts: number): boolean {
  return nombresEnParty(kb, ts).has(nombre.toLowerCase());
}

/** Marca que el usuario entra en la party. Si ya estaba dentro, no hace nada. */
export function abrirTramo(kb: Killboard, usuarioId: string, ts: number): void {
  const m = kb.personajes[usuarioId];
  if (!m) return;
  if (tieneTramoAbierto(kb, usuarioId)) return;
  m.tramos.push({ desdeTs: ts });
}

/** Marca que el usuario sale de la party. Si no estaba dentro, no hace nada. */
export function cerrarTramo(kb: Killboard, usuarioId: string, ts: number): void {
  const abierto = kb.personajes[usuarioId]?.tramos.find((t) => t.hastaTs === undefined);
  if (abierto) abierto.hastaTs = ts;
}

export function tieneTramoAbierto(kb: Killboard, usuarioId: string): boolean {
  return kb.personajes[usuarioId]?.tramos.some((t) => t.hastaTs === undefined) ?? false;
}

/**
 * v5 → v6: `personajes` era `usuarioId → PersonajeAlbion | null`. Ahora cada
 * uno lleva sus tramos; a los de antes se les da un único tramo abierto desde
 * el principio de la sesión, que es justo como se comportaban.
 */
export function migrarPersonajes(personajes: unknown, desdeTs: number): Killboard['personajes'] {
  if (!personajes || typeof personajes !== 'object') return {};
  const salida: Killboard['personajes'] = {};
  for (const [usuarioId, valor] of Object.entries(personajes as Record<string, unknown>)) {
    if (valor && typeof valor === 'object' && 'tramos' in valor) {
      salida[usuarioId] = valor as MiembroSeguido;
      continue;
    }
    salida[usuarioId] = {
      personaje: (valor as PersonajeAlbion | null) ?? null,
      tramos: [{ desdeTs }],
    };
  }
  return salida;
}
```

`aEvento` pasa a mirar el killboard en el instante del evento:

```ts
/**
 * Un evento crudo pasado al formato que guardamos. `tipo` se mira desde la
 * party: si la víctima es de los nuestros es una muerte, si no, un kill. Quién
 * es "de los nuestros" se decide **en el instante del evento**, no ahora.
 */
export function aEvento(crudo: EventoCrudo, kb: Killboard): EventoKb {
  const ts = Date.parse(crudo.TimeStamp);
  const nuestros = nombresEnParty(kb, ts);
  const esNuestraVictima = nuestros.has(crudo.Victim.Name.toLowerCase());
  const aporte = (crudo.Participants ?? [])
    .filter((p) => nuestros.has(p.Name.toLowerCase()))
    .map((p) => ({
      nombre: p.Name,
      dano: Math.round(p.DamageDone ?? 0),
      curacion: Math.round(p.SupportHealingDone ?? 0),
    }))
    .sort((a, b) => b.dano - a.dano || b.curacion - a.curacion);

  return {
    id: crudo.EventId,
    ts,
    batallaId: crudo.BattleId,
    tipo: esNuestraVictima ? 'muerte' : 'kill',
    matador: crudo.Killer.Name,
    victima: crudo.Victim.Name,
    guildMatador: crudo.Killer.GuildName ?? undefined,
    guildVictima: crudo.Victim.GuildName ?? undefined,
    ipMatador: Math.round(crudo.Killer.AverageItemPower),
    ipVictima: Math.round(crudo.Victim.AverageItemPower),
    armaVictima: crudo.Victim.Equipment?.MainHand?.Type ?? undefined,
    fama: crudo.TotalVictimKillFame,
    aporte,
  };
}
```

`eventosNuevos` filtra por ventana **y** por pertenencia:

```ts
/** ¿Aparece en el evento alguien que estuviera en la party en ese momento? */
function esDeLaParty(crudo: EventoCrudo, kb: Killboard, ts: number): boolean {
  const nuestros = nombresEnParty(kb, ts);
  if (nuestros.size === 0) return false;
  const implicados = [crudo.Killer, crudo.Victim, ...(crudo.Participants ?? [])];
  return implicados.some((j) => nuestros.has(j.Name.toLowerCase()));
}

/**
 * De todo lo que ha devuelto la API, lo que hay que registrar: dentro de la
 * ventana de la sesión, con alguien de la party dentro en ese instante, sin
 * repetir lo que ya teníamos y sin repetirse entre sí (un mismo kill llega por
 * el feed de cada miembro que participó). En orden cronológico, que es como se
 * publica.
 */
export function eventosNuevos(crudos: EventoCrudo[], kb: Killboard, ventana: Ventana): EventoKb[] {
  const vistos = new Set(kb.eventos.map((e) => e.id));
  const nuevos: EventoKb[] = [];

  for (const crudo of crudos) {
    if (vistos.has(crudo.EventId)) continue;
    const ts = Date.parse(crudo.TimeStamp);
    if (!Number.isFinite(ts)) continue;
    if (ts < ventana.desdeTs) continue;
    if (ventana.hastaTs !== undefined && ts > ventana.hastaTs) continue;
    if (!esDeLaParty(crudo, kb, ts)) continue;
    vistos.add(crudo.EventId);
    nuevos.push(aEvento(crudo, kb));
  }

  return nuevos.sort((a, b) => a.ts - b.ts);
}
```

En `resumenKillboard`, sustituir el uso de `nombresDeLaParty(kb)` por la comprobación por evento. La cabecera de la función queda:

```ts
  // Todos los resueltos salen en la tabla, aunque no hicieran nada.
  for (const m of Object.values(kb.personajes)) if (m.personaje) fila(m.personaje.nombre);
```

y el bucle de eventos:

```ts
  for (const e of kb.eventos) {
    if (e.tipo === 'kill') {
      kills++;
      famaGanada += e.fama;
      if (estabaEnParty(kb, e.matador, e.ts)) fila(e.matador).kills++;
    } else {
      muertes++;
      famaPerdida += e.fama;
      if (estabaEnParty(kb, e.victima, e.ts)) fila(e.victima).muertes++;
    }
    for (const a of e.aporte) {
      const f = fila(a.nombre);
      f.dano += a.dano;
      f.curacion += a.curacion;
    }
  }
```

Y `sinResolver` pasa a mirar dentro del miembro:

```ts
/** Ids de Discord de la party cuyo personaje no se pudo resolver. */
export function sinResolver(kb: Killboard): string[] {
  return Object.entries(kb.personajes)
    .filter(([, m]) => m.personaje === null)
    .map(([usuarioId]) => usuarioId);
}
```

- [ ] **Step 5: Enganchar la migración en el almacén**

En `src/almacen.ts`, añadir el import:

```ts
import { migrarPersonajes } from './albion/eventos.js';
```

y dentro de `migrar`, antes del `console.log`:

```ts
  if (version < 6) {
    for (const a of Object.values(actividades)) {
      if (!a.killboard) continue;
      a.killboard.personajes = migrarPersonajes(
        a.killboard.personajes,
        a.iniciadaTs ?? a.creadaTs,
      );
    }
  }
```

- [ ] **Step 6: Ejecutar y ver que pasa**

Run: `npm test`
Expected: PASS. Si `npm run typecheck` señala usos de `nombresDeLaParty` en `src/core/killboard.ts`, se arreglan en la Task 3; para cerrar esta tarea basta con que las pruebas de `albion/eventos.ts` pasen. Si el typecheck falla **solo** por eso, seguir a la Task 3 antes de commitear.

- [ ] **Step 7: Commit**

```bash
git add src/tipos.ts src/albion/eventos.ts src/almacen.ts src/pruebas/killboard.test.ts
git commit -m "feat: el killboard guarda tramos de pertenencia de cada miembro"
```

---

### Task 3: Sincronizar el roster en cada tick

Hace que el sondeo abra y cierre tramos según quién ocupa puesto en cada momento, y que se siga sondeando a quien ya se fue (sus kills llegan 6 minutos tarde).

**Files:**
- Modify: `src/core/killboard.ts`
- Test: cubierto por las pruebas puras de la Task 2; aquí no se añaden pruebas nuevas (el módulo hace red y Discord, y el repo no lo prueba).

**Interfaces:**
- Consumes: `abrirTramo`, `cerrarTramo`, `tieneTramoAbierto`, `eventosNuevos`, `sinResolver` de `src/albion/eventos.ts` (Task 2); `Ventana` de `src/tipos.ts`.
- Produces: `sincronizarRoster(clienteDiscord: Client, a: Actividad, ahora: number, api?: ClienteAlbion): Promise<string[]>` — devuelve los usuarioId que **acaban de** empezar a seguirse, para poder avisarlo en el hilo. Sustituye a `resolverPersonajes`.

- [ ] **Step 1: Reemplazar `resolverPersonajes` por `sincronizarRoster`**

En `src/core/killboard.ts`, sustituir la función `resolverPersonajes` entera por:

```ts
/**
 * Pone el roster al día con quién ocupa puesto ahora mismo: abre tramo a los
 * que han entrado (resolviéndolos contra la API la primera vez) y lo cierra a
 * los que se han ido. Devuelve a quién se ha empezado a seguir en esta pasada.
 *
 * Se guarda `null` para quien no se pueda resolver, y así no se repite la
 * búsqueda en cada tick.
 */
export async function sincronizarRoster(
  clienteDiscord: Client,
  a: Actividad,
  ahora: number,
  api: ClienteAlbion = clienteAlbion,
): Promise<string[]> {
  const kb = (a.killboard ??= killboardVacio());
  const dentro = new Set(titulares(a));
  const nuevos: string[] = [];

  // Los que se han ido: se les cierra el tramo, pero se les sigue sondeando
  // mientras dure la actividad porque sus kills llegan con retraso.
  for (const usuarioId of Object.keys(kb.personajes)) {
    if (!dentro.has(usuarioId)) cerrarTramo(kb, usuarioId, ahora);
  }

  const porResolver = [...dentro].filter((u) => !(u in kb.personajes));
  if (porResolver.length > 0) {
    const guild = await clienteDiscord.guilds.fetch(a.guildId).catch(() => null);
    for (const usuarioId of porResolver) {
      const miembro = guild ? await guild.members.fetch(usuarioId).catch(() => null) : null;
      const candidato = miembro ? nombreAlbion(miembro.displayName) : null;
      const personaje = candidato ? await api.buscarJugador(candidato) : null;
      kb.personajes[usuarioId] = { personaje, tramos: [] };
      if (personaje) nuevos.push(usuarioId);
    }
  }

  // Los que están dentro y no tenían tramo abierto: entran ahora.
  for (const usuarioId of dentro) abrirTramo(kb, usuarioId, ahora);

  guardarActividad(a);
  return nuevos;
}
```

Actualizar los imports de la cabecera del fichero:

```ts
import {
  abrirTramo,
  cerrarTramo,
  eventosNuevos,
  killboardVacio,
  sinResolver,
} from '../albion/eventos.js';
```

y añadir `Ventana` al import de tipos:

```ts
import type { Actividad, Ventana } from '../tipos.js';
```

- [ ] **Step 2: Adaptar `comenzarSeguimiento`**

Sustituir el cuerpo por:

```ts
export async function comenzarSeguimiento(clienteDiscord: Client, a: Actividad): Promise<void> {
  if (!config.killboard.activo) return;
  a.iniciadaTs = Date.now();
  a.killboard = killboardVacio();
  guardarActividad(a);

  // Los titulares del arranque cuentan desde el principio de la sesión, no
  // desde el instante exacto en que termina de resolverse la API.
  await sincronizarRoster(clienteDiscord, a, a.iniciadaTs);

  const kb = a.killboard;
  const seguidos = Object.values(kb.personajes).filter((m) => m.personaje !== null).length;
  const perdidos = sinResolver(kb);

  const lineas = [
    `📡 **Killboard activo** — siguiendo a **${seguidos}** personaje(s) en Albion.`,
    '-# Cada kill y cada muerte de la party se publica aquí hasta que finalice la actividad.',
    '-# Si alguien entra o sale a mitad, se ajusta solo: solo cuenta lo que pasa mientras está dentro.',
  ];
  if (perdidos.length > 0) {
    lineas.push(
      `-# ⚠️ Sin resolver: ${perdidos.map((u) => `<@${u}>`).join(' ')} — su apodo de Discord ` +
        'no coincide con ningún personaje, así que no se les seguirá.',
    );
  }

  await enviarAlHilo(clienteDiscord, a, {
    content: lineas.join('\n'),
    allowedMentions: SIN_PING,
  });
}
```

- [ ] **Step 3: Adaptar `sondearActividad`**

Sustituir la función entera por:

```ts
/** Un sondeo de una actividad en curso: busca eventos nuevos y los publica. */
async function sondearActividad(clienteDiscord: Client, a: Actividad): Promise<void> {
  const ahora = Date.now();
  const reciénSeguidos = await sincronizarRoster(clienteDiscord, a, ahora);

  const kb = a.killboard;
  if (!kb) return;

  if (reciénSeguidos.length > 0) {
    const nombres = reciénSeguidos
      .map((u) => kb.personajes[u]?.personaje?.nombre)
      .filter(Boolean)
      .map((n) => `**${n}**`)
      .join(', ');
    await enviarAlHilo(clienteDiscord, a, {
      content: `-# 📡 Ahora sigo también a ${nombres}.`,
      allowedMentions: SIN_PING,
    });
  }

  const nuevos = await recogerEventos(a, { desdeTs: a.iniciadaTs ?? a.creadaTs });
  for (const evento of nuevos) {
    await enviarAlHilo(clienteDiscord, a, {
      embeds: [embedEvento(evento)],
      allowedMentions: SIN_PING,
    });
  }
}

/**
 * Sondea a todos los personajes seguidos y guarda lo que sea nuevo dentro de
 * la ventana. Devuelve lo que se ha añadido, en orden cronológico.
 *
 * Se sondea también a quien ya salió de la party: con el retraso de la API sus
 * kills de cuando estaba dentro llegan bastante después.
 */
async function recogerEventos(a: Actividad, ventana: Ventana): Promise<EventoKb[]> {
  const kb = a.killboard;
  if (!kb) return [];

  const personajes = Object.values(kb.personajes)
    .map((m) => m.personaje)
    .filter((p): p is NonNullable<typeof p> => p !== null);
  if (personajes.length === 0) return [];

  const lotes = await Promise.all(personajes.map((p) => clienteAlbion.eventosDe(p.albionId)));
  const nuevos = eventosNuevos(lotes.flat(), kb, ventana);
  if (nuevos.length === 0) return [];

  kb.eventos.push(...nuevos);
  guardarActividad(a);
  return nuevos;
}
```

Añadir `EventoKb` al import de tipos:

```ts
import type { Actividad, EventoKb, Ventana } from '../tipos.js';
```

- [ ] **Step 4: Comprobar**

Run: `npm test && npm run typecheck`
Expected: PASS en ambos. `nombresDeLaParty` ya no debe aparecer en ningún sitio:

Run: `grep -rn "nombresDeLaParty\|resolverPersonajes" src`
Expected: sin resultados.

- [ ] **Step 5: Commit**

```bash
git add src/core/killboard.ts
git commit -m "feat: el killboard sigue las rotaciones de party durante la actividad"
```

---

### Task 4: Ventana de recogida tras cerrar

La actividad sobrevive al cierre `KILLBOARD_MARGEN_MINUTOS` para recoger los kills que la API reporta tarde, y el resumen del historial se reedita en su sitio.

**Files:**
- Modify: `src/tipos.ts` (`Actividad.historial`, `recogidaHastaTs`, `motivoCierre`)
- Modify: `src/config.ts` (`killboard.margenMinutos`)
- Modify: `src/core/publicar.ts` (`publicarEnHistorial` devuelve el mensaje, `cerrarActividad` no borra si hay recogida, nueva `reeditarResumenHistorial`)
- Modify: `src/core/killboard.ts` (el tick procesa también las actividades en recogida)
- Modify: `src/core/renderKillboard.ts` (nota de eventos tardíos)
- Modify: `.env.example`, `README.md`

**Interfaces:**
- Consumes: `recogerEventos(a, ventana)` de la Task 3; `Ventana` de la Task 2.
- Produces:
  - `Actividad.historial?: { canalId: string; mensajeId: string }`
  - `Actividad.recogidaHastaTs?: number`
  - `Actividad.motivoCierre?: string`
  - `Actividad.eventosTardios?: number`
  - `reeditarResumenHistorial(client: Client, a: Actividad): Promise<void>` en `src/core/publicar.ts`
  - `config.killboard.margenMinutos: number`

- [ ] **Step 1: Campos nuevos en `Actividad`**

En `src/tipos.ts`, dentro de `Actividad`, tras `killboard?: Killboard;`:

```ts
  /** Motivo del cierre, para poder repintar el resumen más tarde. */
  motivoCierre?: string;
  /** Mensaje del resumen en el canal de historial, para reeditarlo. */
  historial?: { canalId: string; mensajeId: string };
  /**
   * Hasta cuándo se siguen recogiendo eventos que la API reporta tarde. La
   * actividad se borra del almacén al pasar este instante.
   */
  recogidaHastaTs?: number;
  /** Cuántos eventos han entrado ya después del cierre. */
  eventosTardios?: number;
```

- [ ] **Step 2: Configuración**

En `src/config.ts`, dentro del bloque `killboard`, tras `intervaloSegundos`:

```ts
    /**
     * Minutos que se siguen recogiendo eventos después de cerrar la actividad.
     * La API de Albion reporta con 5-15 minutos de retraso, así que al cerrar
     * todavía faltan kills por aparecer. 0 = no recoger nada.
     */
    margenMinutos: numOCero('KILLBOARD_MARGEN_MINUTOS', 20),
```

- [ ] **Step 3: Que `publicarEnHistorial` devuelva el mensaje**

En `src/core/publicar.ts`, sustituir la función por:

```ts
/**
 * Publica el resumen en el canal de historial. Devuelve el mensaje publicado:
 * es la copia que sobrevive al borrado, así que sin ella no borramos nada, y
 * además hay que poder reeditarla si llegan eventos tardíos.
 */
async function publicarEnHistorial(
  client: Client,
  a: Actividad,
  motivo: string | undefined,
  conEnlace: boolean,
): Promise<Message | null> {
  if (!config.canalHistorialId) return null;
  try {
    const canal = await client.channels.fetch(config.canalHistorialId);
    if (!canal?.isTextBased() || !('send' in canal)) return null;
    return await canal.send({
      embeds: [embedResumen(a, motivo, conEnlace)],
      allowedMentions: SIN_PING,
    });
  } catch (err) {
    console.error('[publicar] No he podido escribir en el canal de historial:', err);
    return null;
  }
}

/**
 * Repinta el resumen que ya está en el historial. Se usa cuando llegan kills
 * tardíos: el resumen publicado al cerrar se queda corto y hay que ponerlo al
 * día en su sitio, no publicar otro.
 */
export async function reeditarResumenHistorial(client: Client, a: Actividad): Promise<void> {
  if (!a.historial) return;
  try {
    const canal = await client.channels.fetch(a.historial.canalId);
    if (!canal?.isTextBased() || !('messages' in canal)) return;
    const mensaje = await canal.messages.fetch(a.historial.mensajeId);
    await mensaje.edit({
      embeds: [embedResumen(a, a.motivoCierre, false)],
      allowedMentions: SIN_PING,
    });
  } catch (err) {
    if (esErrorDeRecursoBorrado(err)) return;
    console.error('[publicar] No he podido actualizar el resumen del historial:', err);
  }
}
```

- [ ] **Step 4: `cerrarActividad` retrasa el borrado**

En la misma `src/core/publicar.ts`, sustituir el principio de `cerrarActividad` desde la firma hasta la línea `const mensaje = await obtenerMensajePrincipal(client, a);` **exclusive** (el aviso de `console.warn` se conserva tal cual, va al final del bloque nuevo) por:

```ts
export async function cerrarActividad(
  client: Client,
  a: Actividad,
  estado: 'finalizada' | 'cancelada',
  motivo?: string,
): Promise<void> {
  a.estado = estado;
  a.cerradaTs = Date.now();
  a.motivoCierre = motivo;
  guardarActividad(a);

  const quiereBorrar = config.borrarAlCerrar;
  const mensajeHistorial = await publicarEnHistorial(client, a, motivo, !quiereBorrar);
  const enHistorial = mensajeHistorial !== null;
  if (mensajeHistorial) {
    a.historial = {
      canalId: mensajeHistorial.channelId,
      mensajeId: mensajeHistorial.id,
    };
    guardarActividad(a);
  }

  if (quiereBorrar && !enHistorial) {
    console.warn(
      `[publicar] Actividad ${a.id}: no he podido dejar el resumen en el historial ` +
        '(¿falta CANAL_HISTORIAL_ID?), así que no borro el mensaje.',
    );
  }
```

y sustituir el bloque del borrado (`if (quiereBorrar && enHistorial) { … }`) por:

```ts
  if (quiereBorrar && enHistorial) {
    // Borrar el mensaje se lleva por delante su hilo: no hace falta cerrarlo
    // ni limpiar el panel.
    const borrado = mensaje ? await mensaje.delete().then(() => true, () => false) : false;
    // Si el mensaje ya no estaba o no he podido borrarlo, el hilo puede seguir
    // vivo sin actividad detrás: lo cierro a mano.
    if (!borrado) {
      const huerfano = await obtenerHilo(client, a).catch(() => null);
      if (huerfano) await cerrarHilo(huerfano, `Actividad ${estado}`);
    }
    if (!abrirRecogida(a)) borrarActividad(a.id);
    return;
  }

  // Sin borrado, la actividad se queda en el almacén igual que hasta ahora;
  // aun así abrimos la recogida para que el resumen del historial se ponga al
  // día si llegan kills tardíos.
  abrirRecogida(a);
```

y añadir, justo antes de `cerrarActividad`:

```ts
/**
 * Deja la actividad en "recogida": el killboard la seguirá sondeando un rato
 * para pillar los kills que la API reporta con retraso, y luego la borrará.
 * Devuelve si se ha abierto. No tiene sentido en una actividad cancelada, ni
 * sin killboard, ni sin un resumen en el historial que reeditar.
 */
function abrirRecogida(a: Actividad): boolean {
  const margen = config.killboard.margenMinutos * 60_000;
  const siguio = Object.keys(a.killboard?.personajes ?? {}).length > 0;
  if (a.estado !== 'finalizada' || margen <= 0 || !siguio || !a.historial) return false;
  a.recogidaHastaTs = (a.cerradaTs ?? Date.now()) + margen;
  guardarActividad(a);
  return true;
}
```

- [ ] **Step 5: El tick del killboard procesa la recogida**

En `src/core/killboard.ts`, añadir el import:

```ts
import { enviarAlHilo, reeditarResumenHistorial } from './publicar.js';
```

y `borrarActividad` al import del almacén:

```ts
import { borrarActividad, guardarActividad, todas } from '../almacen.js';
```

Añadir la función nueva justo después de `sondearActividad`:

```ts
/**
 * Sondeo de una actividad ya cerrada: la API de Albion reporta con varios
 * minutos de retraso, así que al cerrar todavía faltaban kills por aparecer.
 * Se recogen los que caen dentro de la ventana de la sesión y se repinta el
 * resumen del historial. No se publica nada en el hilo: ya no existe.
 */
async function recogerTardios(clienteDiscord: Client, a: Actividad): Promise<void> {
  const ventana: Ventana = {
    desdeTs: a.iniciadaTs ?? a.creadaTs,
    hastaTs: a.cerradaTs,
  };
  const nuevos = await recogerEventos(a, ventana);

  if (nuevos.length > 0) {
    a.eventosTardios = (a.eventosTardios ?? 0) + nuevos.length;
    guardarActividad(a);
    await reeditarResumenHistorial(clienteDiscord, a);
    console.log(`[killboard] ${nuevos.length} evento(s) tardío(s) en la actividad ${a.id}.`);
  }

  if (Date.now() >= (a.recogidaHastaTs ?? 0)) {
    delete a.recogidaHastaTs;
    // Se borra solo si al cerrar se borró su mensaje: si BORRAR_AL_CERRAR está
    // apagado el mensaje sigue en el canal y la actividad debe seguir detrás.
    if (config.borrarAlCerrar) borrarActividad(a.id);
    else guardarActividad(a);
    console.log(`[killboard] Recogida cerrada en la actividad ${a.id}.`);
  }
}
```

Y sustituir el cuerpo de `tick` por:

```ts
async function tick(): Promise<void> {
  const enUso = cliente;
  if (!enUso || sondeando) return;
  sondeando = true;
  try {
    const actividades = todas();
    for (const a of actividades.filter((a) => a.estado === 'en_curso' && a.hiloId)) {
      await conBloqueo(a.id, () => sondearActividad(enUso, a));
    }
    for (const a of actividades.filter((a) => a.estado === 'finalizada' && a.recogidaHastaTs)) {
      await conBloqueo(a.id, () => recogerTardios(enUso, a));
    }
    fallosSeguidos = 0;
  } catch (err) {
    avisarFallo(err);
  } finally {
    sondeando = false;
  }
}
```

Actualizar el log de `iniciarKillboard`:

```ts
  console.log(
    `[killboard] Sondeando ${config.killboard.region} cada ${config.killboard.intervaloSegundos}s ` +
      `(margen de recogida: ${config.killboard.margenMinutos} min).`,
  );
```

- [ ] **Step 6: Nota de eventos tardíos en el resumen**

En `src/core/renderKillboard.ts`, dentro de `camposKillboard`, justo antes del `return campos;` final:

```ts
  if (a.eventosTardios) {
    campos.push({
      name: '⏳ Actualizado',
      value:
        `-# ${a.eventosTardios} evento(s) llegaron después de cerrar (la API de Albion ` +
        'reporta con retraso) y ya están contados.',
      inline: false,
    });
  }
```

- [ ] **Step 7: Documentar la variable**

En `.env.example`, junto a `KILLBOARD_INTERVALO_SEGUNDOS`:

```
# Minutos que se siguen recogiendo kills después de cerrar una actividad. La API
# de Albion reporta con 5-15 minutos de retraso, así que al cerrar todavía faltan
# eventos; el resumen del historial se actualiza solo cuando llegan. 0 = no recoger.
KILLBOARD_MARGEN_MINUTOS=20
```

En `README.md`, añadir la fila a la tabla de variables (por defecto `20`) y, en la sección del killboard, el párrafo:

> **Retraso de la API.** Albion publica los kills entre 5 y 15 minutos tarde, y no hay ninguna fuente pública más rápida (todos los killboards de terceros usan esta misma API). Por eso, al finalizar una actividad el bot sigue recogiendo durante `KILLBOARD_MARGEN_MINUTOS` y **reedita** el resumen del canal de historial cuando aparecen kills nuevos. Si ves un `⏳ Actualizado` en un resumen, es eso.

- [ ] **Step 8: Comprobar**

Run: `npm test && npm run typecheck`
Expected: PASS en ambos.

- [ ] **Step 9: Commit**

```bash
git add src/tipos.ts src/config.ts src/core/publicar.ts src/core/killboard.ts src/core/renderKillboard.ts .env.example README.md
git commit -m "feat: recoger kills tardios tras cerrar y reeditar el resumen del historial"
```

---

### Task 5: Resumen por miembro con KPIs y tabla ordenada

Sustituye la tabla plana actual por tres KPIs `inline` (más kills, más daño, más curación) y una tabla ordenada con barra de daño.

**Files:**
- Modify: `src/core/renderKillboard.ts`
- Test: `src/pruebas/killboard.test.ts` (bloque `camposKillboard`)

**Interfaces:**
- Consumes: `ResumenKb` y `FilaMiembro` de `src/albion/eventos.ts` (sin cambios), `a.eventosTardios` de la Task 4.
- Produces: nada que consuman otras tareas.

- [ ] **Step 1: Escribir las pruebas que fallan**

En `src/pruebas/killboard.test.ts`, dentro de `describe('camposKillboard', …)`, sustituir la aserción `assert.match(tabla?.value ?? '', /Poakk\s+3K 0M/);` por las de la tabla nueva y añadir las de los KPIs:

```ts
    const tabla = campos.find((c) => c.name.includes('Rendimiento'));
    assert.match(tabla?.value ?? '', /🥇 Poakk\s+3K·0M/);

    const masKills = campos.find((c) => c.name.includes('Más kills'));
    assert.match(masKills?.value ?? '', /🥇 Poakk\s+·?\s*3/);

    const masDano = campos.find((c) => c.name.includes('Más daño'));
    assert.match(masDano?.value ?? '', /SrKatangaa/);

    const masCura = campos.find((c) => c.name.includes('Más curación'));
    assert.match(masCura?.value ?? '', /Bambinha/);
```

y añadir al mismo `describe`:

```ts
  it('omite el KPI de curación cuando nadie curó', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY], kb, SESION);
    const campos = camposKillboard(actividad(kb));
    assert.equal(campos.find((c) => c.name.includes('Más curación')), undefined);
    assert.ok(campos.find((c) => c.name.includes('Más daño')));
  });

  it('dibuja la barra de daño en proporción al mejor', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG, KILL_AWAY, KILL_MBESSA], kb, SESION);
    const tabla = camposKillboard(actividad(kb)).find((c) => c.name.includes('Rendimiento'));
    const lineas = (tabla?.value ?? '').split('\n');
    const bloques = (s: string) => (s.match(/█/g) ?? []).length;
    // La barra va con el daño, no con el orden de la tabla: SrKatangaa es quien
    // más daño hizo (3642) aunque Poakk vaya primero por kills.
    assert.equal(bloques(lineas.find((l) => l.includes('SrKatangaa'))!), 12);
    const poakk = bloques(lineas.find((l) => l.includes('Poakk'))!);
    assert.ok(poakk > 0 && poakk < 12, `Poakk deberia llevar barra parcial, lleva ${poakk}`);
  });

  it('avisa de los eventos que llegaron tarde', () => {
    const kb = killboardConParty();
    kb.eventos = eventosNuevos([KILL_GROG], kb, SESION);
    const campos = camposKillboard({ killboard: kb, eventosTardios: 2 } as Actividad);
    const nota = campos.find((c) => c.name.includes('Actualizado'));
    assert.match(nota?.value ?? '', /2 evento/);
  });
```

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `npm test`
Expected: FAIL — no existe ningún campo con `Rendimiento`, `Más kills`, `Más daño` ni `Más curación`.

- [ ] **Step 3: Implementar el render nuevo**

En `src/core/renderKillboard.ts`, añadir bajo las constantes de arriba:

```ts
/** Celdas de la barra de daño de la tabla por miembro. */
const CELDAS_BARRA = 12;
/** Filas de la tabla antes de resumir el resto en una línea. */
const MAX_FILAS = 12;
/** Puestos que se enseñan en cada KPI. */
const TOP_KPI = 3;

const MEDALLAS = ['🥇', '🥈', '🥉'] as const;

/** `🥇`, `🥈`, `🥉` y a partir de ahí el número, alineado a dos caracteres. */
function posicion(i: number): string {
  return MEDALLAS[i] ?? pad(String(i + 1), 2);
}

/** Barra proporcional al mejor. Sin máximo (todo a cero) sale vacía. */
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
```

Añadir `FilaMiembro` al import de `albion/eventos.js`:

```ts
import { resumenKillboard, sinResolver, type FilaMiembro } from '../albion/eventos.js';
```

Sustituir el bloque `if (conAlgo.length > 0) { … } else if (…) { … }` de `camposKillboard` por:

```ts
  if (conAlgo.length > 0) {
    const kpis = [
      kpi('⚔️ Más kills', conAlgo, (m) => m.kills, String),
      kpi('🩸 Más daño', conAlgo, (m) => m.dano, formatear),
      kpi('💚 Más curación', conAlgo, (m) => m.curacion, formatear),
    ].filter((c): c is APIEmbedField => c !== null);
    campos.push(...kpis);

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
```

- [ ] **Step 4: Ejecutar y ver que pasa**

Run: `npm test`
Expected: PASS, incluida la prueba de que ningún campo pasa de 1024 caracteres.

- [ ] **Step 5: Mirarlo con ojos humanos**

Run: `npm run preview`
Expected: el resumen enseña los tres KPIs en línea y debajo la tabla con la barra. Comprobar que las columnas quedan alineadas dentro del bloque de código (los emojis de medalla ocupan dos celdas en la mayoría de fuentes: el nombre debe seguir cuadrando).

- [ ] **Step 6: Commit**

```bash
git add src/core/renderKillboard.ts src/pruebas/killboard.test.ts
git commit -m "feat: KPIs y tabla con barra de dano en el resumen del killboard"
```

---

## Comprobación final

- [ ] `npm test` — todo verde.
- [ ] `npm run typecheck` — sin errores.
- [ ] `npm run build` — compila.
- [ ] `grep -rn "nombresDeLaParty\|resolverPersonajes" src` — sin resultados.
- [ ] Arrancar el bot con un `data/*.json` de la versión 5 y comprobar en el log `[almacen] Datos migrados de la versión 5 a la 6.` sin errores.

## Fuera de alcance (documentado en el spec)

- Feed de guild (`/events?guildId=`) como segunda fuente contra el tope de 10 eventos por jugador de `/players/{id}/kills`.
- Captura de paquetes del cliente para tiempo real.
- Seguir a FILL y COLA.
- Recogida tardía en actividades canceladas.
