import './entorno.js';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Actividad, TipoActividad } from '../tipos.js';
import {
  cederTurno,
  crearActividad,
  esperando,
  estaLlena,
  plazasOcupadas,
  puestoDe,
  registrarSplit,
  refrescarEstado,
  salir,
  siguienteParaHueco,
  titulares,
  totalSplits,
  unirse,
} from '../core/actividad.js';
import { embedResumen, renderMensajePrincipal, renderPanel } from '../core/render.js';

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
    { id: 'caller', nombre: 'CALLER', emoji: '👑', cupo: 1 },
    { id: 'dps', nombre: 'DPS', emoji: '🗡️', cupo: 2 },
  ],
};

function nueva(): Actividad {
  const a = crearActividad({ tipo: TIPO, guildId: 'g', canalId: 'c', liderId: 'lider' });
  a.hiloId = 'hilo';
  return a;
}

describe('apuntarse', () => {
  let a: Actividad;
  beforeEach(() => {
    a = nueva();
  });

  it('ocupa un puesto libre', () => {
    const r = unirse(a, 'u1', 'dps');
    assert.equal(r.ok, true);
    assert.equal(plazasOcupadas(a), 1);
    assert.equal(puestoDe(a, 'u1')?.id, 'dps');
  });

  it('cambia de puesto sin duplicarse', () => {
    unirse(a, 'u1', 'dps');
    unirse(a, 'u1', 'caller');
    assert.equal(plazasOcupadas(a), 1);
    assert.equal(puestoDe(a, 'u1')?.id, 'caller');
  });

  it('rechaza apuntarse dos veces al mismo puesto', () => {
    unirse(a, 'u1', 'dps');
    const r = unirse(a, 'u1', 'dps');
    assert.equal(r.ok, false);
  });

  it('un puesto completo manda a la COLA, no a FILL', () => {
    unirse(a, 'u1', 'dps');
    unirse(a, 'u2', 'dps');

    const r = unirse(a, 'u3', 'dps');
    assert.equal(r.ok, true);
    assert.equal(r.ok && r.tipo, 'cola');
    assert.deepEqual(a.fill, []);
    assert.deepEqual(
      a.cola.map((e) => [e.usuarioId, e.puestoId]),
      [['u3', 'dps']],
    );
  });

  it('rechaza repetir la misma cola pero permite cambiar de puesto esperado', () => {
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'dps');

    unirse(a, 'u4', 'dps');
    assert.equal(unirse(a, 'u4', 'dps').ok, false);

    unirse(a, 'u4', 'caller');
    assert.deepEqual(
      a.cola.map((e) => [e.usuarioId, e.puestoId]),
      [['u4', 'caller']],
    );
  });

  it('FILL admite gente aunque queden puestos libres, y sin límite', () => {
    for (const u of ['u1', 'u2', 'u3', 'u4', 'u5']) unirse(a, u, 'fill');
    assert.deepEqual(a.fill, ['u1', 'u2', 'u3', 'u4', 'u5']);
    assert.equal(estaLlena(a), false);
    assert.equal(plazasOcupadas(a), 0);
  });

  it('la COLA no tiene límite', () => {
    unirse(a, 'u1', 'caller');
    for (const u of ['u2', 'u3', 'u4', 'u5', 'u6']) unirse(a, u, 'caller');
    assert.equal(a.cola.length, 5);
  });

  it('al pasar de FILL a un puesto, sale de FILL', () => {
    unirse(a, 'u1', 'fill');
    unirse(a, 'u1', 'caller');
    assert.deepEqual(a.fill, []);
    assert.equal(puestoDe(a, 'u1')?.id, 'caller');
  });

  it('salir limpia FILL y COLA además del puesto', () => {
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'caller');
    unirse(a, 'u3', 'fill');

    assert.equal(salir(a, 'u2').origen, 'COLA');
    assert.equal(salir(a, 'u3').origen, 'FILL');
    assert.deepEqual(a.cola, []);
    assert.deepEqual(a.fill, []);
  });
});

describe('FILL y COLA son cosas distintas', () => {
  it('FILL no cuenta como titular ni llena la party', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'dps');
    unirse(a, 'u4', 'fill');

    assert.deepEqual(titulares(a), ['u1', 'u2', 'u3']);
    assert.equal(estaLlena(a), true);
    assert.equal(plazasOcupadas(a), 3);
  });

  it('un hueco libre se ofrece primero a FILL y luego a la COLA', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'caller'); // caller lleno → COLA
    unirse(a, 'u3', 'fill');

    assert.deepEqual(siguienteParaHueco(a), { usuarioId: 'u3', origen: 'fill' });

    salir(a, 'u3');
    assert.deepEqual(siguienteParaHueco(a), { usuarioId: 'u2', origen: 'cola' });

    salir(a, 'u2');
    assert.equal(siguienteParaHueco(a), undefined);
  });

  it('ceder el turno te manda al final de tu propia lista', () => {
    const a = nueva();
    unirse(a, 'u1', 'fill');
    unirse(a, 'u2', 'fill');
    unirse(a, 'u3', 'caller');
    unirse(a, 'u4', 'caller'); // a la COLA

    assert.equal(cederTurno(a, 'u1'), true);
    assert.deepEqual(a.fill, ['u2', 'u1']);
    assert.deepEqual(a.cola.map((e) => e.usuarioId), ['u4']);

    assert.equal(cederTurno(a, 'desconocido'), false);
  });

  it('esperando() junta FILL y COLA para que el líder los coloque', () => {
    const a = nueva();
    unirse(a, 'u1', 'fill');
    unirse(a, 'u2', 'caller');
    unirse(a, 'u3', 'caller'); // a la COLA

    assert.deepEqual(esperando(a), [
      { usuarioId: 'u1' },
      { usuarioId: 'u3', puestoId: 'caller' },
    ]);
  });
});

