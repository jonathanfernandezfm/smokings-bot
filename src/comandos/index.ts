import type { Comando } from './tipos.js';
import { comandoActividad } from './actividad.js';
import { comandoSplit } from './split.js';
import { comandoReloj } from './reloj.js';
import {
  comandoApuntar,
  comandoMisActividades,
  comandoParty,
  comandoPlantillas,
  comandoRecargar,
} from './varios.js';

export const comandos: Comando[] = [
  comandoActividad,
  comandoSplit,
  comandoParty,
  comandoApuntar,
  comandoPlantillas,
  comandoMisActividades,
  comandoRecargar,
  comandoReloj,
];

export const comandosPorNombre = new Map(comandos.map((c) => [c.data.name, c]));

export type { Comando };
