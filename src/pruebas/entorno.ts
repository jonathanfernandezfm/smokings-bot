/**
 * Variables de entorno ficticias para poder importar `config` en las pruebas.
 * Se importa SIEMPRE en primer lugar en cada fichero de test.
 */
import os from 'node:os';
import path from 'node:path';
const RELLENO: Record<string, string> = {
  DISCORD_TOKEN: 'test',
  DISCORD_CLIENT_ID: '000000000000000001',
  GUILD_ID: '000000000000000002',
  CANAL_ACTIVIDADES_ID: '000000000000000003',
  ROL_MIEMBRO_ID: '000000000000000004',
  ROL_INVITADO_ID: '000000000000000005',
  // Que ninguna prueba pueda escribir encima de los datos reales.
  DATA_PATH: path.join(os.tmpdir(), `smokings-bot-pruebas-${process.pid}.json`),
};

for (const [clave, valor] of Object.entries(RELLENO)) process.env[clave] ??= valor;
