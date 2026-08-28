import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { REST, Routes } from 'discord.js';
import { config } from './config.js';
import { comandos } from './comandos/index.js';

export type ResultadoDespliegue = 'desplegado' | 'sin-cambios';

interface Huella {
  hash: string;
  comandos: string[];
  ts: number;
}

/**
 * Fichero donde recordamos qué se desplegó por última vez. Vive junto al
 * almacén de actividades para no ensuciar la raíz del proyecto.
 */
function ficheroHuella(): string {
  return path.join(path.dirname(config.ficheroDatos), '.comandos-desplegados.json');
}

function leerHuella(): Huella | null {
  try {
    return JSON.parse(fs.readFileSync(ficheroHuella(), 'utf8')) as Huella;
  } catch {
    return null;
  }
}

function escribirHuella(huella: Huella): void {
  try {
    fs.mkdirSync(path.dirname(ficheroHuella()), { recursive: true });
    fs.writeFileSync(ficheroHuella(), JSON.stringify(huella, null, 2), 'utf8');
  } catch (err) {
    console.warn('[despliegue] No he podido guardar la huella del despliegue:', err);
  }
}

/**
 * Registra los comandos de barra en el servidor configurado.
 *
 * Es **idempotente**: calcula una huella de la definición de los comandos
 * (más el cliente y el servidor destino) y, si no ha cambiado nada desde el
 * último despliegue, no llama a la API. Así se puede invocar en cada arranque
 * —incluidos los reinicios de `tsx watch`— sin gastar la cuota diaria que
 * Discord impone al registro de comandos.
 */
export async function desplegarComandos(
  opciones: { forzar?: boolean; silencioso?: boolean } = {},
): Promise<ResultadoDespliegue> {
  const { forzar = false, silencioso = false } = opciones;

  const cuerpo = comandos.map((c) => c.data.toJSON());
  const nombres = comandos.map((c) => c.data.name);
  const hash = createHash('sha256')
    .update(JSON.stringify({ clientId: config.clientId, guildId: config.guildId, cuerpo }))
    .digest('hex');

  if (!forzar && leerHuella()?.hash === hash) {
    if (!silencioso) {
      console.log(`[despliegue] Comandos sin cambios (${nombres.length}); no hace falta registrar.`);
    }
    return 'sin-cambios';
  }

  const rest = new REST({ version: '10' }).setToken(config.token);
  const respuesta = (await rest.put(
    Routes.applicationGuildCommands(config.clientId, config.guildId),
    { body: cuerpo },
  )) as unknown[];

  escribirHuella({ hash, comandos: nombres, ts: Date.now() });
  console.log(
    `[despliegue] ✅ ${respuesta.length} comando(s) registrados en ${config.guildId}: ` +
      nombres.map((n) => `/${n}`).join(' '),
  );
  return 'desplegado';
}