describe('estado de la party', () => {
  it('pasa a llena y vuelve a abierta al salir alguien', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    unirse(a, 'u3', 'dps');
    assert.equal(estaLlena(a), true);
    refrescarEstado(a);
    assert.equal(a.estado, 'llena');

    salir(a, 'u2');
    assert.equal(a.estado, 'abierta');
    assert.equal(a.avisoLlenaEnviado, false);
    assert.equal(estaLlena(a), false);
  });

  it('salir de alguien que no está apuntado no hace nada', () => {
    const a = nueva();
    assert.equal(salir(a, 'fantasma').ok, false);
  });

  it('titulares no incluye FILL', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'fill');
    assert.deepEqual(titulares(a), ['u1']);
  });
});

describe('loot splits', () => {
  it('reparte redondeando hacia abajo y acumula', () => {
    const a = nueva();
    registrarSplit(a, { total: 30_000_000, personas: 7, registradoPor: 'lider' });
    assert.equal(a.splits[0]!.porPersona, 4_285_714);

    registrarSplit(a, { total: 10_000_000, personas: 5, registradoPor: 'lider' });
    const t = totalSplits(a);
    assert.equal(t.total, 40_000_000);
    assert.equal(t.porPersona, 4_285_714 + 2_000_000);
  });
});

describe('render', () => {
  it('incluye título, puestos, FILL y splits, y cabe en un mensaje', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u9', 'fill');
    registrarSplit(a, { total: 1_000_000, personas: 2, registradoPor: 'lider' });

    const salida = renderMensajePrincipal(a);
    assert.ok(salida.length <= 2000);
    assert.ok(salida.includes('<@u1>'));
    assert.ok(salida.includes('<@u9>'));
    assert.ok(salida.includes('FILL'));
    assert.ok(salida.includes('CALLER'));
    assert.ok(salida.includes('c/u'));
  });

  it('usa markdown de Discord y no negrita Unicode ni barras decorativas', () => {
    const a = nueva();
    const salida = renderMensajePrincipal(a);
    assert.ok(salida.startsWith('## '), 'el título debe ser una cabecera de Discord');
    assert.ok(!/[\u{1d400}-\u{1d7ff}]/u.test(salida), 'no debe quedar negrita Unicode');
    assert.ok(!salida.includes('////'), 'no deben quedar barras decorativas');
  });

  it('no pinta FILL ni COLA vacías', () => {
    const a = nueva();
    unirse(a, 'u9', 'fill');
    const lineasFill = renderMensajePrincipal(a)
      .split('\n')
      .filter((l) => l.includes('FILL'));
    assert.equal(lineasFill.length, 1);
    assert.ok(lineasFill[0]!.includes('<@u9>'));
  });

  it('recorta si el contenido se pasa del límite de Discord', () => {
    const a = nueva();
    a.descripcion = 'x'.repeat(4000);
    const salida = renderMensajePrincipal(a);
    assert.ok(salida.length <= 2000);
    assert.ok(salida.includes('ABIERTA'));
  });
});

describe('embed de cierre / historial', () => {
  it('etiqueta a quien participó y omite los puestos vacíos', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    unirse(a, 'u2', 'dps');
    a.mensajeId = 'm1';
    a.estado = 'finalizada';
    a.cerradaTs = a.creadaTs + 75 * 60_000;

    const datos = embedResumen(a).toJSON();
    assert.ok(datos.description!.includes('<@u1>'));
    assert.ok(datos.description!.includes('<@u2>'));
    // Queda una plaza de DPS libre: no debe aparecer como hueco vacío.
    assert.ok(!datos.description!.includes('—'));
    assert.equal(datos.url, 'https://discord.com/channels/g/c/m1');
    assert.equal(datos.title, '✅ PRUEBA');

    const campos = Object.fromEntries(datos.fields!.map((f) => [f.name, f.value]));
    assert.equal(campos['👥 Party'], '2/3');
    assert.equal(campos['👤 Líder'], '<@lider>');
    assert.equal(campos['⏱️ Duración'], '1h 15m');
  });

  it('recoge el motivo al cancelar', () => {
    const a = nueva();
    a.estado = 'cancelada';
    const datos = embedResumen(a, 'no llegamos a 5').toJSON();
    assert.ok(datos.description!.startsWith('> no llegamos a 5'));
    assert.ok(datos.description!.includes('Nadie llegó a apuntarse'));
  });
});

describe('panel del hilo', () => {
  it('no repite la composición ni el pie de estado del mensaje principal', () => {
    const a = nueva();
    unirse(a, 'u1', 'caller');
    const panel = renderPanel(a);
    assert.ok(!panel.includes('<@u1>'));
    assert.ok(!panel.includes('ABIERTA'));
    assert.ok(!panel.includes('CALLER'));
  });

  it('avisa cuando la actividad ya está cerrada', () => {
    const a = nueva();
    a.estado = 'finalizada';
    assert.ok(renderPanel(a).includes('no se admiten apuntes'));
  });
});
