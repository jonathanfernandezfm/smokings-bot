import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { msHastaSiguienteMinuto, nombreReloj } from '../core/reloj.js';

describe('nombreReloj', () => {
  it('usa el formato decorado de la guild', () => {
    const nombre = nombreReloj(new Date('2026-08-28T14:47:00Z'));
    assert.equal(nombre, '\u{220e}\u{2233}14:47 \u{1d414}\u{1d413}\u{1d402}\u{231a}');
  });

  it('rellena con ceros horas y minutos', () => {
    assert.match(nombreReloj(new Date('2026-08-28T09:05:00Z')), /09:05/);
    assert.match(nombreReloj(new Date('2026-08-28T00:00:00Z')), /00:00/);
    assert.match(nombreReloj(new Date('2026-08-28T23:59:00Z')), /23:59/);
  });

  it('lee la hora en UTC, no la local del servidor', () => {
    // Mediodía UTC: sea cual sea el huso del proceso, tiene que salir 12:00.
    assert.match(nombreReloj(new Date('2026-01-15T12:00:00Z')), /12:00/);
  });

  it('cabe de sobra en el límite de 100 caracteres de Discord', () => {
    assert.ok(nombreReloj(new Date('2026-08-28T14:47:00Z')).length <= 100);
  });
});

describe('msHastaSiguienteMinuto', () => {
  it('cuenta lo que falta para el siguiente minuto en punto', () => {
    assert.equal(msHastaSiguienteMinuto(new Date('2026-08-28T14:47:30.500Z')), 29_500);
    assert.equal(msHastaSiguienteMinuto(new Date('2026-08-28T14:47:59.999Z')), 1);
  });

  it('en el minuto exacto espera un minuto entero, nunca cero', () => {
    assert.equal(msHastaSiguienteMinuto(new Date('2026-08-28T14:47:00.000Z')), 60_000);
  });

  it('cruza bien el cambio de hora', () => {
    assert.equal(msHastaSiguienteMinuto(new Date('2026-08-28T14:59:45.000Z')), 15_000);
  });
});
