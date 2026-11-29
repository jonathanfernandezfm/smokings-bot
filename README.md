# SmoKings Bot 🚬

![Discord bot](https://img.shields.io/badge/Discord_bot-5865F2?style=flat-square)
![2026](https://img.shields.io/badge/2026-6e7781?style=flat-square)

Bot de Discord que automatiza el flujo de actividades de la guild de **Albion Online**:
publicar la convocatoria, abrir el hilo, que la gente se apunte sola con botones,
gestionar FILL y la cola de espera, y registrar los loot splits.

Todo el texto de cara al usuario está **en español** y reproduce el formato
𝐍𝐄𝐆𝐑𝐈𝐓𝐀 𝐔𝐍𝐈𝐂𝐎𝐃𝐄 que ya usáis a mano.

---

## Qué hace

| Antes (a mano)                                   | Ahora                                            |
|--------------------------------------------------|--------------------------------------------------|
| Copiar y pegar la plantilla                      | `/actividad tipo:Grupales 7.3`                   |
| Crear el hilo                                    | Automático, con el panel de gestión dentro       |
| Leer "x dps / x heal" y editar el mensaje        | La gente se apunta sola con un desplegable       |
| Avisar de que falta gente                        | Botón **🔔 Repingear** (dice qué puestos faltan) |
| Pingear a `@INVITADO` cuando no llega la guild   | Botón **📣 Pingear invitados**                    |
| Guardar los sitios para la guild                 | Automático: los invitados esperan en la COLA     |
| Vigilar cuándo se llena la party                 | El bot te menciona en el hilo al completarse     |
| Buscar quién entra cuando alguien se cae         | Se ofrece el hueco al primero de la COLA         |
| Calcular el reparto a mano                       | `/split 30kk 7` → queda registrado en el mensaje |

---

## Puesta en marcha

### 1. Crear la aplicación en Discord

1. https://discord.com/developers/applications → **New Application**.
2. Pestaña **Bot** → **Reset Token** → copia el token.
3. No hace falta activar ningún *Privileged Gateway Intent*.
4. Pestaña **OAuth2 → URL Generator**:
   - Scopes: `bot`, `applications.commands`
   - Permisos: `Ver canales`, `Enviar mensajes`, `Enviar mensajes en hilos`,
     `Crear hilos públicos`, `Gestionar hilos`, `Gestionar mensajes`
     (para fijar el panel), `Insertar enlaces`, `Mencionar @everyone, @here y
     todos los roles` (necesario para pingear `@SMOKINGS` / `@INVITADO`).
5. Abre la URL generada e invita al bot a vuestro servidor.

### 2. Configurar

```bash
npm install
cp .env.example .env      # en PowerShell: Copy-Item .env.example .env
```

Rellena el `.env` con los IDs de vuestro servidor (activa el *Modo desarrollador*
en Discord para poder copiar IDs con clic derecho). Todo lo específico del
servidor —canales, roles, plantillas— vive en el `.env` y en
`config/actividades.json`; no hay nada hardcodeado en el código.

### 3. Arrancar

```bash
npm run dev        # desarrollo, con recarga automática
```

En producción:

```bash
npm run build
npm start
```

**Los comandos de barra se registran solos en cada arranque**, así que no hay
que acordarse de nada al añadir o cambiar un comando. El registro es
idempotente: guarda una huella en `data/.comandos-desplegados.json` y solo
llama a la API de Discord si la definición ha cambiado, de modo que los
reinicios de `tsx watch` no gastan la cuota diaria de registro de comandos.

Si alguna vez necesitas forzarlo (por ejemplo, si borraste los comandos a mano
en Discord), tienes `npm run deploy`. Y puedes desactivar el registro
automático con `DESPLEGAR_AL_ARRANCAR=false`.

---

## Comandos

| Comando | Quién | Qué hace |
|---------|-------|----------|
| `/actividad tipo:… [hora] [lugar] [build] [montura] [info] [titulo] [invitados]` | Líderes | Publica la actividad con el desplegable para apuntarse y abre el hilo con el panel de gestión. |
| `/split cantidad:30kk [personas] [nota]` | Líder de la actividad | Registra un loot split. Si omites `personas`, usa los titulares de la party. Acepta `30000000`, `30.000.000`, `30kk`, `30m`, `1.5b`, `250k`. |
| `/split-borrar reparto:…` | Líder de la actividad | Borra un loot split ya registrado. El desplegable lista los repartos de la actividad del hilo. |
| `/party [publico]` | Cualquiera | Muestra la composición actual. |
| `/apuntar usuario puesto` | Líder | Apunta, mueve o saca a alguien a mano. `puesto` admite también `fill` y `salir`. |
| `/plantillas` | Cualquiera | Lista las plantillas configuradas. |
| `/mis-actividades` | Cualquiera | Tus actividades abiertas como líder. |
| `/recargar-plantillas` | Gestionar servidor | Recarga `config/actividades.json` sin reiniciar el bot. |
| `/bandidos [hora] [lugar] [info]` | Líderes | Avisa al rol de facción del evento de bandidos. Solo es un ping: no abre hilo ni party. Por defecto **AHORA · Bridgewatch Royal · cualquier set o montura**. El aviso se borra solo pasada una hora (`BANDIDOS_VIDA_MINUTOS`), así que el canal no se llena de pings viejos. |
| `/rol-bandidos poner|quitar|ver` | Gestionar servidor | Configura el rol de facción al que pinga `/bandidos`. |
| `/reloj-utc activar|desactivar|estado` | Gestionar servidor | Convierte un canal de voz en un reloj UTC (`∎∳14:47 𝐔𝐓𝐂⌚`), bloqueado para que nadie entre. Ver [Reloj UTC](#reloj-utc). |

`/split` y `/party` se ejecutan **dentro del hilo** de la actividad. Si solo
lideras una actividad abierta, también funcionan desde cualquier canal.

---

## Cómo se usa en el día a día

### El líder

`/actividad tipo:Azu/Dor Pelea hora:AHORA UTC` publica el mensaje de siempre y
abre el hilo. Los botones de gestión viven **dentro del hilo** (en el mensaje
fijado), para no ensuciar la lista de actividades del canal. Solo el líder de la
actividad —o un oficial— puede usarlos; al resto les sale un aviso y no pasa
nada:

- **🔔 Repingear** — vuelve a avisar diciendo exactamente qué falta
  (*"Faltan: 2× 🗡️ DPS · 1× ☄️ HEALER"*). Tiene cooldown anti-spam.
- **📣 Pingear invitados** — añade `@INVITADO` al mensaje principal, lanza un
  ping nuevo incluyendo a los invitados y **reparte los puestos libres entre los
  invitados que estaban esperando**, por orden de llegada. Ver
  [Prioridad de la guild](#prioridad-de-la-guild).
- **✏️ Editar datos** — hora, lugar, build, montura e info.
- **📝 Editar texto** — título y descripción.
- **💰 Loot split** — registra un reparto sin salir del mensaje.
- **🧑‍🤝‍🧑 Gestionar party** — coloca a quien espera en FILL o COLA, **mueve** a
  alguien de la party a otro puesto, asigna a cualquier miembro del servidor o
  saca a alguien.
- **▶️ Iniciar** — marca la actividad en curso y menciona a toda la party.
- **✅ Finalizar / ❌ Cancelar** — publica el embed de resumen en el canal de
  historial y **borra el mensaje de la actividad y su hilo**, para que en el
  canal solo queden las actividades vivas. Sin `CANAL_HISTORIAL_ID` (o con
  `BORRAR_AL_CERRAR=false`) no se borra nada: el mensaje se queda marcado como
  cerrado y el hilo se archiva.

Una actividad en curso dura como mucho **4 horas** desde que se pulsa ▶️
Iniciar (`HORAS_MAXIMAS_ACTIVIDAD`). Al cumplirse, el bot avisa en el hilo con
un botón **⏳ Mantener abierta** que puede pulsar cualquiera: alarga el plazo
otras 4 horas. Si en un minuto nadie lo pulsa, la actividad se finaliza sola.

Lo mismo vale para una actividad que nunca se inicia: a las **4 horas** de
crearla el bot avisa con el mismo botón y, si nadie lo pulsa, la cancela.

Para actividades programadas con antelación, el líder (o un oficial) puede
apagar este cierre por tiempo con el botón **⏳ Auto-cierre: Sí/No** del panel
del hilo. Apagado, el bot ni avisa ni la cierra; al volver a encenderlo, el
plazo de 4 horas cuenta de nuevo desde ese momento.

Cerrar o archivar el hilo a mano **no cierra la actividad**. Si aún no había
empezado, el bot reabre el hilo; si está en curso se queda así y se finaliza al
cumplirse el plazo, sin aviso.

### La gente

En el propio mensaje de la actividad hay un desplegable de puestos:

- Elegir puesto **apunta o cambia** de puesto; nunca sales duplicado.
- Si el puesto está **completo**, entras en la **⏳ COLA de ese puesto** y el bot
  te avisa en cuanto se libere.
- Si te da igual el rol, elige **🔁 FILL**: puedes hacerlo en cualquier momento,
  esté la party llena o no. Reservas una plaza libre sin elegir rol y el líder
  te coloca desde **Gestionar party**.
- **❌ Salirme** te borra. La composición está en ese mismo mensaje, que el bot
  reescribe en cada cambio: no hay que refrescar nada. Al hilo se llega por el
  enlace 🧵 del pie.

Cuando alguien se cae, el hueco queda reservado primero para FILL y el líder
coloca a esa persona donde haga falta. Solo si sobra capacidad se avisa al
primero de la COLA de ese puesto. Se ofrece con dos botones: **✅ Ocupar el
hueco** o **⏭️ Paso, que entre otro** (te manda al final de la cola y se lo
ofrece al siguiente).

FILL cuenta como plaza reservada y puede completar la capacidad de la party;
COLA no. Ninguna de las dos listas convierte a alguien en titular: hasta que el
líder le asigne un puesto no se le pingea al iniciar ni entra en el nº de
personas sugerido del loot split. Las dos listas son **ilimitadas**.

Al completarse la party, el bot avisa al líder en el hilo con una sola línea.

---

## Prioridad de la guild

Hasta que el líder pulsa **📣 Pingear invitados**, los puestos son de la guild:

- Quien tiene `@INVITADO` **y no** `@SMOKINGS` puede apuntarse, pero va a la
  **⏳ COLA** del puesto que elija aunque esté libre. FILL le sigue abierto y
  reserva capacidad genérica.
  Quien lleva los dos roles cuenta como miembro de la guild y entra normal.
- Tampoco puede quedarse un hueco que se libere: el aviso de "se ha liberado
  X" salta al primero de la cola que sí pueda cogerlo.
- Al pulsar **📣 Pingear invitados** los puestos libres se reparten entre la
  cola **por orden de llegada**, no por quién pulsa antes al ver el ping. El
  bot anuncia en el hilo a quién ha colocado.
- El líder no tiene esta limitación: desde **🧑‍🤝‍🧑 Gestionar party** coloca a
  quien quiera en cualquier momento.

Con `/actividad … invitados:true` (o `pingInvitadoInicial: true` en la
plantilla) la actividad nace ya abierta a invitados y no hay prioridad.

## Reloj UTC

Un canal de voz que en vez de nombre lleva la hora:

    ∎∳14:47 𝐔𝐓𝐂⌚

Se activa sobre un canal de voz que ya exista:

    /reloj-utc activar canal:#hora-utc
    /reloj-utc estado
    /reloj-utc desactivar

Al activarlo, el bot le quita el permiso **Conectar** a `@everyone`: el canal
se sigue viendo en la lista, pero nadie puede entrar. Necesita *Gestionar
canales* y *Gestionar roles* sobre ese canal. Al desactivarlo le devuelve su
nombre original; el bloqueo de conexión se queda puesto, quítalo tú si quieres.

El canal elegido se guarda en `data/actividades.json`, así que el reloj
sobrevive a los reinicios.

> **Sobre la precisión.** Discord limita los cambios de nombre de un canal a
> **2 cada 10 minutos**. El bot lo intenta cada minuto de todas formas: los
> ticks que la API rechaza se descartan sin ruido (no se acumulan ni se
> escriben tarde con la hora vieja) y el siguiente que pase corrige. En la
> práctica la hora va unos minutos por detrás. Ningún bot puede hacerlo mejor
> sin que Discord suba ese límite.

## Plantillas de actividad

Viven en `config/actividades.json` y salen ya con las 7 que usáis: `golpe`,
`brawling`, `azu_dor`, `ava_skip`, `azules_fama`, `rastreo` y `grupales`.
Para añadir una nueva, copia un bloque y cambia lo que quieras:

```json
{
  "id": "mi_actividad",
  "nombre": "Mi actividad",
  "emoji": "🔥",
  "titulo": "//////MI ACTIVIDAD//////",
  "descripcion": "Loot Split si hay alguna kill.",
  "etiquetas": { "hora": "FECHA" },
  "infoAbajo": false,
  "pingInvitadoInicial": false,
  "campos": {
    "hora": "00:00UTC",
    "lugar": "HO / BRECILIEN",
    "build": "T8",
    "montura": "CABALLO T6",
    "info": "Full IP EMBOTELLADO"
  },
  "puestos": [
    { "id": "caller", "nombre": "CALLER", "emoji": "👑", "cupo": 1, "descripcion": "Dirige la party" },
    { "id": "dps",    "nombre": "DPS",    "emoji": "🗡️", "cupo": 4, "descripcion": "Daño" }
  ]
}
```

Detalles útiles:

- **Escribe el texto en ASCII normal**: el bot lo publica con markdown de Discord
  (`##` en el título, **negrita** en los puestos). Las barras decorativas del
  `titulo` (`////GRUPALES////`) se quitan al publicar, así que puedes dejarlas.
- `cupo` es el número de líneas de ese puesto (`"cupo": 4` → cuatro líneas `DPS`).
- `grupo` agrupa puestos bajo una sección aparte, como los `AGREGADOS` de Ava Skip.
- `etiquetas` renombra las etiquetas de los campos (`HORA` → `FECHA`).
- `infoAbajo: true` pone la línea `Info:` después de las líneas FILL/COLA (estilo Grupales).
- `pingInvitadoInicial: true` incluye `@INVITADO` ya en la publicación y abre la
  actividad a invitados desde el minuto cero (sin prioridad de guild).

Tras editar el fichero, ejecuta `/recargar-plantillas` — no hace falta reiniciar.

### Actividad personalizada (`custom`)

Además de las plantillas del fichero siempre está disponible **✏️ Personalizada**
(`/actividad tipo:custom`), para lo que no toca repetir nunca. No lleva nada
preparado: al lanzarla se abre un formulario donde el líder pone

- **Título** — lo que sea (`GANKEO NOCTURNO`).
- **Plazas** — un número suelto (`20` → 20 plazas sin rol) o una lista
  (`1 CALLER, 2 HEALER, 7 DPS`, también vale `HEALER x2` o solo `SCOUT`).
- **Hora**, **Lugar** e **Info** — opcionales.

A partir de ahí funciona igual que cualquier otra: desplegable para apuntarse,
FILL, COLA, splits e historial. El id `custom` está reservado: el fichero de
plantillas no puede usarlo.

Para ver cómo queda una plantilla sin tocar Discord:

```bash
npm run preview            # todas
npm run preview grupales   # solo una
```

---

## Killboard de Albion

Con `KILLBOARD_ACTIVO=true`, al pulsar **▶️ Iniciar** el bot resuelve el
personaje de Albion de cada titular (a partir de su apodo de Discord) y publica
en el hilo cada kill y cada muerte de la party. Al cerrar, el resumen del
historial lleva los totales de la sesión, los podios de kills, daño y curación,
y la tabla de rendimiento de todo el mundo.

**La party puede rotar.** Cada sondeo mira quién ocupa puesto en ese momento:
a quien entra se le empieza a contar desde que entra, y a quien se va se le deja
de contar desde que se va. Lo que haga cada uno fuera de la actividad no entra
en el killboard. Ojo: solo cuentan los **titulares**; a quien está en FILL o en
la COLA no se le sigue hasta que el líder lo coloca en un puesto.

**La API va tarde.** Albion publica los kills entre 5 y 15 minutos después de
que ocurran, y no hay ninguna fuente pública más rápida: todos los killboards de
terceros usan esta misma API. Por eso, al finalizar una actividad el bot sigue
recogiendo durante `KILLBOARD_MARGEN_MINUTOS` (20 por defecto) y **reedita** el
resumen del canal de historial cuando aparecen kills nuevos. Si ves un
`⏳ Actualizado` al pie de un resumen, es justo eso.

---

## Desarrollo

```bash
npm run typecheck   # comprobación de tipos
npm test            # pruebas (parseo de cantidades, estado de la party, render)
npm run build       # compila a dist/
```

Estructura:

```
src/
  index.ts               arranque del bot y enrutado de interacciones
  config.ts              lectura y validación del .env
  tipos.ts               tipos del dominio
  tiposActividad.ts      carga y valida config/actividades.json
  almacen.ts             persistencia en JSON (escritura atómica y agrupada)
  core/
    actividad.ts         reglas: apuntarse, salir, FILL, COLA, splits
    render.ts            mensajes y embeds (markdown de Discord)
    componentes.ts       botones, desplegables y modales
    publicar.ts          publicar / refrescar / cerrar en Discord
    permisos.ts          quién puede crear y quién puede gestionar
    resolver.ts          localiza la actividad desde el hilo o el canal
  comandos/              los / comandos
  manejadores/           router de botones, desplegables y modales
  util/                  limpieza de títulos, parseo de cantidades, mutex
```

El estado se guarda en `data/actividades.json` (escritura atómica), así que el
bot sobrevive a reinicios. Al arrancar descarta las actividades cuyo mensaje ya
no exista. Las cerradas se borran en el momento (su resumen queda en el canal de
historial), así que el fichero solo tiene actividades vivas: no hay purgas por
antigüedad ni caducidad para las que llevan días abiertas.

---

## Ideas para más adelante

- Recordatorio automático X minutos antes de la `HORA` de la actividad.
- Estadísticas por jugador (asistencia, puestos más jugados, plata repartida).
- Actividades recurrentes (los grupales de las 16:30 se publican solos).
- Registro de quién cobró cada split, para llevar la cuenta de los pagos.
