import type { Comando } from './tipos.js';
import { comandoActividad } from './actividad.js';
import { comandoBorrarSplit, comandoSplit } from './split.js';
import { comandoReloj } from './reloj.js';
import { comandoBandidos, comandoRolBandidos } from './bandidos.js';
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
  comandoBorrarSplit,
  comandoParty,
  comandoApuntar,
  comandoPlantillas,
  comandoMisActividades,
  comandoRecargar,
  comandoReloj,
  comandoBandidos,
  comandoRolBandidos,
];

export const comandosPorNombre = new Map(comandos.map((c) => [c.data.name, c]));

export type { Comando };
