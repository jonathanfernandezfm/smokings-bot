import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { caducados } from '../core/avisos.js';
import type { AvisoTemporal } from '../tipos.js';

const AHORA = Date.parse('2026-08-30T12:00:00.000Z');

function aviso(id: string, borrarTs: number): AvisoTemporal {
  return { id, canalId: 'c1', mensajeId: `m-${id}`, borrarTs };
}

describe('caducados', () => {
  it('devuelve solo los que ya han vencido', () => {
    const lista = [
      aviso('viejo', AHORA - 60_000),
      aviso('justo', AHORA),
      aviso('futuro', AHORA + 60_000),
    ];
    assert.deepEqual(
      caducados(lista, AHORA).map((a) => a.id),
      ['viejo', 'justo'],
    );
  });

  it('no devuelve nada cuando no hay avisos', () => {
    assert.deepEqual(caducados([], AHORA), []);
  });

  it('no devuelve nada cuando ninguno ha vencido', () => {
    assert.deepEqual(caducados([aviso('a', AHORA + 1)], AHORA), []);
  });
});
