import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Actividad, TipoActividad } from '../tipos.js';
import { crearActividad, unirse } from '../core/actividad.js';
import { candidatosRuleta, girarRuleta } from '../core/ruleta.js';

const TIPO: TipoActividad = {
  id: 'prueba',
  nombre: 'Prueba',
  titulo: '//PRUEBA//',
  emoji: '🧪',
  descripcion: 'Actividad de prueba.',
  etiquetas: { hora: 'HORA', lugar: 'LUGAR', build: 'BUILD', montura: 'MONTURA', info: 'Inf' },
  infoAbajo: false,
  pingInvitadoInicial: false,
  campos: { hora: '20:00UTC', lugar: 'BRECILIEN', build: 'T8', montura: 'CABALLO T6', info: '' },
  puestos: [
    { id: 'caller', nombre: 'CALLER', emoji: '📢', cupo: 1 },
    { id: 'dps', nombre: 'DPS', emoji: '⚔️', cupo: 3 },
  ],
};

function nueva(): Actividad {
  return crearActividad({ tipo: TIPO, guildId: 'g', canalId: 'c', liderId: 'lider' });
}

describe('ruleta', () => {
  it('sin nadie apuntado no elige a nadie', () => {
    assert.equal(girarRuleta(nueva()), undefined);
  });

  it('sortea entre titulares y FILL, pero no entre la COLA', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'fill');
    unirse(a, 'u4', 'caller'); // caller completo -> COLA

    assert.deepEqual(candidatosRuleta(a).sort(), ['u1', 'u2', 'u3']);
  });

  it('usa el aleatorio para elegir y cubre los extremos', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'dps');
    const candidatos = candidatosRuleta(a);

    assert.equal(girarRuleta(a, () => 0), candidatos[0]);
    assert.equal(girarRuleta(a, () => 0.9999), candidatos[candidatos.length - 1]);
  });
});
