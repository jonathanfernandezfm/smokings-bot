# Killboard con rotación, recogida tardía y avisos efímeros

Fecha: 2026-08-30

Cinco arreglos que tocan tres zonas del bot: el aviso de `/bandidos`, el
seguimiento del killboard durante la actividad, y el resumen que queda en el
historial cuando la actividad se cierra.

## Contexto medido

Antes de diseñar nada se midió la API `gameinfo` de Albion en vivo
(2026-08-30, ~08:20 UTC):

| Endpoint | Evento más fresco | Notas |
|---|---|---|
| `/events?limit=51` | 359 s de retraso | Cloudflare, `max-age=60` |
| `/players/{id}/kills` | 354 s de retraso | `no-store`, sin caché de CDN |
| `/events?guildId=X&limit=51` | 301 s de retraso | 51 eventos, **solo kills** |

Conclusiones:

1. El retraso de ~5-6 minutos es de la ingesta de SBI, no del sondeo. Es
   idéntico en todos los endpoints, así que **cambiar de endpoint no gana
   nada**. En hora punta empeora hasta los 10-15 minutos que se observan.
2. No existe ninguna fuente pública más rápida. SBI dice que no hay API
   oficial de killboard; todos los boards de terceros envuelven este mismo
   feed. La única vía casi instantánea sería capturar los paquetes Photon del
   cliente (como hace `albiondata-client` con el mercado), lo que exige un PC
   de un miembro corriendo una app de captura en cada actividad. **Se descarta:**
   el coste no compensa.
3. `/players/{id}/kills` está **limitado a 10 eventos**; `?limit=51` responde
   502. En una pelea grande un miembro puede superar 10 kills entre sondeos y
   esos se pierden. Se documenta como riesgo conocido; la mitigación (feed de
   guild como segunda fuente) queda **fuera de este trabajo**.

Como el retraso no se puede eliminar, el diseño ataca sus consecuencias: la
ventana de recogida tras cerrar (§3).

## 1 · El aviso de `/bandidos` se borra solo

El aviso es un ping a un rol, no una actividad: no tiene hilo ni estado. Hoy
se queda en el canal para siempre.

**Comportamiento:** el mensaje se borra `BANDIDOS_VIDA_MINUTOS` después de
publicarse (por defecto 60). El borrado sobrevive a reinicios.

**Datos.** `BaseDatos` gana `avisos?: AvisoTemporal[]`:

```ts
interface AvisoTemporal {
  id: string;        // nuevoId()
  canalId: string;
  mensajeId: string;
  borrarTs: number;
}
```

Versión del almacén 5 → 6. La migración no rellena nada: sin la clave, no hay
avisos pendientes.

**Módulo nuevo `src/core/avisos.ts`:**

- `programarBorrado(canalId, mensajeId, msVida)` — persiste la entrada.
- `iniciarBarridoAvisos(client)` — barre una vez al arrancar y luego cada 60 s
  (`setInterval` con `unref`). Borra los mensajes con `borrarTs <= Date.now()`
  y quita la entrada del almacén.
- `detenerBarridoAvisos()` — para el apagado limpio.

Un mensaje que ya no existe (borrado a mano) se descarta sin ruido: el objetivo
es que no quede en el canal, y ya no está.

**Integración:** `comandoBandidos` llama a `programarBorrado` tras `canal.send`.
`index.ts` arranca el barrido junto a `iniciarKillboard` y lo para en `apagar`.

**Texto:** el pie del aviso pasa a decir cuándo se borra:
`-# 📢 Aviso de <@X> · <t:…:R> · se borra <t:…:R>`. Con `BANDIDOS_VIDA_MINUTOS=0`
no se programa nada y el pie no lo menciona.

## 2 · Roster con tramos: rotaciones dentro de la actividad

**Problema.** `resolverPersonajes` resuelve desde `titulares(a)`, y luego cada
personaje resuelto se sondea para siempre. Consecuencias:

