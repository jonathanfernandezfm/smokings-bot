import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatear, formatearCorto, parsearCantidad } from '../util/cantidades.js';
import { sinNegrita, tituloLimpio } from '../util/estilo.js';

describe('parsearCantidad', () => {
  it('acepta números planos', () => {
    assert.equal(parsearCantidad('30000000'), 30_000_000);
    assert.equal(parsearCantidad('7'), 7);
  });

  it('acepta separadores de miles', () => {
    assert.equal(parsearCantidad('30.000.000'), 30_000_000);
    assert.equal(parsearCantidad('30.000'), 30_000);
  });

  it('acepta los sufijos de Albion', () => {
    assert.equal(parsearCantidad('30kk'), 30_000_000);
    assert.equal(parsearCantidad('30m'), 30_000_000);
    assert.equal(parsearCantidad('250k'), 250_000);
    assert.equal(parsearCantidad('1.5b'), 1_500_000_000);
    assert.equal(parsearCantidad('1,5m'), 1_500_000);
    assert.equal(parsearCantidad('2KKK'), 2_000_000_000);
  });

  it('ignora espacios y mayúsculas', () => {
    assert.equal(parsearCantidad('  30 KK '), 30_000_000);
  });

  it('rechaza basura', () => {
    assert.equal(parsearCantidad('treinta millones'), null);
    assert.equal(parsearCantidad(''), null);
    assert.equal(parsearCantidad('30x'), null);
  });
});

describe('formato', () => {
  it('formatea con separadores españoles', () => {
    assert.equal(formatear(30_000_000), '30.000.000');
  });

  it('abrevia cantidades grandes', () => {
    assert.equal(formatearCorto(30_000_000), '30M');
    assert.equal(formatearCorto(250_000), '250K');
    assert.equal(formatearCorto(1_500_000_000), '1,5B');
  });
});

describe('estilo de texto', () => {
  it('sinNegrita devuelve la negrita Unicode a ASCII', () => {
    assert.equal(sinNegrita('\u{1d403}\u{1d40f}\u{1d412} \u{1d7d2}'), 'DPS 4');
  });

  it('tituloLimpio quita las barras de los extremos y conserva las interiores', () => {
    assert.equal(tituloLimpio('////////////AZU/DOR PELEA////////////'), 'AZU/DOR PELEA');
    assert.equal(tituloLimpio('//////GRUPALES//////'), 'GRUPALES');
    assert.equal(tituloLimpio('/////////GOLPE\u{1f4a2}PELEA/////////'), 'GOLPE\u{1f4a2}PELEA');
  });

  it('tituloLimpio normaliza títulos escritos en negrita Unicode', () => {
    assert.equal(tituloLimpio('//\u{1d400}\u{1d419}\u{1d414}//'), 'AZU');
  });
});
