import { Client, Events, GatewayIntentBits, MessageFlags, Partials } from 'discord.js';
import { config } from './config.js';
import { cargarTipos } from './tiposActividad.js';
import { borrarActividad, guardarYa, iniciarAlmacen, porHilo, todas } from './almacen.js';
import { comandosPorNombre } from './comandos/index.js';
import { manejarComponente } from './manejadores/componentes.js';
import { obtenerHilo, obtenerMensajePrincipal, reabrirSiHiloCerrado } from './core/publicar.js';
import { desplegarComandos } from './despliegue.js';
import { detenerReloj, iniciarReloj } from './core/reloj.js';
import { detenerKillboard, iniciarKillboard } from './core/killboard.js';
import { detenerBarridoAvisos, iniciarBarridoAvisos } from './core/avisos.js';
import { detenerBarridoCaducidad, iniciarBarridoCaducidad } from './core/caducidad.js';

const client = new Client({
  // Solo hace falta el intent básico: los roles del miembro vienen dentro de
  // la propia interacción, así que no necesitamos intents privilegiados.
  intents: [GatewayIntentBits.Guilds],
  partials: [Partials.Channel],
});

client.once(Events.ClientReady, async (listo) => {
  console.log(`[bot] Conectado como ${listo.user.tag}`);
  console.log(`[bot] Canal de actividades: ${config.canalActividadesId}`);

  await limpiarHuerfanas(listo);
  await iniciarReloj(listo);
  iniciarKillboard(listo);
  iniciarBarridoAvisos(listo);
  iniciarBarridoCaducidad(listo);

  listo.user.setPresence({
    activities: [{ name: '/actividad · Albion Online' }],
    status: 'online',
  });
});

/**
 * Descarta del almacén las actividades cuyo mensaje ya no existe en Discord y
 * reabre el hilo de las que no habían empezado si alguien lo cerró mientras el
 * bot estaba apagado.
 */
async function limpiarHuerfanas(cliente: Client): Promise<void> {
  const activas = todas().filter((a) => ['abierta', 'llena', 'en_curso'].includes(a.estado));
  let borradas = 0;
  for (const a of activas) {
    try {
      const mensaje = await obtenerMensajePrincipal(cliente, a);
      if (!mensaje) {
        borrarActividad(a.id);
        borradas++;
        continue;
      }
      const hilo = await obtenerHilo(cliente, a);
      if (hilo) await reabrirSiHiloCerrado(a, hilo);
    } catch (err) {
      console.warn(`[bot] No he podido verificar la actividad ${a.id}:`, err);
    }
  }
  console.log(`[bot] ${activas.length - borradas} actividad(es) activas restauradas.`);
}

client.on(Events.InteractionCreate, async (interaccion) => {
  try {
    if (interaccion.isAutocomplete()) {
      const comando = comandosPorNombre.get(interaccion.commandName);
      await comando?.autocompletar?.(interaccion);
      return;
    }

    if (interaccion.isChatInputCommand()) {
      const comando = comandosPorNombre.get(interaccion.commandName);
      if (!comando) {
        await interaccion.reply({
          content: '❓ Ese comando ya no existe. Vuelve a desplegarlos con `npm run deploy`.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await comando.ejecutar(interaccion);
      return;
    }

    await manejarComponente(interaccion);
  } catch (err) {
    console.error('[bot] Error manejando la interacción:', err);
    if (!interaccion.isRepliable()) return;
    const contenido =
      '💥 Algo ha petado por dentro. Vuelve a intentarlo; si sigue fallando, avisa a un oficial.';
    try {
      if (interaccion.deferred || interaccion.replied) {
        await interaccion.followUp({ content: contenido, flags: MessageFlags.Ephemeral });
      } else {
        await interaccion.reply({ content: contenido, flags: MessageFlags.Ephemeral });
      }
    } catch {
      /* la interacción ya expiró */
    }
  }
});

// Cerrar el hilo desde Discord no cierra la actividad: si no había empezado se
// reabre el hilo, y si está en curso la cierra el barrido al cumplir su plazo.
client.on(Events.ThreadUpdate, async (antes, hilo) => {
  const a = porHilo(hilo.id);
  if (!a) return;
  try {
    await reabrirSiHiloCerrado(a, hilo, antes);
  } catch (err) {
    console.error(`[bot] No he podido reabrir el hilo de la actividad ${a.id}:`, err);
  }
});

client.on(Events.Error, (err) => console.error('[discord] Error del cliente:', err));

async function apagar(senal: string): Promise<void> {
  console.log(`[bot] ${senal} recibido, guardando y cerrando…`);
  detenerReloj();
  detenerKillboard();
  detenerBarridoAvisos();
  detenerBarridoCaducidad();
  await guardarYa();
  await client.destroy();
  process.exit(0);
}

process.on('SIGINT', () => void apagar('SIGINT'));
process.on('SIGTERM', () => void apagar('SIGTERM'));
process.on('unhandledRejection', (err) => console.error('[bot] Promesa sin capturar:', err));

async function arrancar(): Promise<void> {
  const tipos = cargarTipos();
  console.log(`[bot] ${tipos.size} plantilla(s) de actividad cargadas: ${[...tipos.keys()].join(', ')}`);
  iniciarAlmacen();

  // Registramos los comandos en cada arranque para no tener que acordarse de
  // ejecutar `npm run deploy`. Es idempotente: si no han cambiado, no llama a
  // la API. Si falla (red, token sin permisos…) seguimos arrancando: los
  // comandos que ya estuvieran registrados siguen funcionando.
  if (config.desplegarAlArrancar) {
    try {
      await desplegarComandos();
    } catch (err) {
      console.error('[bot] No he podido desplegar los comandos, sigo arrancando:', err);
    }
  }

  await client.login(config.token);
}

arrancar().catch((err) => {
  console.error('[bot] No he podido arrancar:', err);
  process.exit(1);
});