- Quien entra a un puesto a mitad de actividad sí se resuelve en el tick
  siguiente, pero sus kills anteriores a entrar (dentro de la sesión) también
  cuentan.
- Quien se va sigue sondeándose, así que sus kills de después de irse entran en
  el killboard de la party.

**Diseño.** Cada usuario seguido guarda los tramos en los que estuvo en la
party:

```ts
interface MiembroSeguido {
  personaje: PersonajeAlbion | null;
  /** Tramos en la party. El último puede estar abierto (sin `hastaTs`). */
  tramos: Tramo[];
}
interface Tramo { desdeTs: number; hastaTs?: number }

// Killboard.personajes: Record<string, MiembroSeguido>
```

Migración v5 → v6 dentro de `migrar()`: el valor viejo (`PersonajeAlbion | null`)
se envuelve en `{ personaje: viejo, tramos: [{ desdeTs: a.iniciadaTs ?? a.creadaTs }] }`,
que es exactamente el comportamiento actual.

**Sincronización.** En cada tick, antes de sondear, `sincronizarRoster(a, ahora)`:

- Titular sin tramo abierto → se le abre uno (`desdeTs = ahora`; al arrancar el
  seguimiento, `desdeTs = a.iniciadaTs` para todos los titulares del momento).
- Seguido con tramo abierto que ya no es titular → se le cierra (`hastaTs = ahora`).
- Los usuarios nuevos se resuelven contra la API como hasta ahora, y el `null`
  se sigue guardando para no repetir la búsqueda.

Solo cuentan los titulares (ocupantes de puesto). FILL y COLA no: hasta que el
líder los coloca, no están en la party.

**Sondeo.** Se sondea a **todo el que tenga algún tramo**, abierto o cerrado,
mientras la actividad siga viva. Es imprescindible: con 6 minutos de retraso,
los kills de quien rotó fuera llegan después de que se haya ido.

**Atribución.** Un evento entra en el killboard si su `ts` cae dentro de algún
tramo de algún personaje seguido que aparezca en el evento (como matador,
víctima o participante), y además dentro de la ventana de la actividad
(`iniciadaTs` … `cerradaTs` si ya cerró). El `aporte` de un evento solo lista a
los participantes que estaban en la party **en ese instante**, y
`resumenKillboard` atribuye kills y muertes con la misma regla temporal.

Toda esta lógica vive en `albion/eventos.ts`, que es pura y se prueba entera:

- `nombresEnParty(kb, ts): Set<string>` sustituye a `nombresDeLaParty(kb)`.
- `estabaEnParty(kb, nombre, ts): boolean`.
- `eventosNuevos(crudos, kb, ventana)` pasa a recibir la ventana
  `{ desdeTs, hastaTs? }` en vez de un solo `desdeTs`.

**Aviso en el hilo.** Cuando un tick empieza a seguir a alguien nuevo, se
publica una línea discreta: `-# 📡 Ahora sigo también a **X**.` Agrupada por
tick, sin ping.

## 3 · Ventana de recogida al cerrar

**Problema.** Al cerrar, los kills de los últimos ~10 minutos todavía no están
en la API, así que no salen en el resumen del historial. Hoy además la
actividad se borra del almacén, así que no hay a qué volver.

**Diseño.** La actividad sobrevive al cierre el tiempo justo para recoger lo
que falta, y el resumen ya publicado **se reedita en su sitio**.

`Actividad` gana:

```ts
/** Mensaje del resumen en el canal de historial, para poder reeditarlo. */
historial?: { canalId: string; mensajeId: string };
/** Hasta cuándo se siguen recogiendo eventos tardíos tras cerrar. */
recogidaHastaTs?: number;
```

`cerrarActividad`:

1. Marca estado y `cerradaTs` como hoy.
2. Publica el resumen en el historial y **guarda el id del mensaje** en
   `a.historial`.
