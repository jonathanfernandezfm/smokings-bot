import './entorno.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crearActividad } from '../core/actividad.js';
import { GRACIA_MS, decidirCaducidad, duracionMaximaMs, vencimientoDe } from '../core/caducidad.js';
import type { Actividad } from '../tipos.js';

const T0 = Date.UTC(2026, 8, 1);
const HORA = 3_600_000;

function enCurso(cambios: Partial<Actividad> = {}): Actividad {
  const a = crearActividad({
    tipo: { id: 'tipo', nombre: 'Prueba', titulo: 'Prueba', campos: {}, puestos: [] },
    guildId: 'guild',
    canalId: 'canal',
    liderId: 'lider',
  });
  return Object.assign(a, { estado: 'en_curso', creadaTs: T0, iniciadaTs: T0 }, cambios);
}

describe('decidirCaducidad', () => {
  it('el plazo por defecto son 4 horas', () => {
    assert.equal(duracionMaximaMs(), 4 * HORA);
  });

  it('no hace nada antes del plazo', () => {
    const a = enCurso({ vencimientoTs: T0 + 4 * HORA });
    assert.equal(decidirCaducidad(a, T0 + 4 * HORA - 1, false), 'nada');
  });

  it('avisa al vencer el plazo si el hilo sigue abierto', () => {
    const a = enCurso({ vencimientoTs: T0 + 4 * HORA });
    assert.equal(decidirCaducidad(a, T0 + 4 * HORA, false), 'avisar');
  });

  it('cierra sin avisar si el hilo se cerró a mano', () => {
    const a = enCurso({ vencimientoTs: T0 + 4 * HORA });
    assert.equal(decidirCaducidad(a, T0 + 4 * HORA, true), 'cerrar');
  });

  it('espera la gracia del aviso y luego cierra', () => {
    const hastaTs = T0 + 4 * HORA + GRACIA_MS;
    const a = enCurso({ vencimientoTs: T0 + 4 * HORA, avisoCierre: { mensajeId: 'm', hastaTs } });
    assert.equal(decidirCaducidad(a, hastaTs - 1, false), 'nada');
    assert.equal(decidirCaducidad(a, hastaTs, false), 'cerrar');
  });

  it('sin plazo guardado cuenta desde que se inició', () => {
    const a = enCurso({ iniciadaTs: T0 + HORA });
    assert.equal(vencimientoDe(a), T0 + 5 * HORA);
    assert.equal(decidirCaducidad(a, T0 + 5 * HORA - 1, false), 'nada');
    assert.equal(decidirCaducidad(a, T0 + 5 * HORA, false), 'avisar');
  });

  it('sin plazo ni inicio cuenta desde que se creó', () => {
    const a = enCurso({ iniciadaTs: undefined });
    assert.equal(vencimientoDe(a), T0 + 4 * HORA);
    assert.equal(decidirCaducidad(a, T0 + 4 * HORA, false), 'avisar');
  });

  it('las que no se han iniciado cuentan desde que se crearon', () => {
    for (const estado of ['abierta', 'llena'] as const) {
      const a = enCurso({ estado, iniciadaTs: undefined });
      assert.equal(decidirCaducidad(a, T0 + 4 * HORA - 1, false), 'nada', estado);
      assert.equal(decidirCaducidad(a, T0 + 4 * HORA, false), 'avisar', estado);
      assert.equal(decidirCaducidad(a, T0 + 4 * HORA, true), 'cerrar', estado);
    }
  });

  it('una sin iniciar mantenida abierta usa su nuevo plazo', () => {
    const a = enCurso({ estado: 'abierta', iniciadaTs: undefined, vencimientoTs: T0 + 8 * HORA });
    assert.equal(decidirCaducidad(a, T0 + 8 * HORA - 1, false), 'nada');
    assert.equal(decidirCaducidad(a, T0 + 8 * HORA, false), 'avisar');
  });

  it('con el auto-cierre apagado no avisa ni cierra', () => {
    const tarde = T0 + 100 * HORA;
    const a = enCurso({ vencimientoTs: T0 + 4 * HORA, sinCaducidad: true });
    assert.equal(decidirCaducidad(a, tarde, false), 'nada');
    assert.equal(decidirCaducidad(a, tarde, true), 'nada');
  });

  it('con el auto-cierre apagado ignora un aviso pendiente', () => {
    const hastaTs = T0 + 4 * HORA + GRACIA_MS;
    const a = enCurso({ avisoCierre: { mensajeId: 'm', hastaTs }, sinCaducidad: true });
    assert.equal(decidirCaducidad(a, hastaTs, false), 'nada');
  });

  it('sinCaducidad a false se comporta como si no estuviera', () => {
    const a = enCurso({ vencimientoTs: T0 + 4 * HORA, sinCaducidad: false });
    assert.equal(decidirCaducidad(a, T0 + 4 * HORA, false), 'avisar');
  });

  it('ignora las actividades ya cerradas', () => {
    const tarde = T0 + 100 * HORA;
    for (const estado of ['finalizada', 'cancelada'] as const) {
      assert.equal(decidirCaducidad(enCurso({ estado }), tarde, true), 'nada', estado);
    }
  });
});
