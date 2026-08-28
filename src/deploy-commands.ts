/**
 * Despliegue manual de los comandos de barra.
 *
 * El bot ya los registra solo en cada arranque (ver `src/despliegue.ts`), así
 * que este script solo hace falta para **forzar** el registro: por ejemplo si
 * borraste los comandos a mano en Discord o quieres re-registrarlos sin
 * levantar el bot.
 *
 *   npm run deploy          → fuerza el registro
 *   npm run deploy -- --si-cambian   → solo si la definición ha cambiado
 */
import { desplegarComandos } from './despliegue.js';

const forzar = !process.argv.includes('--si-cambian');

desplegarComandos({ forzar })
  .then((resultado) => {
    if (resultado === 'sin-cambios') console.log('Nada que hacer: los comandos ya estaban al día.');
  })
  .catch((err) => {
    console.error('💥 Error desplegando los comandos:', err);
    process.exit(1);
  });