3. Borra el mensaje del canal y con él el hilo, igual que hoy.
4. Si es `'finalizada'`, hay killboard con personajes y
   `KILLBOARD_MARGEN_MINUTOS > 0`: en vez de `borrarActividad(a.id)`, fija
   `recogidaHastaTs = cerradaTs + margen`. En cualquier otro caso (cancelada,
   sin killboard, margen 0, o no se pudo publicar en el historial) borra la
   actividad como hoy.

El tick del killboard pasa a procesar dos grupos:

- **En curso** (`estado === 'en_curso' && hiloId`): como hoy, con publicación
  en vivo en el hilo.
- **En recogida** (`estado === 'finalizada' && recogidaHastaTs`): mismo sondeo,
  ventana `[iniciadaTs, cerradaTs]`, **sin** publicar en el hilo (ya no
  existe). Si aparecen eventos nuevos, se reedita el embed del historial. Al
  pasar `recogidaHastaTs`, se hace una última reedición y se borra la actividad
  del almacén.

El embed reeditado lleva una línea al pie:
`-# ⏳ Actualizado con N evento(s) tardío(s).`

Como todo está persistido, un reinicio a mitad de ventana la retoma sola.
`limpiarHuerfanas` no toca las `finalizada`, así que no interfiere.

Config: `KILLBOARD_MARGEN_MINUTOS` (por defecto `20`, `0` desactiva).

## 4 · Resumen por miembro: KPIs + tabla

El bloque actual es una tabla monoespaciada plana. Se sustituye por dos cosas
complementarias en el embed de resumen.

**KPIs** — tres campos `inline`, para leer de un vistazo quién destacó:

```
⚔️ Más kills      🩸 Más daño        💚 Más curación
🥇 Latila  3       🥇 Latila  412k    🥇 Curandera 320k
🥈 Krystalis 2     🥈 Krystalis 288k  🥈 Sopanata   44k
🥉 Menganita 1     🥉 Menganita 156k  🥉 Latila     12k
```

Un KPI cuyo valor máximo sea 0 no se pinta (una party sin curador no enseña
columna de curación).

**Tabla ordenada** — el roster completo, con barra de daño relativa al mejor:

```
🥇 Latila       3K·0M  ████████████  412k
🥈 Krystalis    2K·1M  ████████░░░░  288k
🥉 Menganita    1K·0M  ████░░░░░░░░  156k
 4 Sopanata     0K·2M  ██░░░░░░░░░░   71k
 5 Curandera    0K·1M  ░░░░░░░░░░░░    4k
```

- Orden: kills, luego daño, luego menos muertes (el de hoy).
- Barra de 12 celdas, proporcional al daño del primero; 0 daño → barra vacía.
- Nombre recortado a 14 caracteres.
- Máximo 12 filas; el resto se resume en `-# … y N más.`
- Se recorta al límite de 1024 caracteres de Discord, como hoy.

Los totales (`⚔️ Killboard`, `🏆 Fama PvP`) y el aviso de `⚠️ Sin seguimiento`
no cambian.

## Pruebas

`src/pruebas/killboard.test.ts` cubre la lógica pura y se amplía con:

- Un evento dentro del tramo de un miembro cuenta; el mismo evento fuera de
  todos los tramos, no.
- Rotación: A sale y B entra; el kill de A posterior a su salida no cuenta, el
  de B posterior a su entrada sí.
- El `aporte` de un evento excluye a quien no estaba en la party en ese `ts`.
- La ventana de cierre descarta eventos con `ts > cerradaTs`.
- Migración v5 → v6: un killboard viejo se lee con un tramo abierto desde
  `iniciadaTs`.

Fichero nuevo `src/pruebas/avisos.test.ts` para la selección de avisos
caducados (lógica pura, sin Discord).

El render se comprueba con `npm run preview` y a ojo; no se le hacen pruebas de
snapshot, igual que el resto de `render*`.

## Fuera de alcance

- Feed de guild (`/events?guildId=`) como segunda fuente contra el tope de 10
  eventos por jugador.
- Captura de paquetes del cliente para tiempo real.
- Seguir a FILL y COLA.
- Recogida tardía en actividades canceladas.
