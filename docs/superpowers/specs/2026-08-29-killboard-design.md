# Killboard en las actividades — diseño e implementación

Fecha: 2026-08-29

## Objetivo

1. Mientras una actividad está **en curso**, publicar en su hilo un embed por
   cada kill o muerte de la party, con datos **crudos** de la API pública de
   Albion (nada estimado, nada calculado a ojo).
2. Al **finalizar**, añadir al embed de resumen una sección con el histórico de
   la sesión: batallas, kills, muertes, fama PvP y aporte por miembro.

Explícitamente **fuera de alcance**: valorar en plata el equipo del muerto.
Requiere un segundo servicio (precios de mercado), la mitad de los objetos no
tienen precio y el resultado sería una estimación. No se hace.

## Fuente de datos

API pública `gameinfo` de Albion Online. Región configurable; por defecto
Europa (`gameinfo-ams.albiononline.com`), que es donde juega la guild.

- `GET /search?q=<nombre>` → resolver nombre → `Id` de personaje.
- `GET /players/{id}/kills` y `/deaths` → últimos ~10 eventos del jugador.

### Por qué se sondea jugador a jugador

Se descartó filtrar por guild (`GET /events?guildId=…`): comprobado en vivo,
ese filtro devuelve **solo kills** (guild del matador) y **ninguna muerte**, y
deja fuera a los miembros que no son de la guild (p.ej. un `✭INV✭`). No puede
cumplir "cualquier kill o muerte". El coste de sondear por jugador es de 2
peticiones por titular y tick (14/min en una party de 7), asumible.

El tope de ~10 eventos por endpoint no es problema con ticks de 60 s.

## Estado persistido

`BaseDatos.version` 4 → 5. La migración es un no-op: `killboard` es opcional y
las actividades viejas simplemente no lo tienen.

```ts
interface EventoKb {
  id: number;            // EventId, clave de deduplicación
  ts: number;
  batallaId: number;     // BattleId — agrupa en batallas
  tipo: 'kill' | 'muerte';
  matador: string; victima: string;
  guildMatador?: string; guildVictima?: string;
  ipMatador: number; ipVictima: number;
  armaVictima?: string;  // "T6_2H_DUALCROSSBOW_HELL@1", crudo
  fama: number;
  aporte: { nombre: string; dano: number; curacion: number }[];
}

interface Killboard {
  personajes: Record<string, PersonajeAlbion | null>; // usuarioId → personaje
  eventos: EventoKb[];
}
```

`Actividad` gana `iniciadaTs?: number` (momento del botón ▶️ Iniciar). Marca el
principio de la ventana de sesión: todo evento anterior se descarta.

## Resolución de nombres

Del apodo de Discord, quitando emoji y decoración (`🟡Poakk✭𝐒𝐊✭` → `Poakk`),
reutilizando `sinNegrita()` de `util/estilo.ts`. Se resuelve una vez por
miembro y se cachea en `killboard.personajes`.

Es aproximado a propósito y **fallará** con apodos que no coincidan con el
personaje. El diseño no lo esconde: quien no se resuelva se lista en el aviso
del hilo y en el resumen final.

## Ficheros

| Fichero | Responsabilidad |
|---|---|
| `src/albion/api.ts` | Cliente HTTP: `buscarJugador`, `eventosDe`. Timeout, cola serie con espaciado mínimo. |
| `src/albion/nombres.ts` | `nombreAlbion(apodo)`. Puro. |
| `src/core/killboard.ts` | Ticker, deduplicación, agregados. |
| `src/core/renderKillboard.ts` | `embedEvento()` y `camposKillboard()`. |

Cambios: `tipos.ts`, `almacen.ts` (v5), `config.ts`, `.env.example`,
`core/render.ts` (resumen), `manejadores/componentes.ts` (`accionIniciar`),
`index.ts` (arranque/parada del ticker).

## Configuración

| Variable | Por defecto |
|---|---|
| `KILLBOARD_ACTIVO` | `true` |
| `ALBION_REGION` | `europe` (`americas`, `asia`) |
| `KILLBOARD_INTERVALO_SEGUNDOS` | `60` |

## Errores

Igual que `core/reloj.ts`: un tick que falla es un tick perdido, nunca una
excepción que suba al flujo de Discord. Aviso por consola en el primer fallo y
cada 10 seguidos. Cada tick se envuelve en `conBloqueo(a.id, …)` para no pisarse
con los clics de botón.

## Pruebas

`src/pruebas/killboard.test.ts`, con `node:test` como el resto. Todo puro, sin
red: el cliente se inyecta. Cubre el pelado de nombres, el mapeo evento→`EventoKb`
sobre un fixture con los tres eventos reales de la sesión del 28/08, la
deduplicación por `EventId`, el filtro por `iniciadaTs` y los agregados.

## Plan de implementación

1. `tipos.ts`: `EventoKb`, `PersonajeAlbion`, `Killboard`, `iniciadaTs`.
2. `almacen.ts`: `VERSION = 5` + nota de migración.
3. `config.ts` + `.env.example`: las tres variables nuevas.
4. `albion/nombres.ts` (puro) — con sus pruebas.
5. `albion/api.ts`: cliente + tipos crudos de la API.
6. `core/killboard.ts`: mapeo, dedup, agregados, ticker.
7. `core/renderKillboard.ts`: embed en vivo + campos del resumen.
8. `core/render.ts`: enganchar `camposKillboard()` en `embedResumen`.
9. `manejadores/componentes.ts`: `accionIniciar` fija `iniciadaTs` y resuelve nombres.
10. `index.ts`: arrancar y parar el ticker.
11. Pruebas y `npm run typecheck`.
